// Editor headless de `jav` (Sprint 7 · R4): Chrome del sistema con perfil temporal 0700, CDP solo por pipe, sin
// extensiones ni red de fondo y con el sandbox de Chrome activo (salvo `--unsafe-chrome-no-sandbox`, explícito).
// A diferencia del Chrome de importar webs (`web/chrome.ts`, que manda TODO loopback al sumidero), este solo puede
// hablar con UN origen: el servidor aislado `http://127.0.0.1:<puerto>`. Dos capas:
//   1. Proxy sumidero para todo salvo ese host:puerto exacto (`<-loopback>` quita la excepción implícita de loopback),
//      sin DNS propio (`MAP * ~NOTFOUND`).
//   2. CDP `Fetch` en la página y en sus workers: cualquier petición a otro origen se corta (`BlockedByClient`).
// Se cierran popups, se rechazan diálogos y descargas. El documento lo pinta el editor real (`dist/`), así que la
// exportación es la misma que la del botón «Exportar» y la de `jav_export_image`.
import { type ChildProcess, spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { type CdpClient, type CdpParams, createCdp } from "../web/cdp.ts";
import { chromeEnv, findChrome, isRegularFile, type Sink, startSink } from "../web/chrome.ts";
import { CliError } from "./errors.ts";
import { killTree, once } from "./runtime.ts";

export const VIEWPORT = { width: 1600, height: 1000 } as const;

/** Argumentos fijos. La URL se navega por CDP; nunca `--remote-debugging-port`, `--disable-web-security`. */
export function editorChromeArgs(profile: string, sinkPort: number, serverPort: number, noSandbox: boolean): string[] {
  return [
    "--headless=new",
    "--remote-debugging-pipe",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-sync",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-domain-reliability",
    "--disable-client-side-phishing-detection",
    "--disable-breakpad",
    "--no-pings",
    "--mute-audio",
    "--hide-scrollbars",
    "--deny-permission-prompts",
    "--use-mock-keychain",
    "--password-store=basic",
    "--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication,InterestFeedContentSuggestions",
    `--proxy-server=http://127.0.0.1:${sinkPort}`,
    `--proxy-bypass-list=<-loopback>;127.0.0.1:${serverPort}`,
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    "--dns-prefetch-disable",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
    ...(noSandbox ? ["--no-sandbox"] : []),
    "about:blank",
  ];
}

/** ¿Puede la página pedir esta URL? Solo el origen exacto del servidor (y `data:`/`blob:`, que no salen a la red). */
export function allowedRequest(url: string, origin: string): boolean {
  if (url.startsWith("data:") || url.startsWith("blob:")) return true;
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}

export interface EditorBrowser {
  pid: number;
  profile: string;
  /** Peticiones cortadas (otro origen) y conexiones que llegaron al sumidero. */
  blocked(): { requests: number; sink: number };
  /** Errores de JavaScript del editor (primera línea, acotados). */
  errors(): string[];
  /** Mata el grupo, cierra el sumidero y borra el perfil. Idempotente. */
  close(): Promise<{ exited: boolean; profileRemoved: boolean }>;
}

export interface BrowserOptions {
  chromePath?: string;
  env: NodeJS.ProcessEnv;
  origin: string;
  serverPort: number;
  tmpRoot: string;
  noSandbox: boolean;
  readyMs: number;
  signal: AbortSignal;
  log: (m: string) => void;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const rec = (v: unknown): CdpParams => (v && typeof v === "object" && !Array.isArray(v) ? (v as CdpParams) : {});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function resolveChrome(explicit: string | undefined, env: NodeJS.ProcessEnv): string {
  if (explicit !== undefined) {
    if (!isRegularFile(explicit)) throw new CliError("render", "--chrome: no es un ejecutable");
    return explicit;
  }
  const found = findChrome(env, process.platform);
  if (!found) throw new CliError("render", "no encontré Google Chrome/Chromium; instálalo o indica --chrome o CHROME_PATH");
  return found;
}

export async function launchEditor(o: BrowserOptions): Promise<EditorBrowser> {
  const chromePath = resolveChrome(o.chromePath, o.env);
  const profile = await mkdtemp(join(o.tmpRoot, "chrome-"));
  await chmod(profile, 0o700);
  await mkdir(join(profile, "tmp"), { mode: 0o700 });
  let sink: Sink | null = null;
  let child: ChildProcess | null = null;
  let cdp: CdpClient | null = null;
  let requestsBlocked = 0;
  const jsErrors: string[] = [];
  let exited = false;
  let exitedP: Promise<void> = Promise.resolve();

  const close = once(async () => {
    cdp?.close();
    if (child && !exited) killTree(child);
    await Promise.race([exitedP, sleep(3000)]);
    if (child && process.platform !== "win32") killTree(child); // nietos que sobrevivieran al líder
    await sink?.close();
    let profileRemoved = false;
    try {
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      profileRemoved = true;
    } catch {
      /* lo intenta otra vez la limpieza de la carpeta temporal entera */
    }
    return { exited: exited || !child, profileRemoved };
  });

  try {
    sink = await startSink();
    child = spawn(chromePath, editorChromeArgs(profile, sink.port, o.serverPort, o.noSandbox), {
      stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
      env: chromeEnv(profile, process.platform, o.env),
      windowsHide: true,
    });
    exitedP = new Promise<void>((r) => {
      child!.once("exit", () => ((exited = true), r()));
      child!.once("error", () => ((exited = true), r()));
    });
    const input = child.stdio[3] as Writable | null;
    const output = child.stdio[4] as Readable | null;
    if (!input || !output) throw new CliError("render", "Chrome no abrió el canal de depuración");
    input.on("error", () => {});
    output.on("error", () => {});
    const client = createCdp(input, output);
    cdp = client;
    const deadline = Date.now() + o.readyMs;
    const timed = <T>(p: Promise<T>): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const left = deadline - Date.now();
        const t = setTimeout(() => reject(new CliError("render", "el editor headless no estuvo listo a tiempo")), Math.max(left, 0));
        const onAbort = () => reject(o.signal.reason);
        o.signal.addEventListener("abort", onAbort, { once: true });
        p.then(resolve, reject).finally(() => {
          clearTimeout(t);
          o.signal.removeEventListener("abort", onAbort);
        });
      });
    const send = (method: string, params: CdpParams = {}, sessionId?: string) => timed(client.send(method, params, sessionId));

    await send("Browser.getVersion");
    await send("Browser.setDownloadBehavior", { behavior: "deny" }).catch(() => ({}));
    let targetId = "";
    while (!targetId) {
      const list = await send("Target.getTargets");
      const infos = Array.isArray(list.targetInfos) ? list.targetInfos : [];
      targetId = str(rec(infos.find((t) => rec(t).type === "page")).targetId);
      if (!targetId) await timed(sleep(50));
    }
    const closeOther = (info: CdpParams) => {
      if (info.type === "page" && str(info.targetId) && info.targetId !== targetId) client.send("Target.closeTarget", { targetId: str(info.targetId) }).catch(() => {});
    };
    client.on("Target.targetCreated", (p) => closeOther(rec(p.targetInfo)));
    await send("Target.setDiscoverTargets", { discover: true });
    const attached = await send("Target.attachToTarget", { targetId, flatten: true });
    const sessionId = str(attached.sessionId);
    if (!sessionId) throw new CliError("render", "no se pudo conectar con la pestaña del editor");

    // Capa 2: toda petición de la página (y de sus workers) pasa por aquí.
    const gate = (sid: string) => client.send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] }, sid);
    client.on("Fetch.requestPaused", (p, sid) => {
      const requestId = str(p.requestId);
      const url = str(rec(p.request).url);
      if (allowedRequest(url, o.origin)) client.send("Fetch.continueRequest", { requestId }, sid).catch(() => {});
      else {
        requestsBlocked += 1;
        client.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, sid).catch(() => {});
      }
    });
    client.on("Target.attachedToTarget", (p, sid) => {
      const child = str(p.sessionId);
      const info = rec(p.targetInfo);
      if (!child) return;
      if (info.type === "page") return closeOther(info);
      // Workers del editor (Figma, assets): primero el filtro, luego que arranquen.
      void gate(child)
        .catch(() => {})
        .finally(() => client.send("Runtime.runIfWaitingForDebugger", {}, child).catch(() => {}));
      void sid;
    });
    await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId);
    await send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] }, sessionId);
    await send("Page.enable", {}, sessionId);
    client.on("Page.javascriptDialogOpening", (_p, sid) => {
      if (sid === sessionId) client.send("Page.handleJavaScriptDialog", { accept: false }, sessionId).catch(() => {});
    });
    await send("Runtime.enable", {}, sessionId);
    client.on("Runtime.exceptionThrown", (p, sid) => {
      if (sid !== sessionId || jsErrors.length >= 20) return;
      const d = rec(p.exceptionDetails);
      jsErrors.push(String(str(rec(d.exception).description) || str(d.text) || "error").split("\n")[0]!.slice(0, 300));
    });
    await send("Emulation.setDeviceMetricsOverride", { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false }, sessionId);
    const nav = await send("Page.navigate", { url: `${o.origin}/?view=editor` }, sessionId);
    if (str(nav.errorText)) throw new CliError("render", `el editor headless no cargó (${str(nav.errorText).slice(0, 120)})`);

    // Listo = el lienzo del documento está montado (llega por el WebSocket del editor).
    for (;;) {
      const r = await send("Runtime.evaluate", { expression: "!!document.querySelector('[data-jav-world]')", returnByValue: true }, sessionId);
      if (rec(r.result).value === true) break;
      await timed(sleep(150));
    }
    o.log(`editor headless listo (pid ${child.pid})`);
    return {
      pid: child.pid ?? -1,
      profile,
      blocked: () => ({ requests: requestsBlocked, sink: sink?.hits() ?? 0 }),
      errors: () => [...jsErrors],
      close,
    };
  } catch (err) {
    await close();
    if (err instanceof CliError || o.signal.aborted) throw err;
    throw new CliError("render", `no se pudo abrir el editor headless (${err instanceof Error ? err.message.slice(0, 200) : String(err)})`);
  }
}
