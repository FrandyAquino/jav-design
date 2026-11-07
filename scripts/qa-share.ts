/**
 * Sprint 7 · QA de snapshots compartidos con Chrome headless real (sin pestaña del usuario). Todo aislado en una
 * carpeta temporal: documentos, caché de fuentes sembrada y offline, snapshots y perfil de Chrome. Comprueba:
 *
 * - la vista `/s/<token>` se pinta con fuentes, imágenes e iconos dentro, en un origen opaco (sandbox) y sin
 *   ninguna petición de red salvo la propia página (proxy sumidero + registro de `Network`);
 * - el botón «Descargar HTML» descarga de verdad (sandbox con `allow-downloads`) y el archivo es byte a byte el
 *   guardado;
 * - el archivo descargado abierto desde `file://` (sin servidor) se pinta igual y tampoco pide nada;
 * - cambiar de página con anclas, modo oscuro y capturas en `--out` (por defecto `.factory/shots/share/`).
 *
 * Uso: `npx tsx scripts/qa-share.ts [--out dir] [--keep]`. Sale con 1 si algo falla.
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Readable, Writable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createDocLocks } from "../src/server/api/docLocks.ts";
import { createShareRpc } from "../src/server/api/shareRpc.ts";
import { ShareStore } from "../src/server/share/store.ts";
import { DocStore } from "../src/server/storage/documents.ts";
import { chromeArgs, chromeEnv, findChrome, startSink } from "../src/server/web/chrome.ts";
import { createCdp, type CdpParams } from "../src/server/web/cdp.ts";
import { richDocument, seededFontCache, startShareServer } from "../tests/helpers/shareFixtures.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const outDir = resolve(args.includes("--out") ? args[args.indexOf("--out") + 1]! : join(ROOT, ".factory/shots/share"));
const keep = args.includes("--keep");
const failures: string[] = [];
const report: Record<string, unknown> = {};
const expect = (name: string, ok: boolean, detail = "") => {
  if (!ok) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  console.log(`${ok ? "✔" : "✖"} ${name}${detail && !ok ? ` — ${detail}` : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const chromePath = findChrome(process.env, process.platform);
if (!chromePath) {
  console.error("No hay Chrome: define CHROME_PATH.");
  process.exit(2);
}

const tmp = mkdtempSync(join(tmpdir(), "jav-qa-share-"));
mkdirSync(outDir, { recursive: true });
const store = new DocStore(join(tmp, "docs"));
await store.init();
const docId = await store.create("QA");
await store.commit(docId, richDocument("Snapshot QA · Ñandú"), { agent: "Tú", summary: "qa", nodeIds: [] });
const shares = new ShareStore({ dir: join(tmp, "shares") });
await shares.init();
const { cache, fetches } = seededFontCache(join(tmp, "fonts"));
const srv = await startShareServer(() => shares);
let srvClosed = false;
const rpc = createShareRpc({ store, exclusive: createDocLocks(), shares, fonts: cache, origin: `http://127.0.0.1:${srv.port}` });
const { info } = await rpc.create({ id: docId });
const stored = await shares.read(new URL(info.url).pathname.slice(3));

// Chrome con los argumentos del importador de webs, salvo que aquí sí se deja hablar con 127.0.0.1 (el servidor de QA).
// Todo lo demás va al sumidero (que cuenta intentos) y el DNS está anulado.
const sink = await startSink();
const profile = mkdtempSync(join(tmpdir(), "jav-qa-share-chrome-"));
mkdirSync(join(profile, "tmp"));
const downloads = join(tmp, "downloads");
mkdirSync(downloads);
const child = spawn(chromePath, chromeArgs(profile, sink.port, { width: 1280, height: 860 }).map((a) =>
    a === "--proxy-bypass-list=<-loopback>" ? "--proxy-bypass-list=127.0.0.1" : a === "--host-resolver-rules=MAP * ~NOTFOUND" ? "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1" : a,
  ), {
  stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
  detached: process.platform !== "win32",
  env: chromeEnv(profile, process.platform, process.env),
});
// Tope total: nunca deja un Chrome ni carpetas temporales colgados.
setTimeout(() => {
  console.error("✖ QA: tiempo total agotado (120 s)");
  try {
    if (child.pid) process.kill(-child.pid, "SIGKILL");
  } catch {
    /* ya no existe */
  }
  rmSync(profile, { recursive: true, force: true });
  if (!keep) rmSync(tmp, { recursive: true, force: true });
  process.exit(1);
}, 120_000).unref();
const cdp = createCdp(child.stdio[3] as Writable, child.stdio[4] as Readable);
const events: { method: string; params: CdpParams }[] = [];
const watch = (method: string) => cdp.on(method, (params) => events.push({ method, params }));
["Network.requestWillBeSent", "Log.entryAdded", "Runtime.consoleAPICalled", "Browser.downloadProgress", "Browser.downloadWillBegin", "Page.loadEventFired"].forEach(watch);

