/**
 * Descargas del editor en la app de escritorio real, sin ventana (manual, nunca en CI):
 *   npx tsx scripts/check-desktop-downloads.ts [--skip-build]
 *
 * Lanza `electron .` (`build/desktop/main.cjs` + `dist/`) con documentos, `userData`, privados, fuentes y descargas en
 * una carpeta temporal, llavero simulado, `JAV_SMOKE_HIDDEN=1` (ventana oculta y sin icono en el Dock, solo con
 * `JAV_ALLOW_DEBUG=1` y sin empaquetar) y `JAV_SMOKE_DOWNLOAD_DIR` para que `guardDownloads` guarde sin diálogo.
 * Por CDP pulsa los controles reales (menú Exportar, menú del documento, panel de página) y comprueba que cada
 * archivo llega a disco con su contenido. Control negativo: un `<a href="/api/export…">` directo se cancela.
 * Informe en `.factory/desktop-downloads/report.json`; sale con 1 si falla una comprobación.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import WebSocket from "ws";
import type { DesktopStartup } from "../desktop/startup.ts";
import { assertSafePorts } from "./safePorts.ts";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".factory", "desktop-downloads");
const ELECTRON = createRequire(import.meta.url)("electron") as unknown as string;
const skipBuild = process.argv.includes("--skip-build");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise<number>((r, reject) => {
  const s = createServer();
  s.once("error", reject);
  s.listen(0, "127.0.0.1", () => {
    const { port } = s.address() as { port: number };
    s.close(() => r(port));
  });
});
async function until<T>(what: string, fn: () => Promise<T | undefined | null | false>, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (err) {
      last = err;
    }
    await sleep(100);
  }
  throw new Error(`tiempo agotado: ${what}${last ? ` (${String(last)})` : ""}`);
}

class Cdp {
  readonly errors: string[] = [];
  private next = 1;
  private pending = new Map<number, (m: { result?: unknown; error?: { message: string } }) => void>();
  private constructor(private ws: WebSocket) {
    // Si Electron sale o el socket se cierra, ninguna orden queda esperando para siempre (el informe y la limpieza llegan).
    ws.on("close", () => {
      for (const settle of this.pending.values()) settle({ error: { message: "el socket CDP se cerró" } });
      this.pending.clear();
    });
    ws.on("message", (raw) => {
      const msg = JSON.parse(String(raw)) as { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: { exceptionDetails?: { text?: string; exception?: { description?: string } } } };
      if (msg.id) { this.pending.get(msg.id)?.(msg); this.pending.delete(msg.id); }
      if (msg.method === "Runtime.exceptionThrown") this.errors.push(msg.params?.exceptionDetails?.exception?.description ?? msg.params?.exceptionDetails?.text ?? "error del renderer");
    });
  }
  static async open(url: string) {
    const ws = new WebSocket(url);
    await new Promise((r, j) => (ws.once("open", r), ws.once("error", j)));
    return new Cdp(ws);
  }
  send<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<T> {
    if (this.ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error(`${method}: el socket CDP está cerrado`));
    const id = this.next++;
    return new Promise<T>((r, j) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        j(new Error(`${method}: sin respuesta en ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, (m) => {
        clearTimeout(timer);
        if (m.error) j(new Error(`${method}: ${m.error.message}`));
        else r(m.result as T);
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval<T>(expression: string): Promise<T> {
    const out = await this.send<{ result: { value?: T }; exceptionDetails?: { exception?: { description?: string }; text: string } }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description ?? out.exceptionDetails.text);
    return out.result.value as T;
  }
  close() { this.ws.terminate(); }
}

/** Pulsa el primer control visible (`button`, `a` o `[role=menuitem]`) cuyo texto o aria-label empiece por `label`. */
const clickControl = (label: string, scope = "document") => `(() => {
  const want = ${JSON.stringify(label)};
  const all = [...${scope}.querySelectorAll('button, a, [role="menuitem"]')];
  const el = all.find((e) => (e.getAttribute("aria-label") ?? "").startsWith(want)) ?? all.find((e) => (e.textContent ?? "").trim().startsWith(want));
  if (!el) throw new Error("no encuentro el control «" + want + "»");
  el.click();
  return true;
})()`;

interface Case { name: string; ok: boolean; file?: string; bytes?: number; detail?: string; ms?: number }
const cases: Case[] = [];
const report: Record<string, unknown> = { startedAt: new Date().toISOString(), electron: ELECTRON, hidden: true, cases };

