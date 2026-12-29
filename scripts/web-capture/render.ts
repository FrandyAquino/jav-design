/**
 * Render de Jav para la fidelidad medida (spec 066 · F0-T5, D14). Arranca un servidor de Jav y un Chrome con el
 * editor compilado, los dos aislados (documentos, `JAV_PRIVATE_DIR`, caché de fuentes, perfil y `TMPDIR` temporales,
 * `JAV_FONTS_OFFLINE=1`, `JAV_SPAWN=0`), importa cada fixture **por el WS del editor** (`web:import`, que el servidor
 * firma «Tú» y con `embedFonts`, el mismo camino que «Importar web…») y exporta el frame a PNG 1× con `exportImage`
 * (la misma captura del editor que `jav_export_image`). Recoge los errores de JS del editor por fixture.
 *
 * Por qué no `startSession` de `scripts/benchmark/harness.ts`: ese arnés apaga la importación de webs
 * (`JAV_WEB_IMPORT=0`) para los bancos. Aquí se reutilizan `freePort`, `ROOT` y el mismo
 * esquema de aislamiento, con la importación encendida. No hace falta `JAV_WEB_IMPORT_PRIVATE`: el servidor de
 * fixtures está en 127.0.0.1 y la política de 025 permite loopback salvo los puertos de Jav.
 *
 * Extractor (spec 066 · F1-T10): `extractor` fija `JAV_WEB_EXTRACTOR` del servidor aislado (sin él, el del entorno
 * del proceso o `auto`). El motivo de una reserva a v1 solo sale por la consola del servidor (D5: nunca en
 * `web:imported`); se lee de su stderr, que solo lleva el código del catálogo, y se asocia a la importación en curso.
 *
 * Solo herramientas de desarrollo; nada de aquí entra en el producto.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Readable, Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { blankDocument } from "../../src/core/library/starter.ts";
import type { JavDocument } from "../../src/core/model/types.ts";
import type { WebDevice } from "../../src/core/web/devices.ts";
import { type CdpClient, CdpError, createCdp } from "../../src/server/web/cdp.ts";
import { freePort, ROOT } from "../benchmark/harness.ts";
import { findChrome } from "../benchmark/chrome.ts";
import { unsafePort } from "../safePorts.ts";

export interface RenderSessionOptions {
  /** Editor compilado (`dist` por defecto). */
  distDir?: string;
  /** Documento sintético ya capturado por otro arnés, sin adjuntos externos. */
  document?: JavDocument;
  /** Puerto del servidor de Jav aislado (CDP va por pipe, sin puerto). Sin él, uno libre comprobado con `safePorts`. */
  serverPort?: number;
  chromePath?: string;
  /** Cancela el arranque o la sesión activa. */
  signal?: AbortSignal;
  width?: number;
  height?: number;
  /** `JAV_WEB_EXTRACTOR` del servidor aislado. */
  extractor?: "v1" | "v2" | "auto";
  /**
   * Argumentos de Node extra del servidor aislado, después de `--import tsx` (spec 066 · F3-T8: `noSimplifyExecArgv()`
   * para medir sin aplanar). Su hilo de decodificación los hereda. Sin ellos, el servidor de siempre.
   */
  serverExecArgv?: readonly string[];
}

/** Resumen de `web:imported` (solo cifras y nombres de Jav, D10). */
export interface RenderImportSummary {
  id: string;
  name: string;
  nodes: number;
  texts: number;
  images: number;
  blocked: number;
  warnings: string[];
}

export interface RenderResult {
  png: Uint8Array;
  width: number;
  height: number;
  summary: RenderImportSummary;
  /** Pasos de `web:progress` en orden. */
  steps: string[];
  ms: { import: number; export: number };
  /** Errores de JS del editor durante este fixture. */
  jsErrors: string[];
  /** Texto crudo de `web:imported`, para buscar canarios (nunca se guarda en el informe). */
  rawReply: string;
  /** Motivo de reserva v2 → v1 que el servidor escribió en su consola durante esta importación (`null` si ninguno). */
  fallback: string | null;
}