async function until<T>(fn: () => T | undefined | null | false, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("tiempo agotado");
    await sleep(50);
  }
}

try {
  const { targetId } = (await cdp.send("Target.createTarget", { url: "about:blank" })) as { targetId: string };
  const { sessionId } = (await cdp.send("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string };
  const send = (m: string, p: CdpParams = {}) => cdp.send(m, p, sessionId);
  await send("Page.enable");
  await send("Network.enable");
  await send("Log.enable");
  await send("Runtime.enable");
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath: downloads, eventsEnabled: true });

  const evaluate = async (expression: string): Promise<unknown> => {
    const r = (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })) as { result?: { value?: unknown }; exceptionDetails?: unknown };
    if (r.exceptionDetails) throw new Error(`evaluate: ${JSON.stringify(r.exceptionDetails).slice(0, 300)}`);
    return r.result?.value;
  };
  const navigate = async (url: string) => {
    const before = events.filter((e) => e.method === "Page.loadEventFired").length;
    await send("Page.navigate", { url });
    await until(() => events.filter((e) => e.method === "Page.loadEventFired").length > before);
    await evaluate("document.fonts.ready.then(() => true)");
    await sleep(150);
  };
  const shot = async (name: string) => {
    const { data } = (await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false })) as { data: string };
    const file = join(outDir, `${name}.png`);
    writeFileSync(file, Buffer.from(data, "base64"));
    return file;
  };
  const probe = () =>
    evaluate(`(() => {
      const visible = [...document.querySelectorAll("section.jav-p")].filter((s) => getComputedStyle(s).display !== "none").map((s) => s.id);
      const fonts = [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/"/g, "") + ":" + f.style);
      const bg = [...document.querySelectorAll('[data-name="Foto"], [data-name="Logo SVG"]')].map((e) => getComputedStyle(e).backgroundImage.slice(0, 30));
      return {
        origin: window.origin,
        scripts: document.scripts.length,
        visible,
        fonts: [...new Set(fonts)].sort(),
        lobster: document.fonts.check('22px "Lobster"'),
        own: document.fonts.check('16px "Mi Fuente"'),
        svgs: document.querySelectorAll("svg").length,
        bg,
        download: !!document.querySelector("a.jav-dl"),
        title: document.title,
      };
    })()`) as Promise<Record<string, unknown>>;
  const requests = (from: number) => events.slice(from).filter((e) => e.method === "Network.requestWillBeSent").map((e) => String((e.params.request as { url: string }).url));

  // ── Vista servida (claro; el oscuro va aparte) ──
  const LIGHT = { features: [{ name: "prefers-color-scheme", value: "light" }] };
  await send("Emulation.setEmulatedMedia", LIGHT);
  let mark = events.length;
  await navigate(info.url);
  const view = await probe();
  report.view = view;
  expect("vista: origen opaco (sandbox sin allow-same-origin)", view.origin === "null", String(view.origin));
  expect("vista: sin scripts", view.scripts === 0);
  expect("vista: se ve la primera página", JSON.stringify(view.visible) === '["jav-p-1"]', JSON.stringify(view.visible));
  expect("vista: fuentes incrustadas cargadas (Inter, Lobster, propia)", view.lobster === true && view.own === true && (view.fonts as string[]).some((f) => f.startsWith("Inter:normal")), JSON.stringify(view.fonts));
  expect("vista: iconos en <svg> (Lucide, Material, Phosphor, vector)", (view.svgs as number) >= 4, String(view.svgs));
  expect("vista: imágenes en data:", (view.bg as string[]).length === 2 && (view.bg as string[]).every((b) => b.startsWith('url("data:image/')), JSON.stringify(view.bg));
  expect("vista: botón de descarga presente", view.download === true);
  const viewReqs = requests(mark);
  report.viewRequests = viewReqs;
  expect("vista: única petición = la propia página (las data: no salen a red)", viewReqs.filter((u) => !u.startsWith("data:")).every((u) => u === info.url), JSON.stringify(viewReqs));
  report.shots = [await shot("share-view")];

  // Página 2 por ancla, sin JS (desde otra página: un cambio de ancla en la misma no dispara `load`).
  await navigate("about:blank");
  await navigate(`${info.url}#jav-p-2`);
  const p2 = await probe();
  expect("ancla #jav-p-2: se ve la segunda página", JSON.stringify(p2.visible) === '["jav-p-2"]', JSON.stringify(p2.visible));
  (report.shots as string[]).push(await shot("share-view-page2"));

  // Modo oscuro (envoltorio) y movimiento reducido.
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }, { name: "prefers-reduced-motion", value: "reduce" }] });
  await navigate(info.url);
  const barBg = await evaluate(`getComputedStyle(document.querySelector(".jav-bar")).backgroundColor`);
  expect("modo oscuro: la cabecera cambia", barBg === "rgb(35, 35, 38)", String(barBg));
  (report.shots as string[]).push(await shot("share-view-dark"));
  await send("Emulation.setEmulatedMedia", LIGHT);
  await navigate(info.url);

  // ── Descargar con el botón de la vista ──
  const rect = (await evaluate(`(() => { const r = document.querySelector("a.jav-dl").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`)) as { x: number; y: number };
  for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: rect.x, y: rect.y, button: "left", clickCount: 1 });
  const done = await until(() => events.find((e) => e.method === "Browser.downloadProgress" && (e.params.state === "completed" || e.params.state === "canceled")), 15_000);
  expect("descarga desde la vista completada (sandbox con allow-downloads)", done.params.state === "completed", String(done.params.state));
  const begin = events.find((e) => e.method === "Browser.downloadWillBegin");
  report.suggestedFilename = begin?.params.suggestedFilename;
  expect("descarga: nombre sugerido del snapshot", begin?.params.suggestedFilename === info.fileName, String(begin?.params.suggestedFilename));
  const files = readdirSync(downloads).filter((f) => !f.endsWith(".crdownload"));
  const downloaded = files.length === 1 ? readFileSync(join(downloads, files[0]!)) : Buffer.alloc(0);
  expect("descarga: byte a byte el HTML guardado", !!stored && downloaded.equals(stored.html), `${downloaded.length} vs ${stored?.html.length}`);

  // ── Archivo descargado, sin servidor ──
  const offlineFile = join(tmp, "copia.html");
  writeFileSync(offlineFile, downloaded);
  await srv.close();
  srvClosed = true;
  mark = events.length;
  await navigate(pathToFileURL(offlineFile).href);
  const file = await probe();
  report.file = file;
  expect("archivo: se pinta sin servidor con sus fuentes", file.lobster === true && file.own === true, JSON.stringify(file.fonts));
  expect("archivo: imágenes e iconos", (file.svgs as number) >= 4 && (file.bg as string[]).every((b) => b.startsWith('url("data:image/')));
  expect("archivo: sin botón de descarga ni token", file.download === false && !downloaded.toString().includes(new URL(info.url).pathname.slice(3)));
  const fileReqs = requests(mark).filter((u) => !u.startsWith("data:"));
  expect("archivo: ninguna petición salvo el propio archivo", fileReqs.every((u) => u.startsWith("file://")), JSON.stringify(fileReqs));
  (report.shots as string[]).push(await shot("share-file"));

  const csp = events.filter((e) => e.method === "Log.entryAdded" && /Content Security Policy|Refused/i.test(String((e.params.entry as { text?: string }).text)));
  report.cspViolations = csp.map((e) => (e.params.entry as { text: string }).text.slice(0, 200));
  expect("sin violaciones de CSP (nada intentó cargar fuera)", csp.length === 0, JSON.stringify(report.cspViolations));
  // El sumidero también recibe el tráfico de fondo del propio Chrome (servicios del navegador, no de la página): se
  // informa, pero la prueba de la página es el registro de `Network` de su pestaña (arriba) y la ausencia de CSP.
  report.sinkHitsChromeBackground = sink.hits();
  expect("caché de fuentes: 0 descargas", fetches.length === 0);
} catch (err) {
  failures.push(`excepción: ${err instanceof Error ? err.message : String(err)}`);
  console.error(err);
} finally {
  cdp.close();
  try {
    if (child.pid) process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
  await sink.close();
  if (!srvClosed) await srv.close().catch(() => {});
  await store.flush();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
  if (!keep) rmSync(tmp, { recursive: true, force: true });
  else console.log(`(conservado) ${tmp}`);
}

console.log(JSON.stringify({ ok: failures.length === 0, failures, ...report }, null, 2));
process.exit(failures.length ? 1 : 0);