await mkdir(OUT, { recursive: true });
const tmp = await mkdtemp(join(tmpdir(), "jav-desktop-downloads-"));
const dirs = Object.fromEntries(["docs", "userData", "private", "fonts", "skills", "models", "downloads", "saved", "home"].map((k) => [k, join(tmp, k)])) as Record<string, string>;
for (const d of Object.values(dirs)) await mkdir(d, { recursive: true });
let app: ChildProcess | undefined;
let editor: Cdp | undefined;
let output = "";
let failed = false;

async function stopApp() {
  if (!app || app.exitCode !== null || app.signalCode !== null) return;
  const exited = new Promise<void>((r) => app!.once("exit", () => r()));
  try { process.kill(-app.pid!, "SIGTERM"); } catch { /* ya salió */ }
  await Promise.race([exited, sleep(10_000)]);
  try { process.kill(-app.pid!, "SIGKILL"); } catch { /* ya salió */ }
}
const cleanup = async () => { editor?.close(); await stopApp(); await rm(tmp, { recursive: true, force: true }); };
for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => void cleanup().finally(() => process.exit(sig === "SIGINT" ? 130 : 143)));

/** Espera un archivo terminado nuevo en descargas y lo aparta (así el siguiente caso empieza vacío). */
async function nextDownload(name: string, ms = 20_000): Promise<{ file: string; path: string; bytes: number }> {
  const file = await until(`descarga de ${name}`, async () => {
    const files = (await readdir(dirs.downloads)).filter((f) => !f.startsWith(".") && !/\.(crdownload|download|part)$/.test(f));
    if (files.length !== 1) return null;
    const a = (await stat(join(dirs.downloads, files[0]!))).size;
    await sleep(150);
    const b = (await stat(join(dirs.downloads, files[0]!))).size;
    return a === b && b > 0 ? files[0]! : null;
  }, ms);
  const dest = join(dirs.saved, `${name}-${file}`);
  await rename(join(dirs.downloads, file), dest);
  return { file, path: dest, bytes: (await stat(dest)).size };
}