export interface RenderSession {
  readonly port: number;
  readonly chromeVersion: string;
  render(input: { url: string; device: WebDevice; signal?: AbortSignal }): Promise<RenderResult>;
  exportNode(id: string, signal?: AbortSignal): Promise<Pick<RenderResult, "png" | "width" | "height" | "jsErrors">>;
  close(): Promise<void>;
}

export const RENDER_LIMITS = {
  serverMs: 30_000,
  editorMs: 60_000,
  /** El servidor corta la importación a 45 s; aquí un margen. */
  importMs: 60_000,
  exportMs: 120_000,
  maxErrors: 20,
  maxErrorChars: 300,
} as const;

// CDP: respuestas y eventos son JSON externo sin tipar; se leen campo a campo.
const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const count = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0);

/**
 * Gancho del editor: guarda el socket del editor en su primer `send` (el `doc:subscribe`) y apunta los mensajes de
 * la importación por `ref`. No altera lo que manda el editor.
 */
const HOOK = `(() => {
  if (WebSocket.prototype.__javWc066) return;
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (d) {
    if (!this.__javWcListen) {
      this.__javWcListen = true;
      window.__javWcSocket = this;
      this.addEventListener("message", (e) => {
        try {
          const raw = String(e.data);
          // Documento y página que muestra el editor (#15): \`web:import\` los manda para que el servidor los compare.
          const head = /^\{"type":"(doc|page)","id":"([^"]+)","page":"([^"]+)"/.exec(raw.slice(0, 600));
          if (head) window.__javWcShown = { docId: head[2], page: head[3] };
          if (!raw.includes('"web:')) return;
          const m = JSON.parse(raw);
          if (m.type === "web:progress" || m.type === "web:imported") (window.__javWcIn ??= []).push({ type: m.type, ref: m.ref, step: m.step, raw: m.type === "web:imported" ? raw : "" });
        } catch {}
      });
    }
    return send.call(this, d);
  };
  WebSocket.prototype.__javWc066 = true;
})()`;

async function freeSafePort(): Promise<number> {
  for (let i = 0; i < 20; i++) {
    const port = await freePort();
    if (!unsafePort({ port })) return port;
  }
  throw new Error("render: no se encontró un puerto libre seguro");
}

async function waitFor<T>(read: () => Promise<T>, timeoutMs: number, intervalMs: number, signal?: AbortSignal): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    const result = await read();
    signal?.throwIfAborted();
    if (result) return result;
    await delay(intervalMs, undefined, { signal });
  }
  throw new Error("render: tiempo de espera agotado");
}