async function check(name: string, run: () => Promise<Omit<Case, "name" | "ok" | "ms"> | void>) {
  const t = performance.now();
  try {
    const extra = await run();
    cases.push({ name, ok: true, ms: Math.round(performance.now() - t), ...(extra ?? {}) });
    console.log(`✔ ${name}${extra?.file ? ` · ${extra.file} (${extra.bytes} B)` : ""}`);
  } catch (err) {
    failed = true;
    cases.push({ name, ok: false, ms: Math.round(performance.now() - t), detail: err instanceof Error ? err.message : String(err) });
    console.log(`✖ ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

try {
  assert.equal(process.platform, "darwin", "esta comprobación usa la app de escritorio de macOS");
  if (!skipBuild) {
    for (const [bin, ...args] of [["vite", "build"], ["tsx", "scripts/build-desktop.ts"]] as const) {
      execFileSync(join(ROOT, "node_modules", ".bin", bin), args, { cwd: ROOT, stdio: "inherit", timeout: 300_000 });
    }
  }
  const port = await freePort(), cdpPort = await freePort();
  assertSafePorts({ port, cdpPort });
  const origin = `http://127.0.0.1:${port}`;
  const startupFile = join(tmp, "startup.json");
  const env: NodeJS.ProcessEnv = {
    ...process.env, HOME: dirs.home, JAV_PORT: String(port), JAV_USER_DATA_DIR: dirs.userData, JAV_DOCS_DIR: dirs.docs,
    JAV_PRIVATE_DIR: dirs.private, JAV_SKILLS_DIR: dirs.skills, JAV_MODELS_DIR: dirs.models, JAV_FONTS_CACHE_DIR: dirs.fonts,
    JAV_FONTS_OFFLINE: "1", JAV_SPAWN: "0", JAV_STARTUP_REPORT: startupFile, JAV_SMOKE_DOWNLOAD_DIR: dirs.downloads,
    JAV_ALLOW_DEBUG: "1", JAV_SMOKE_HIDDEN: "1",
  };
  delete env.ELECTRON_RUN_AS_NODE;
  app = spawn(ELECTRON, [ROOT, `--remote-debugging-port=${cdpPort}`, "--use-mock-keychain"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  app.stdout?.on("data", (d) => (output += String(d)));
  app.stderr?.on("data", (d) => (output += String(d)));

  const startup = await until("renderer del editor cargado", async () => {
    const r = JSON.parse(await readFile(startupFile, "utf8")) as DesktopStartup;
    if (r.phase === "failed") throw new Error(`arranque fallido: ${JSON.stringify(r)}`);
    return r.phase === "renderer-loaded" ? r : null;
  }, 60_000);
  report.startup = { port: startup.port, serverPid: startup.serverPid, desktopPid: startup.desktopPid };
  assert.equal(startup.port, port, "el servidor arrancó en otro puerto");

  const rpc = async <T>(method: string, params: Record<string, unknown> = {}) => {
    const res = await fetch(`${origin}/api/rpc`, { method: "POST", headers: { "content-type": "application/json", "x-jav-client": "smoke" }, body: JSON.stringify({ method, params }), signal: AbortSignal.timeout(30_000) });
    const body = await res.json() as { ok: boolean; result: T; error?: string };
    assert.ok(body.ok, `${method}: ${body.error}`);
    return body.result;
  };
  const doc = await rpc<{ id: string }>("createDocument", { name: "Descargas escritorio ñ", template: "blank" });
  await rpc("batch", { agent: "Tú", docId: doc.id, ops: [{ op: "insert", node: {
    id: "dl-frame", type: "frame", name: "Tarjeta", x: 0, y: 0, width: 320, height: 200, fill: "#FFFFFF",
    children: [{ id: "dl-text", type: "text", text: "CANARIO-DESCARGA", x: 24, y: 24, fontSize: 24, color: "#111111" }],
  } }] });

  const targets = async () => (await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const target = await until("pestaña del editor", async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith(origin)));
  editor = await Cdp.open(target.webSocketDebuggerUrl);
  await editor.send("Runtime.enable");
  await editor.send("Page.enable");
  await editor.send("Page.navigate", { url: `${origin}/?view=editor` });
  await until("documento en el lienzo", () => editor!.eval<boolean>(`!!document.querySelector('[data-jav-id="dl-text"]')`), 30_000);
  await check("sin ventana: la app no tiene ventanas en pantalla", async () => {
    // `document.visibilityState` dice «visible» aunque la ventana nunca se muestre: se pregunta al gestor de ventanas.
    const probe = join(tmp, "onscreen.swift");
    await writeFile(probe, [
      "import CoreGraphics",
      "let pid = Int32(CommandLine.arguments[1])!",
      "let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []",
      "print(list.filter { ($0[kCGWindowOwnerPID as String] as? Int32) == pid && (($0[kCGWindowLayer as String] as? Int) ?? 0) == 0 }.count)",
    ].join("\n"));
    const count = Number(execFileSync("swift", [probe, String(startup.desktopPid)], { encoding: "utf8", timeout: 60_000 }).trim());
    assert.equal(count, 0, `${count} ventanas de Jav en pantalla`);
    return { detail: "0 ventanas en pantalla (CGWindowList)" };
  });
  const pageId = await editor.eval<string>(`document.querySelector('[role="listbox"][aria-label="Páginas"] [aria-selected="true"]')?.getAttribute("data-page-id") ?? ""`);
  const escape = () => editor!.eval(`(document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true })), document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);

  await check("control: enlace directo a /api/export se cancela en escritorio", async () => {
    await editor!.eval(`(() => { const a = document.createElement("a"); a.href = ${JSON.stringify(`/api/export?format=html&page=${encodeURIComponent(pageId)}`)}; a.download = "directo.html"; document.body.appendChild(a); a.click(); a.remove(); return true; })()`);
    await sleep(3000);
    const left = (await readdir(dirs.downloads)).filter((f) => !f.startsWith("."));
    assert.deepEqual(left, [], `el enlace directo dejó archivos: ${left.join(", ")}`);
    return { detail: "sin archivo tras 3 s (guardDownloads lo cancela)" };
  });

  await check("menú Exportar › HTML de la página", async () => {
    await escape();
    await editor!.eval(clickControl("Exportar"));
    await until("menú Exportar", () => editor!.eval<boolean>(`!!document.querySelector('[role="menuitem"]')`));
    await editor!.eval(clickControl("Exportar HTML de la página"));
    const dl = await nextDownload("menu-html");
    const body = await readFile(dl.path, "utf8");
    assert.match(dl.file, /\.html$/);
    assert.ok(body.includes("CANARIO-DESCARGA"), "el HTML no contiene el texto de la página");
    return { file: dl.file, bytes: dl.bytes };
  });

  const selectFrame = async () => {
    await escape();
    const ok = await editor!.eval<boolean>(`(() => { const el = document.querySelector('[data-layer-id="dl-frame"]'); if (!el) return false; el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); return true; })()`);
    assert.ok(ok, "no encuentro la capa dl-frame en Capas");
    await until("dl-frame seleccionado", () => editor!.eval<boolean>(`document.querySelector('[data-layer-id="dl-frame"]')?.getAttribute("aria-selected") === "true"`));
  };

  await check("menú Exportar › React + Tailwind (.tsx)", async () => {
    await selectFrame();
    await editor!.eval(clickControl("Exportar"));
    await until("menú Exportar", () => editor!.eval<boolean>(`!!document.querySelector('[role="menuitem"]')`));
    await editor!.eval(clickControl("React + Tailwind"));
    const dl = await nextDownload("menu-react");
    const body = await readFile(dl.path, "utf8");
    assert.match(dl.file, /\.tsx$/);
    assert.match(body, /export (default )?(function|const)/);
    assert.ok(body.includes("CANARIO-DESCARGA"));
    return { file: dl.file, bytes: dl.bytes };
  });

  await check("menú Exportar › Tema Tailwind (.css)", async () => {
    await selectFrame();
    await editor!.eval(clickControl("Exportar"));
    await until("menú Exportar", () => editor!.eval<boolean>(`!!document.querySelector('[role="menuitem"]')`));
    await editor!.eval(clickControl("Tema Tailwind"));
    const dl = await nextDownload("menu-theme");
    assert.match(dl.file, /\.css$/);
    assert.match(await readFile(dl.path, "utf8"), /@theme/);
    return { file: dl.file, bytes: dl.bytes };
  });

  const checkJav = async (path: string) => {
    const parsed = JSON.parse(await readFile(path, "utf8")) as { name: string; pages: { children: { id: string }[] }[] };
    assert.equal(parsed.name, "Descargas escritorio ñ");
    assert.ok(parsed.pages.some((p) => p.children.some((c) => c.id === "dl-frame")), "el .jav no tiene el frame");
  };

  await check("menú Exportar › Proyecto Jav (.jav)", async () => {
    await escape();
    await editor!.eval(clickControl("Exportar"));
    await until("menú Exportar", () => editor!.eval<boolean>(`!!document.querySelector('[role="menuitem"]')`));
    await editor!.eval(clickControl("Proyecto Jav"));
    const dl = await nextDownload("menu-jav");
    assert.equal(dl.file, "Descargas escritorio ñ.jav");
    await checkJav(dl.path);
    return { file: dl.file, bytes: dl.bytes };
  });

  await check("menú del documento › Descargar .jav", async () => {
    await escape();
    await editor!.eval(`(() => { const b = [...document.querySelectorAll('header button')].find((e) => (e.textContent ?? "").includes("Descargas escritorio")); if (!b) throw new Error("no encuentro el menú del documento"); b.click(); return true; })()`);
    await until("menú del documento", () => editor!.eval<boolean>(`[...document.querySelectorAll('button')].some((e) => (e.textContent ?? "").trim() === "Descargar .jav")`));
    await editor!.eval(clickControl("Descargar .jav"));
    const dl = await nextDownload("documents-jav");
    await checkJav(dl.path);
    return { file: dl.file, bytes: dl.bytes };
  });

  await check("panel de página › HTML", async () => {
    await escape();
    await escape();
    await until("panel «Exportar página»", () => editor!.eval<boolean>(`[...document.querySelectorAll('h2, h3, button, span')].some((e) => (e.textContent ?? "").trim() === "Exportar página")`), 10_000);
    await editor!.eval(`(() => { const head = [...document.querySelectorAll('h2, h3, button, span')].find((e) => (e.textContent ?? "").trim() === "Exportar página"); let sec = head; while (sec && !sec.querySelector('[data-tip="Página HTML autocontenida"]')) sec = sec.parentElement; const b = sec?.querySelector('[data-tip="Página HTML autocontenida"]'); if (!b) throw new Error("no encuentro el botón HTML del panel"); b.click(); return true; })()`);
    const dl = await nextDownload("page-html");
    assert.ok((await readFile(dl.path, "utf8")).includes("CANARIO-DESCARGA"));
    return { file: dl.file, bytes: dl.bytes };
  });

  report.rendererErrors = editor.errors;
  if (editor.errors.length) { failed = true; console.log(`✖ errores de JavaScript en el editor: ${editor.errors.join(" | ")}`); }
} catch (err) {
  failed = true;
  report.error = err instanceof Error ? err.message : String(err);
  console.error(`✖ ${report.error}`);
  console.error(output.split("\n").slice(-40).join("\n"));
} finally {
  report.finishedAt = new Date().toISOString();
  report.ok = !failed;
  await writeFile(join(OUT, "report.json"), JSON.stringify(report, null, 2) + "\n");
  await cleanup();
}
console.log(`${failed ? "✖ Falló" : "✔ Todo bien"} · ${cases.filter((c) => c.ok).length}/${cases.length} casos · informe en ${join(OUT, "report.json")}`);
process.exit(failed ? 1 : 0);