export async function startRenderSession(options: RenderSessionOptions = {}): Promise<RenderSession> {
  const { signal } = options;
  signal?.throwIfAborted();
  const distDir = resolve(options.distDir ?? join(ROOT, "dist"));
  await access(join(distDir, "index.html")).catch(() => {
    throw new Error(`render: falta el editor compilado en ${distDir} (npm run build)`);
  });
  signal?.throwIfAborted();
  const tmp = await mkdtemp(join(tmpdir(), "jav-webcap-"));
  const children: { child: ChildProcess; exited: Promise<void> }[] = [];
  const track = (child: ChildProcess) => {
    const exited = new Promise<void>((done) => {
      child.once("exit", () => done());
      child.once("error", () => done());
    });
    children.push({ child, exited });
    return child;
  };
  let cdp: CdpClient | undefined;
  const closeCdp = () => cdp?.close();
  signal?.addEventListener("abort", closeCdp, { once: true });
  let closing: Promise<void> | undefined;
  const close = () => {
    closing ??= (async () => {
      signal?.removeEventListener("abort", closeCdp);
      closeCdp();
      const killGroup = (child: ChildProcess, sig: NodeJS.Signals) => {
        try {
          if (child.pid) process.kill(-child.pid, sig);
        } catch {
          child.kill(sig);
        }
      };
      for (const { child, exited } of children.reverse()) {
        killGroup(child, "SIGTERM");
        await Promise.race([exited, delay(2000, undefined, { ref: false })]);
        killGroup(child, "SIGKILL");
        await exited;
      }
      await rm(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    })();
    return closing;
  };
  try {
    signal?.throwIfAborted();
    const port = options.serverPort ?? (await freeSafePort());
    const problem = unsafePort({ "puerto del servidor": port });
    if (problem) throw new Error(problem);
    const docsDir = join(tmp, "documents");
    const serverTmp = join(tmp, "srv-tmp");
    await mkdir(docsDir, { mode: 0o700 });
    await mkdir(serverTmp, { mode: 0o700 });
    await writeFile(join(docsDir, "captura.jav"), JSON.stringify(options.document ?? blankDocument("Captura web")), { mode: 0o600 });
    signal?.throwIfAborted();
    const chromePath = options.chromePath ?? findChrome();
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      JAV_PORT: String(port),
      JAV_DOCS_DIR: docsDir,
      JAV_PRIVATE_DIR: join(tmp, "private"),
      JAV_FONTS_OFFLINE: "1",
      JAV_FONTS_CACHE_DIR: join(tmp, "fonts"),
      JAV_MODELS_DIR: join(tmp, "models"),
      JAV_SKILLS_DIR: join(tmp, "skills"),
      JAV_SPAWN: "0",
      JAV_WEB_IMPORT: "1",
      JAV_INSTANCE_ID: `web-capture-${process.pid}`,
      JAV_DIST_DIR: distDir,
      CHROME_PATH: chromePath,
      // Perfiles `jav-web-*` del importador dentro de la carpeta temporal (se borra al cerrar).
      TMPDIR: serverTmp,
    };
    delete env.JAV_WEB_IMPORT_PRIVATE;
    if (options.extractor) env.JAV_WEB_EXTRACTOR = options.extractor;
    const server = track(spawn(process.execPath, ["--import", "tsx", ...(options.serverExecArgv ?? []), "src/server/main.ts"], { cwd: ROOT, env, stdio: ["ignore", "ignore", "pipe"], detached: process.platform !== "win32" }));
    // Solo se buscan las líneas del importador (`[importar web] extractor v2 → …: <código>`); el resto se descarta.
    const fallbacks: string[] = [];
    let pendingErr = "";
    server.stderr?.setEncoding("utf8");
    server.stderr?.on("data", (chunk: string) => {
      pendingErr = (pendingErr + chunk).slice(-8192);
      const lines = pendingErr.split("\n");
      pendingErr = lines.pop() ?? "";
      for (const line of lines) {
        const m = /\[importar web\] extractor v2 → [^:]+: ([A-Za-z][A-Za-z0-9]{0,31})/.exec(line);
        if (m && fallbacks.length < 1000) fallbacks.push(m[1]!);
      }
    });
    await waitFor(async () => {
      if (!server.pid || server.exitCode !== null || server.signalCode !== null) {
        throw new Error(`render: el servidor aislado terminó antes de estar listo (puerto ${port})`);
      }
      const timeout = AbortSignal.timeout(1000);
      const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: requestSignal }).catch(() => null);
      if (!res?.ok) return false;
      const health = rec(await res.json().catch(() => null));
      if (health.pid !== server.pid || health.instance !== env.JAV_INSTANCE_ID) {
        throw new Error(`render: el puerto ${port} no responde con el servidor aislado`);
      }
      return true;
    }, RENDER_LIMITS.serverMs, 100, signal);

    // CDP por pipe (descriptores 3 y 4), como el importador: sin puerto de depuración que otro proceso local pueda
    // abrir. Perfil temporal 0700 dentro de `tmp` (se borra al cerrar).
    const profile = join(tmp, "chrome");
    await mkdir(profile, { mode: 0o700 });
    signal?.throwIfAborted();
    const chrome = track(spawn(
      chromePath,
      [
        "--headless=new", "--remote-debugging-pipe", `--user-data-dir=${profile}`,
        "--use-mock-keychain", "--password-store=basic", "--disable-background-networking", "--disable-component-update", "--disable-sync",
        `--window-size=${options.width ?? 1440},${options.height ?? 900}`, "--force-device-scale-factor=1", "--no-first-run", "--no-default-browser-check",
        "--disable-extensions", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "about:blank",
      ],
      { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], detached: process.platform !== "win32" },
    ));
    const input = chrome.stdio[3] as Writable;
    const output = chrome.stdio[4] as Readable;
    input.on("error", closeCdp);
    output.on("error", closeCdp);
    const client = createCdp(input, output);
    cdp = client;
    const pageTarget = await waitFor(async () => {
      const infos = (await client.send("Target.getTargets")).targetInfos;
      return (Array.isArray(infos) ? infos : []).map(rec).find((t) => t.type === "page") ?? null;
    }, RENDER_LIMITS.serverMs, 100, signal);
    const sessionId = str((await client.send("Target.attachToTarget", { targetId: str(pageTarget.targetId), flatten: true })).sessionId);
    if (!sessionId) throw new Error("render: no se pudo abrir la pestaña de Chrome");

    const errors: string[] = [];
    const pushError = (text: string) => {
      if (errors.length < 1000) errors.push(text.slice(0, RENDER_LIMITS.maxErrorChars));
    };
    client.on("Runtime.exceptionThrown", (p, sid) => {
      if (sid !== sessionId) return;
      const d = rec(p.exceptionDetails);
      pushError(str(rec(d.exception).description) || str(d.text) || "excepción");
    });
    client.on("Runtime.consoleAPICalled", (p, sid) => {
      if (sid !== sessionId || p.type !== "error") return;
      const args = Array.isArray(p.args) ? p.args.map(rec) : [];
      pushError(args.map((a) => str(a.value) || str(a.description)).join(" ") || "console.error");
    });
    const send = async (method: string, params: Record<string, unknown> = {}, timeoutMs = 60_000): Promise<Record<string, unknown>> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          client.send(method, params, sessionId),
          new Promise<never>((_, fail) => {
            timer = setTimeout(() => fail(new Error(`render: CDP ${method} tardó más de ${timeoutMs} ms`)), timeoutMs);
          }),
        ]);
      } catch (e) {
        if (e instanceof CdpError) throw new Error(`render: CDP ${method}: ${e.message.slice(0, 300)}`);
        throw e;
      } finally {
        clearTimeout(timer);
      }
    };
    const evaluate = async (expression: string, timeoutMs?: number): Promise<unknown> => {
      const out = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, timeoutMs);
      if (out.exceptionDetails) throw new Error(`render: evaluación fallida: ${JSON.stringify(out.exceptionDetails).slice(0, 300)}`);
      return rec(out.result).value;
    };
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Page.addScriptToEvaluateOnNewDocument", { source: HOOK });
    await send("Page.navigate", { url: `http://127.0.0.1:${port}/?view=editor` });
    // Editor listo: mundo pintado y socket del editor abierto (lo guarda el gancho en su primer `send`).
    await waitFor(
      async () => (await evaluate(`!!document.querySelector('[data-jav-world]') && window.__javWcSocket?.readyState === 1`).catch(() => null)) === true,
      RENDER_LIMITS.editorMs,
      50,
      signal,
    );
    await delay(300, undefined, { signal });
    const chromeVersion = str(await evaluate("navigator.userAgent")).match(/Chrome\/([\d.]+)/)?.[1] ?? "";

    const rpc = async (method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> => {
      const timeout = AbortSignal.timeout(RENDER_LIMITS.exportMs);
      const res = await fetch(`http://127.0.0.1:${port}/api/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-jav-client": "web-capture" },
        body: JSON.stringify({ method, params }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      const body = rec(await res.json());
      if (body.ok !== true) throw new Error(`render: rpc ${method}: ${str(body.error).slice(0, 300) || "falló"}`);
      return rec(body.result);
    };

    const exportNode: RenderSession["exportNode"] = async (id, signal) => {
      // Después de importar, el frame puede seguir en tránsito hacia el editor por `doc:delta`.
      const exportDeadline = Date.now() + RENDER_LIMITS.exportMs;
      for (;;) {
        signal?.throwIfAborted();
        await evaluate(`document.fonts.ready.then(() => true)`, 10_000).catch(() => null);
        let shot: Record<string, unknown>;
        try {
          shot = await rpc("exportImage", { id, format: "png", scale: 1, context: 0 }, signal);
        } catch (error) {
          if (Date.now() > exportDeadline) throw new Error("render: no se pudo exportar el frame", { cause: error });
          await delay(250, undefined, { signal });
          continue;
        }
        const data = str(shot.data);
        if (!data) throw new Error("render: la exportación no devolvió datos");
        return {
          png: new Uint8Array(Buffer.from(data, "base64")),
          width: count(shot.width),
          height: count(shot.height),
          jsErrors: errors.slice(-RENDER_LIMITS.maxErrors),
        };
      }
    };

    let n = 0;
    const render: RenderSession["render"] = async ({ url, device, signal }) => {
      signal?.throwIfAborted();
      const errorMark = errors.length;
      const fallbackMark = fallbacks.length;
      const ref = `wc066-${++n}`;
      const t0 = performance.now();
      await evaluate(`(window.__javWcIn = [], window.__javWcSocket.send(JSON.stringify({ ...${JSON.stringify({ type: "web:import", ref, url, device })}, ...(window.__javWcShown ?? {}) })), true)`);
      type InMsg = { type: string; ref?: string; step?: string; raw: string };
      const deadline = Date.now() + RENDER_LIMITS.importMs;
      let msgs: InMsg[] = [];
      let reply: InMsg | undefined;
      while (!reply) {
        signal?.throwIfAborted();
        if (Date.now() > deadline) throw new Error(`render: la importación de ${url} no respondió en ${RENDER_LIMITS.importMs} ms`);
        await delay(50, undefined, { signal });
        const got = await evaluate(`window.__javWcIn ?? []`);
        msgs = (Array.isArray(got) ? got.map(rec) : []).map((m) => ({ type: str(m.type), ref: str(m.ref), step: str(m.step), raw: str(m.raw) }));
        reply = msgs.find((m) => m.type === "web:imported" && m.ref === ref);
      }
      const importMs = performance.now() - t0;
      const body = rec(JSON.parse(reply.raw));
      if (body.ok !== true || typeof body.id !== "string") throw new Error(`render: la importación falló: ${str(body.error).slice(0, 300) || "sin motivo"}`);
      const summary: RenderImportSummary = {
        id: body.id,
        name: str(body.name),
        nodes: count(body.nodes),
        texts: count(body.texts),
        images: count(body.images),
        blocked: count(body.blocked),
        warnings: Array.isArray(body.warnings) ? body.warnings.filter((w): w is string => typeof w === "string").slice(0, 20) : [],
      };

      const t1 = performance.now();
      const shot = await exportNode(summary.id, signal);
      const exportMs = performance.now() - t1;
      const round = (v: number) => Math.round(v * 10) / 10;
      return {
        ...shot,
        summary,
        steps: msgs.filter((m) => m.type === "web:progress" && m.ref === ref).map((m) => m.step ?? ""),
        ms: { import: round(importMs), export: round(exportMs) },
        jsErrors: errors.slice(errorMark, errorMark + RENDER_LIMITS.maxErrors),
        rawReply: reply.raw,
        fallback: fallbacks.slice(fallbackMark).at(-1) ?? null,
      };
    };

    return { port, chromeVersion, render, exportNode, close };
  } catch (err) {
    await close();
    signal?.throwIfAborted();
    throw err;
  }
}
