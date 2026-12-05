/**
 * Sonda de Electron real para `scripts/check-desktop-capture.ts` (spec 066 · F4-T8). Corre como proceso principal de
 * Electron (`electron probe.cjs`, compilada con esbuild por el script) y usa los módulos **reales** de la vista
 * integrada (`createCaptureView`, `captureNet`, `localFolder`, `clearCaptureData`) con las clases reales de Electron.
 *
 * Lo único que añade es observación: envuelve `session.fromPartition` para registrar cada `onBeforeRequest` tal como
 * lo ve `captureNet` (id, tipo, `initiatorOrigin`, marco) con su decisión, y las peticiones de permiso con su
 * respuesta. No cambia ninguna decisión.
 *
 * Configuración: `JAV_CAPTURE_PROBE` (ruta absoluta de un JSON que escribe el script). Resultado: el JSON de
 * `outFile`. Nunca usa la red real: todo va a los servidores de fixtures y al servidor de Jav simulado del script.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { readFileSync } from "node:fs";
import { readdir, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { app, BrowserWindow, protocol, session, WebContentsView } from "electron";
import { captureSchemes } from "../../desktop/captureBridge.ts";
import { type CaptureView, type CaptureViewState, clearCaptureData, createCaptureView } from "../../desktop/captureView.ts";
import { readSnapshot } from "../../src/core/web/snapshot/snapshotRead.ts";
import { SNAPSHOT_CAPTURE_PARAMS } from "../../src/core/web/snapshot/snapshotTypes.ts";
import { selfAddresses } from "../../src/server/web/netPolicy.ts";

export interface ProbeConfig {
  /** `http://127.0.0.1:{A}` */
  fixtureA: string;
  /** `http://localhost:{B}` (otro sitio: el iframe es un OOPIF). */
  fixtureB: string;
  /** Puerto del servidor de Jav simulado (cuenta toda petición que le llegue). */
  javPort: number;
  /** Carpeta servida por `jav-local://` (con `secret.txt` en su carpeta padre). */
  folder: string;
  userData: string;
  downloads: string;
  outFile: string;
  /** Lee los aciertos del servidor de Jav simulado y del de fixtures (`GET {fixtureA}/__hits`). */
  hitsUrl: string;
}

export interface ProbeRequest {
  id: number;
  url: string;
  resourceType: string;
  initiatorOrigin: string | null;
  frameUrl: string | null;
  cancel: boolean | null;
}

export interface ProbeCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface ProbeReport {
  electron: string;
  chrome: string;
  checks: ProbeCheck[];
  metrics: Record<string, number>;
  requests: ProbeRequest[];
  permissions: { permission: string; granted: boolean }[];
  logs: string[];
  error?: string;
}

const cfgPath = process.env.JAV_CAPTURE_PROBE;
if (!cfgPath) {
  console.error("Falta JAV_CAPTURE_PROBE");
  process.exit(2);
}
const config = JSON.parse(readFileSync(cfgPath, "utf8")) as ProbeConfig;

// Antes de `ready`: el mismo esquema que la app y un perfil temporal (nada del de la persona).
protocol.registerSchemesAsPrivileged(captureSchemes());
app.setPath("userData", config.userData);
app.setPath("downloads", config.downloads);

const report: ProbeReport = {
  electron: process.versions.electron ?? "?",
  chrome: process.versions.chrome ?? "?",
  checks: [],
  metrics: {},
  requests: [],
  permissions: [],
  logs: [],
};
const check = (name: string, ok: boolean, detail = "") => {
  report.checks.push({ name, ok, detail });
  console.log(`${ok ? "ok  " : "FALLA"} ${name}${detail ? ` · ${detail}` : ""}`);
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor<T>(label: string, fn: () => T | undefined | null | false, ms = 8000): Promise<T> {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(15);
  }
  throw new Error(`tiempo agotado: ${label}`);
}
const withTimeout = <T>(p: Promise<T>, ms: number, label: string) =>
  Promise.race([p, new Promise<never>((_, j) => setTimeout(() => j(new Error(`tiempo agotado: ${label}`)), ms))]);

// ── Observación (sin cambiar decisiones) ─────────────────────────────────────────────────────────────────────

type BeforeRequestListener = (details: Electron.OnBeforeRequestListenerDetails, callback: (response: Electron.CallbackResponse) => void) => void;
interface WebRequestLike {
  onBeforeRequest(filter: Electron.WebRequestFilter, listener: BeforeRequestListener | null): void;
}
type PermissionHandler = (wc: Electron.WebContents, permission: string, callback: (granted: boolean) => void, details: Electron.PermissionRequest) => void;
interface PermissionLike {
  setPermissionRequestHandler(handler: PermissionHandler | null): void;
}

let folderToken = "";
const scrub = (url: string) => (folderToken ? url.split(folderToken).join("<token>") : url).replace(/jav-local:\/\/[A-Za-z0-9_-]{16,}/g, "jav-local://<otro>");

const patched = new WeakSet<object>();
function observe(ses: Electron.Session): Electron.Session {
  if (patched.has(ses)) return ses;
  patched.add(ses);
  const wr = ses.webRequest as unknown as WebRequestLike;
  const origBefore = wr.onBeforeRequest.bind(wr);
  wr.onBeforeRequest = (filter, listener) =>
    origBefore(
      filter,
      listener
        ? (details, callback) => {
            let frameUrl: string | null;
            try {
              frameUrl = details.frame ? scrub(details.frame.url) : null;
            } catch {
              frameUrl = "(destruido)";
            }
            const rec: ProbeRequest = {
              id: details.id,
              url: scrub(details.url),
              resourceType: details.resourceType,
              initiatorOrigin: typeof details.initiatorOrigin === "string" ? scrub(details.initiatorOrigin) : null,
              frameUrl,
              cancel: null,
            };
            report.requests.push(rec);
            listener(details, (response) => {
              rec.cancel = response.cancel === true;
              callback(response);
            });
          }
        : null,
    );
  const perm = ses as unknown as PermissionLike;
  const origPerm = perm.setPermissionRequestHandler.bind(perm);
  perm.setPermissionRequestHandler = (handler) =>
    origPerm(
      handler
        ? (wc, permission, callback, details) =>
            handler(wc, permission, (granted) => {
              report.permissions.push({ permission, granted });
              callback(granted);
            }, details)
        : null,
    );
  return ses;
}
const observedSession = { fromPartition: (p: string) => observe(session.fromPartition(p)) };

/** `WebContentsView` que recuerda sus instancias (para leer su `webContents` real). */
const views: WebContentsView[] = [];
class RecordingView extends WebContentsView {
  constructor(options: Electron.WebContentsViewConstructorOptions) {
    super(options);
    views.push(this);
  }
}

// ── Sonda ────────────────────────────────────────────────────────────────────────────────────────────────────

async function main(cfg: ProbeConfig): Promise<void> {
  const javOrigin = `http://127.0.0.1:${cfg.javPort}`;
  const hits = async (): Promise<{ jav: number; local: number }> => (await (await fetch(cfg.hitsUrl)).json()) as { jav: number; local: number };
  const win = new BrowserWindow({ width: 1100, height: 760, show: true, title: "Sonda de captura (F4-T8)", webPreferences: { sandbox: true, contextIsolation: true } });
  await win.loadURL("about:blank");
  let windowsCreated = 0;
  app.on("browser-window-created", () => (windowsCreated += 1));

  const states: CaptureViewState[] = [];
  const blocks: string[] = [];
  const open = (remember: boolean): { view: CaptureView; contents: () => Electron.WebContents } => {
    const before = views.length;
    const view = createCaptureView<WebContentsView, Electron.Session>(
      {
        window: win,
        remember,
        onState: (s) => states.push(s),
        live: { javPorts: new Set([cfg.javPort, 4573, 5173]), ownIps: () => new Set(selfAddresses()) },
        editorOrigin: javOrigin,
        lookup: async (host) => (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address),
        onBlock: (k) => blocks.push(k),
        log: (code) => report.logs.push(code),
      },
      { WebContentsView: RecordingView, session: observedSession },
    );
    const instance = views[before]!;
    return { view, contents: () => instance.webContents };
  };
  const lastState = () => states.at(-1);
  const ev = <T>(c: Electron.WebContents, js: string, ms = 10_000) => withTimeout(c.executeJavaScript(js, true) as Promise<T>, ms, "executeJavaScript");
  const loaded = (c: Electron.WebContents, url: string) => waitFor(`carga de ${scrub(url)}`, () => c.getURL() === url && !c.isLoading());

  // ── 1. Vista en memoria, navegación de la persona ──
  const v1 = open(false);
  await waitFor("vista abierta", () => lastState()?.state === "open");
  v1.view.setRect({ x: 0, y: 0, w: 1000, h: 700 });
  const pageUrl = `${cfg.fixtureA}/probe.html`;
  let t = performance.now();
  check("navigate de la persona aceptada", v1.view.navigate(pageUrl));
  await loaded(v1.contents(), pageUrl);
  report.metrics.navigateMs = Math.round(performance.now() - t);
  const mainNav = report.requests.find((r) => r.url === pageUrl && r.resourceType === "mainFrame");
  check("loadURL: navegación del marco principal sin initiatorOrigin (lo que asume captureNet)", mainNav !== undefined && mainNav.initiatorOrigin === null, JSON.stringify(mainNav ?? null));
  const img = report.requests.find((r) => r.url.startsWith(`${cfg.fixtureA}/pixel.png`));
  check("subrecurso con initiatorOrigin = origen de la página", img?.initiatorOrigin === cfg.fixtureA, JSON.stringify(img ?? null));
  check("subrecurso: frame.url = documento que lo pide", img?.frameUrl === pageUrl, img?.frameUrl ?? "sin marco");
  const sub = report.requests.find((r) => r.resourceType === "subFrame");
  check("iframe de otro sitio: subFrame con initiatorOrigin del padre", sub?.initiatorOrigin === cfg.fixtureA, JSON.stringify(sub ?? null));

  // ── 2. OOPIF con Target.setAutoAttach por el depurador de la vista ──
  const attached: { sessionId: string; type: string; url: string }[] = [];
  const off = v1.view.onCdpEvent((method, params) => {
    if (method !== "Target.attachedToTarget") return;
    const p = params as { sessionId?: string; targetInfo?: { type?: string; url?: string } };
    attached.push({ sessionId: String(p.sessionId ?? ""), type: String(p.targetInfo?.type ?? ""), url: String(p.targetInfo?.url ?? "") });
  });
  t = performance.now();
  await v1.view.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  const frame = await waitFor("Target.attachedToTarget del iframe", () => attached.find((a) => a.type === "iframe"), 5000).catch(() => null);
  report.metrics.oopifAttachMs = Math.round(performance.now() - t);
  check("OOPIF: Target.setAutoAttach adjunta el iframe de otro sitio con sessionId", frame !== null && frame.sessionId.length > 0, frame ? `${frame.type} ${frame.url}` : JSON.stringify(attached));
  if (frame) {
    const inner = (await v1.view.send("Runtime.evaluate", { expression: "document.body.innerText", returnByValue: true }, frame.sessionId)) as { result?: { value?: unknown } };
    check("OOPIF: órdenes con sessionId llegan al iframe", String(inner.result?.value ?? "").includes("IFRAME-066"));
    const frameSnap = (await v1.view.send("DOMSnapshot.captureSnapshot", { ...SNAPSHOT_CAPTURE_PARAMS, computedStyles: [...SNAPSHOT_CAPTURE_PARAMS.computedStyles] }, frame.sessionId)) as unknown;
    let frameOk: boolean;
    try {
      frameOk = readSnapshot(frameSnap).stats.textBoxes > 0;
    } catch {
      frameOk = false;
    }
    check("OOPIF: captureSnapshot en la sesión del iframe pasa readSnapshot", frameOk);
  }
  await v1.view.send("Target.setAutoAttach", { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }).catch(() => {});
  off();

  // ── 3. Contrato del snapshot en Electron ──
  t = performance.now();
  const raw = (await v1.view.send("DOMSnapshot.captureSnapshot", { ...SNAPSHOT_CAPTURE_PARAMS, computedStyles: [...SNAPSHOT_CAPTURE_PARAMS.computedStyles] })) as {
    documents?: { layout?: Record<string, unknown>; textBoxes?: Record<string, unknown>; nodes?: Record<string, unknown> }[];
    strings?: unknown[];
  };
  report.metrics.snapshotMs = Math.round(performance.now() - t);
  const doc0 = raw.documents?.[0];
  const tb = doc0?.textBoxes;
  const tbKeys = tb ? Object.keys(tb).sort().join(",") : "";
  check("snapshot: documents[].textBoxes con columnas bounds/layoutIndex/length/start", tbKeys === "bounds,layoutIndex,length,start", tbKeys);
  const layoutKeys = doc0?.layout ? Object.keys(doc0.layout).sort().join(",") : "";
  const layoutCols = ["bounds", "nodeIndex", "paintOrders", "stackingContexts", "styles", "text"];
  check("snapshot: layout con nodeIndex/styles/bounds/text/stackingContexts/paintOrders", layoutCols.every((k) => layoutKeys.split(",").includes(k)), layoutKeys);
  const styleRows = ((doc0?.layout?.styles as unknown[][] | undefined) ?? []).filter((r) => Array.isArray(r) && r.length > 0);
  const want = SNAPSHOT_CAPTURE_PARAMS.computedStyles.length;
  check("snapshot: cada fila de styles no vacía tiene una columna por propiedad pedida", styleRows.length > 0 && styleRows.every((r) => r.length === want), `${styleRows.length} filas · ${[...new Set(styleRows.map((r) => r.length))].join("/")} de ${want}`);
  // Unidades de `layout.bounds`: px CSS (como en Chrome) o px de dispositivo. Se compara con el DOM de la página.
  {
    const strings = (raw.strings ?? []) as string[];
    const nodes = doc0?.nodes as { nodeName?: number[] } | undefined;
    const layout = doc0?.layout as { nodeIndex?: number[]; bounds?: number[][] } | undefined;
    const h1 = nodes?.nodeName?.findIndex((i) => strings[i] === "H1") ?? -1;
    const li = layout?.nodeIndex?.indexOf(h1) ?? -1;
    const snapBox = li >= 0 ? layout?.bounds?.[li] : undefined;
    const dom = await ev<number[]>(v1.contents(), "(() => { const r = document.querySelector('h1').getBoundingClientRect(); return [r.left + scrollX, r.top + scrollY, r.width, r.height, devicePixelRatio]; })()");
    report.metrics.viewDevicePixelRatio = dom[4]!;
    const same = !!snapBox && snapBox.every((v, i) => Math.abs(v - dom[i]!) <= 1);
    check("snapshot: layout.bounds en px CSS (iguales a getBoundingClientRect con devicePixelRatio " + dom[4] + ")", same, `snapshot ${JSON.stringify(snapBox)} · DOM ${JSON.stringify(dom.slice(0, 4))}`);
    // Informativo (propuesta de arreglo): con `deviceScaleFactor: 1` emulado, ¿vuelven a px CSS?
    await v1.view.send("Emulation.setDeviceMetricsOverride", { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });
    const raw1 = (await v1.view.send("DOMSnapshot.captureSnapshot", { ...SNAPSHOT_CAPTURE_PARAMS, computedStyles: [...SNAPSHOT_CAPTURE_PARAMS.computedStyles] })) as typeof raw;
    await v1.view.send("Emulation.clearDeviceMetricsOverride", {});
    const d1 = raw1.documents?.[0] as { layout?: { nodeIndex?: number[]; bounds?: number[][] }; nodes?: { nodeName?: number[] } } | undefined;
    const s1 = (raw1.strings ?? []) as string[];
    const h1b = d1?.nodes?.nodeName?.findIndex((i) => s1[i] === "H1") ?? -1;
    const box1 = d1?.layout?.bounds?.[d1.layout.nodeIndex?.indexOf(h1b) ?? -1];
    const fixed = !!box1 && box1.every((v, i) => Math.abs(v - dom[i]!) <= 1);
    check(`informativo: con deviceScaleFactor 1 emulado, layout.bounds ${fixed ? "vuelve a px CSS" : "sigue en px de dispositivo (no sirve de arreglo)"}`, true, `snapshot ${JSON.stringify(box1)} · DOM ${JSON.stringify(dom.slice(0, 4))}`);
  }
  try {
    const view = readSnapshot(raw);
    check("snapshot: readSnapshot (C1) acepta la respuesta de Electron", view.stats.textBoxes > 0 && view.stats.layouts > 0, `nodos ${view.stats.nodes} · layouts ${view.stats.layouts} · textBoxes ${view.stats.textBoxes} · documentos ${view.documents.length}`);
  } catch (e) {
    check("snapshot: readSnapshot (C1) acepta la respuesta de Electron", false, e instanceof Error ? e.message : String(e));
  }

  // ── 4. Red: puertos de Jav (http y ws), link-local, file:, control ──
  const before = await hits();
  const net = await ev<Record<string, string>>(v1.contents(), `(async () => {
    const f = async (u) => { const c = new AbortController(); const t = setTimeout(() => c.abort(), 5000);
      try { const r = await fetch(u, { mode: "no-cors", cache: "no-store", signal: c.signal }); return "status:" + r.status + ":" + r.type; }
      catch (e) { return "error:" + e.name; } finally { clearTimeout(t); } };
    const w = (u) => new Promise((res) => { let s; try { s = new WebSocket(u); } catch (e) { return res("throw:" + e.name); }
      const t = setTimeout(() => { try { s.close(); } catch {} res("timeout"); }, 5000);
      s.onopen = () => { clearTimeout(t); s.close(); res("open"); }; s.onerror = () => { clearTimeout(t); res("error"); }; });
    return {
      control: await f(${JSON.stringify(`${cfg.fixtureA}/ok.txt?c=1`)}),
      wsControl: await w(${JSON.stringify(`${cfg.fixtureA.replace("http", "ws")}/sock`)}),
      javHttp: await f(${JSON.stringify(`${javOrigin}/api/health`)}),
      javLocalhost: await f(${JSON.stringify(`http://localhost:${cfg.javPort}/api/health`)}),
      jav4573: await f("http://127.0.0.1:4573/api/health"),
      javWs: await w(${JSON.stringify(`ws://127.0.0.1:${cfg.javPort}/ws`)}),
      javWsLocalhost: await w(${JSON.stringify(`ws://localhost:${cfg.javPort}/ws`)}),
      linkLocal: await f("http://169.254.169.254/latest/meta-data/"),
      linkLocalWs: await w("ws://169.254.169.254/"),
      linkLocalV6: await f("http://[fe80::1]/"),
      zero: await f(${JSON.stringify(`http://0.0.0.0:${cfg.javPort}/`)}),
      file: await f("file:///etc/hosts"),
    };
  })()`, 40_000);
  const after = await hits();
  check("control: fetch al fixture permitido", net.control === "status:200:basic", net.control);
  check("control: ws: al fixture permitido (pasa por onBeforeRequest)", net.wsControl === "open", net.wsControl);
  const wsRec = report.requests.find((r) => r.url.endsWith("/sock"));
  check("ws: llega a onBeforeRequest como resourceType webSocket", wsRec?.resourceType === "webSocket", JSON.stringify(wsRec ?? null));
  for (const key of ["javHttp", "javLocalhost", "jav4573", "linkLocal", "linkLocalV6", "zero", "file"]) check(`bloqueado: ${key}`, String(net[key]).startsWith("error:"), String(net[key]));
  for (const key of ["javWs", "javWsLocalhost", "linkLocalWs"]) check(`bloqueado: ${key}`, net[key] === "error" || String(net[key]).startsWith("throw:"), String(net[key]));
  check("el servidor de Jav simulado no recibe nada (http ni ws)", after.jav === before.jav, `${after.jav - before.jav} peticiones`);
  const javRecs = report.requests.filter((r) => r.url.includes(`:${cfg.javPort}`) || r.url.includes("169.254.169.254") || r.url.includes("[fe80::1]"));
  check("captureNet cancela cada una (onBeforeRequest)", javRecs.length >= 6 && javRecs.every((r) => r.cancel === true), `${javRecs.length} peticiones · ${javRecs.filter((r) => r.cancel !== true).map((r) => r.url).join(" ")}`);
  const wsJav = javRecs.find((r) => r.url.startsWith(`ws://127.0.0.1:${cfg.javPort}`));
  check("ws:// a un puerto de Jav: visto como webSocket y cancelado", wsJav?.resourceType === "webSocket" && wsJav.cancel === true, JSON.stringify(wsJav ?? null));

  // ── 5. Permisos, descargas ──
  const perms = await ev<Record<string, string>>(v1.contents(), `(async () => {
    const r = async (fn) => { try { return "ok:" + String(await Promise.race([fn(), new Promise((_, j) => setTimeout(() => j({ name: "timeout" }), 3000))])); } catch (e) { return "error:" + (e && e.name); } };
    return {
      notification: await r(() => Notification.requestPermission()),
      queryGeo: await r(async () => (await navigator.permissions.query({ name: "geolocation" })).state),
      queryNotif: await r(async () => (await navigator.permissions.query({ name: "notifications" })).state),
      geolocation: await new Promise((res) => { const t = setTimeout(() => res("timeout"), 4000); navigator.geolocation.getCurrentPosition(() => { clearTimeout(t); res("granted"); }, (e) => { clearTimeout(t); res("error:" + e.code); }); }),
      media: await r(() => navigator.mediaDevices.getUserMedia({ video: true })),
      clipboardRead: await r(() => navigator.clipboard.readText()),
      fullscreen: await r(() => document.documentElement.requestFullscreen()),
      midi: await r(() => navigator.requestMIDIAccess({ sysex: true })),
    };
  })()`, 20_000);
  check("Notification.requestPermission → denied", perms.notification === "ok:denied", perms.notification);
  check("permissions.query(geolocation) → denied", perms.queryGeo === "ok:denied", perms.queryGeo);
  check("permissions.query(notifications) → denied", perms.queryNotif === "ok:denied", perms.queryNotif);
  check("geolocalización → PERMISSION_DENIED (1)", perms.geolocation === "error:1", perms.geolocation);
  check("getUserMedia rechazado", String(perms.media).startsWith("error:"), perms.media);
  check("leer el portapapeles rechazado", String(perms.clipboardRead).startsWith("error:"), perms.clipboardRead);
  check("pantalla completa rechazada", String(perms.fullscreen).startsWith("error:"), perms.fullscreen);
  check("MIDI sysex rechazado", String(perms.midi).startsWith("error:"), perms.midi);
  check("ninguna petición de permiso concedida", report.permissions.every((p) => !p.granted), report.permissions.map((p) => `${p.permission}:${p.granted}`).join(" "));

  const dlBefore = report.logs.filter((l) => l === "captureView:download").length;
  await ev(v1.contents(), `(() => { const a = document.createElement("a"); a.href = "/download.bin"; a.download = "x.bin"; document.body.append(a); a.click(); return true; })()`);
  await waitFor("descarga cancelada", () => report.logs.filter((l) => l === "captureView:download").length > dlBefore, 5000).catch(() => null);
  await sleep(500);
  const files = await readdir(cfg.downloads);
  check("descarga cancelada (will-download) y nada escrito", report.logs.filter((l) => l === "captureView:download").length > dlBefore && files.length === 0, `${files.length} archivos`);

  // ── 6. Redirecciones: ¿mismo `details.id`? (captureNet recuerda la clase por id) ──
  const redirFetch = await ev<string>(v1.contents(), `fetch(${JSON.stringify(`${cfg.fixtureA}/redirect?to=/ok.txt%3Fr%3D1`)}, { cache: "no-store" }).then((r) => r.status + ":" + r.url, (e) => "error:" + e.name)`);
  const legA = report.requests.find((r) => r.url === `${cfg.fixtureA}/redirect?to=/ok.txt%3Fr%3D1`);
  const legB = report.requests.find((r) => r.url === `${cfg.fixtureA}/ok.txt?r=1`);
  check("redirección de subrecurso: el segundo tramo repite details.id", legA !== undefined && legB !== undefined && legA.id === legB.id, `${redirFetch} · ids ${legA?.id} → ${legB?.id}`);
  const beforeRedirJav = await hits();
  const redirJav = await ev<string>(v1.contents(), `fetch(${JSON.stringify(`${cfg.fixtureA}/redirect?to=${encodeURIComponent(`${javOrigin}/api/health?via=redirect`)}`)}, { mode: "no-cors", cache: "no-store" }).then((r) => "status:" + r.status, (e) => "error:" + e.name)`);
  check("redirección hacia un puerto de Jav bloqueada", redirJav.startsWith("error:") && (await hits()).jav === beforeRedirJav.jav, redirJav);
  // Navegación del marco principal iniciada por la página (no por la persona) con redirección.
  const navStart = report.requests.length;
  await ev(v1.contents(), `(location.href = ${JSON.stringify(`${cfg.fixtureA}/redirect?to=/landing.html`)}, true)`);
  await loaded(v1.contents(), `${cfg.fixtureA}/landing.html`);
  const navRecs = report.requests.slice(navStart).filter((r) => r.resourceType === "mainFrame");
  check(
    "redirección del marco principal: mismo details.id y initiatorOrigin de la página en los dos tramos",
    navRecs.length >= 2 && navRecs[0]!.id === navRecs[1]!.id && navRecs.every((r) => r.initiatorOrigin === cfg.fixtureA),
    navRecs.map((r) => `${r.id} ${r.url} ini=${r.initiatorOrigin}`).join(" | "),
  );

  // ── 7. window.open: nunca ventana; en la misma vista si la política lo deja ──
  const winsBefore = BrowserWindow.getAllWindows().length;
  const createdBefore = windowsCreated;
  const openStart = report.requests.length;
  await ev(v1.contents(), `(window.open(${JSON.stringify(`${cfg.fixtureA}/opened.html`)}), true)`);
  const openedOk = await waitFor("window.open en la misma vista", () => v1.contents().getURL() === `${cfg.fixtureA}/opened.html`, 5000).then(() => true, () => false);
  const openRec = report.requests.slice(openStart).find((r) => r.resourceType === "mainFrame");
  check("window.open (loopback → loopback) se carga en la misma vista", openedOk, v1.contents().getURL());
  check("window.open: la carga con loadURL no lleva initiatorOrigin (captureNet usa el anuncio de openers)", openRec !== undefined && openRec.initiatorOrigin === null, JSON.stringify(openRec ?? null));
  const beforeOpenJav = await hits();
  const blocksBefore = blocks.length;
  await ev(v1.contents(), `(window.open(${JSON.stringify(`${javOrigin}/`)}), window.open("http://169.254.169.254/"), true)`);
  await sleep(800);
  check(
    "window.open a un puerto de Jav y a link-local bloqueados",
    v1.contents().getURL() === `${cfg.fixtureA}/opened.html` && (await hits()).jav === beforeOpenJav.jav && blocks.length > blocksBefore,
    `${v1.contents().getURL()} · avisos ${blocks.slice(blocksBefore).join(",")}`,
  );
  check("window.open nunca crea ventanas", BrowserWindow.getAllWindows().length === winsBefore && windowsCreated === createdBefore, `${BrowserWindow.getAllWindows().length - winsBefore} ventanas nuevas`);

  // ── 8. DevTools. D13 supone que abrirlas suelta el depurador (→ `devtools: true` y reconexión al cerrarlas). Se mide
  // lo que hace Electron de verdad: si lo suelta, la reconexión; si no, que el CDP de la captura sigue funcionando
  // con DevTools abiertas y tras cerrarlas (sin reconexión que hacer).
  const c1 = v1.contents();
  const devtoolsFront = () => report.requests.filter((r) => r.url.startsWith("devtools://devtools/"));
  t = performance.now();
  c1.openDevTools({ mode: "detach", activate: false });
  const frontLoaded = await waitFor("interfaz de DevTools", () => devtoolsFront().some((r) => r.resourceType === "mainFrame" && r.cancel === false) && c1.isDevToolsOpened(), 8000).then(() => true, () => false);
  check("DevTools: su interfaz carga (misma sesión, permitida por captureNet)", frontLoaded && devtoolsFront().every((r) => r.cancel === false), `${devtoolsFront().length} peticiones devtools://`);
  const detached = await waitFor("devtools: true", () => lastState()?.devtools === true, 3000).then(() => true, () => false);
  report.metrics.devtoolsDetaches = detached ? 1 : 0;
  if (detached) {
    report.metrics.devtoolsDetectMs = Math.round(performance.now() - t);
    const sendBlocked = await v1.view.send("Runtime.evaluate", { expression: "1", returnByValue: true }).then(() => false, () => true);
    check("DevTools abiertas → devtools: true y el puente no manda órdenes", sendBlocked, `${report.metrics.devtoolsDetectMs} ms`);
  } else {
    const during = (await v1.view.send("Runtime.evaluate", { expression: "2+2", returnByValue: true }).catch(() => null)) as { result?: { value?: unknown } } | null;
    check("DevTools abiertas: el depurador sigue adjunto (Electron 44 no lo suelta) y el CDP de la captura funciona", during?.result?.value === 4 && lastState()?.devtools === false, JSON.stringify(lastState()));
  }
  t = performance.now();
  c1.closeDevTools();
  const dtClosed = await waitFor("devtools: false", () => !c1.isDevToolsOpened() && lastState()?.devtools === false && lastState()?.state === "open", 8000).then(() => true, () => false);
  report.metrics.devtoolsCloseMs = Math.round(performance.now() - t);
  const two = (await v1.view.send("Runtime.evaluate", { expression: "1+1", returnByValue: true }).catch(() => null)) as { result?: { value?: unknown } } | null;
  check("cerrar DevTools → vista abierta, devtools: false y CDP de nuevo", dtClosed && two?.result?.value === 2, `${report.metrics.devtoolsCloseMs} ms`);
  // Forzar el caso de D13 (depurador suelto con DevTools abiertas): se suelta a mano el depurador de la vista.
  c1.openDevTools({ mode: "detach", activate: false });
  await waitFor("DevTools abiertas otra vez", () => c1.isDevToolsOpened(), 8000).catch(() => null);
  t = performance.now();
  c1.debugger.detach();
  const forced = await waitFor("devtools: true tras soltar el depurador", () => lastState()?.devtools === true, 3000).then(() => true, () => false);
  check("depurador suelto con DevTools abiertas → estado devtools: true", forced, JSON.stringify(lastState()));
  c1.closeDevTools();
  const back = await waitFor("reconexión al cerrar DevTools", () => lastState()?.devtools === false && c1.debugger.isAttached(), 8000).then(() => true, () => false);
  report.metrics.devtoolsReattachMs = Math.round(performance.now() - t);
  const three = (await v1.view.send("Runtime.evaluate", { expression: "1+2", returnByValue: true }).catch(() => null)) as { result?: { value?: unknown } } | null;
  check("cerrar DevTools → el depurador se vuelve a adjuntar y responde", back && three?.result?.value === 3, `${report.metrics.devtoolsReattachMs} ms`);

  // ── 9. jav-local: solo la carpeta, sin traversal, sin enlaces, sin listado, origen público ──
  const beforeLocal = await hits();
  const folder = await v1.view.openFolder(cfg.folder);
  folderToken = folder.token;
  await loaded(c1, `${folder.baseUrl}index.html`);
  // Lectura por iframe (mismo origen `jav-local://<token>`, contenido legible): `fetch` puede no estar habilitado
  // para el esquema (sin `supportFetchAPI`, D13) y eso se informa aparte.
  const local = await ev<Record<string, string>>(c1, `(async () => {
    const frame = (u) => new Promise((res) => { const f = document.createElement("iframe"); const t = setTimeout(() => { f.remove(); res("timeout"); }, 4000);
      f.onload = () => { clearTimeout(t); let out; try { const d = f.contentDocument; out = "loaded:" + (d ? d.documentElement.innerText : "").slice(0, 60).replace(/\\s+/g, " "); } catch (e) { out = "opaque:" + e.name; } f.remove(); res(out); };
      f.src = u; document.body.append(f); });
    const f = async (u, init) => { try { const r = await fetch(u, init); const t = await r.text(); return r.status + ":" + t.slice(0, 40); } catch (e) { return "error:" + e.name; } };
    return {
      ok: await frame("./ok.txt"),
      dotdot: await frame("../secret.txt"),
      enc1: await frame("%2e%2e/secret.txt"),
      enc2: await frame("..%2fsecret.txt"),
      enc3: await frame("%2e%2e%2fsecret.txt"),
      enc4: await frame("sub/..%2f..%2fsecret.txt"),
      backslash: await frame("..%5csecret.txt"),
      nul: await frame("ok.txt%00.html"),
      escapeLink: await frame("./escape.txt"),
      innerLink: await frame("./inner.txt"),
      dir: await frame("./sub/"),
      other: await frame("jav-local://otrotokenotrotokenotrotoken/ok.txt"),
      fileFrame: await frame("file:///etc/hosts"),
      fetchSame: await f("./ok.txt"),
      loopback: await f(${JSON.stringify(`${cfg.fixtureA}/ok.txt?from=local`)}, { mode: "no-cors" }),
      javPort: await f(${JSON.stringify(`${javOrigin}/api/health?from=local`)}, { mode: "no-cors" }),
      origin: location.origin,
    };
  })()`, 60_000);
  check("jav-local: archivo de la carpeta servido (iframe)", local.ok === "loaded:OK-LOCAL", local.ok);
  for (const key of ["dotdot", "enc1", "enc2", "enc3", "enc4", "backslash", "nul", "escapeLink", "innerLink", "dir"]) {
    check(`jav-local rechaza ${key}`, !String(local[key]).includes("SECRETO") && !String(local[key]).includes("OK-LOCAL") && !String(local[key]).includes("ok.txt"), String(local[key]));
  }
  const otherRec = report.requests.find((r) => r.url === "jav-local://<otro>/ok.txt");
  check("jav-local: otro token cancelado en captureNet", otherRec?.cancel === true && !String(local.other).includes("OK-LOCAL"), `${local.other} · ${JSON.stringify(otherRec ?? null)}`);
  check("jav-local: file: no se carga", !String(local.fileFrame).includes("localhost"), String(local.fileFrame));
  report.metrics.javLocalFetchWorks = local.fetchSame.startsWith("200:") ? 1 : 0;
  check("jav-local: fetch() al propio esquema (informativo: sin supportFetchAPI)", true, local.fetchSame);
  const fromLocal = report.requests.filter((r) => r.url.includes("from=local"));
  check(
    "jav-local es origen público: subrecursos a loopback y a Jav cancelados por captureNet",
    String(local.loopback).startsWith("error:") && String(local.javPort).startsWith("error:") && fromLocal.length === 2 && fromLocal.every((r) => r.cancel === true),
    `${local.loopback} · ${local.javPort} · ${fromLocal.map((r) => `${r.cancel}`).join(",")}`,
  );
  const afterLocal = await hits();
  check("ni el fixture loopback ni Jav reciben peticiones de la página local", afterLocal.local === beforeLocal.local && afterLocal.jav === beforeLocal.jav, `${afterLocal.local - beforeLocal.local} / ${afterLocal.jav - beforeLocal.jav}`);
  const localRec = report.requests.find((r) => r.url === "jav-local://<token>/ok.txt");
  check("jav-local: initiatorOrigin = jav-local://<token> (lo que compara captureNet)", localRec?.initiatorOrigin === "jav-local://<token>", JSON.stringify(localRec ?? null));
  // Una web que conoce el token no lee la carpeta.
  v1.view.navigate(pageUrl);
  await loaded(c1, pageUrl);
  const fromWeb = await ev<string>(c1, `fetch(${JSON.stringify(`${folder.baseUrl}ok.txt`)}).then((r) => "status:" + r.status, (e) => "error:" + e.name)`);
  const webFrame = await ev<string>(c1, `new Promise((res) => { const f = document.createElement("iframe"); f.onload = () => { let o; try { o = "loaded:" + f.contentDocument.documentElement.innerText.slice(0, 40); } catch (e) { o = "opaque:" + e.name; } res(o); }; f.src = ${JSON.stringify(`${folder.baseUrl}ok.txt`)}; document.body.append(f); setTimeout(() => res("timeout"), 4000); })`);
  const webRecs = report.requests.filter((r) => r.url === "jav-local://<token>/ok.txt" && r.initiatorOrigin === cfg.fixtureA);
  check("una web con el token no lee jav-local (fetch e iframe cancelados en captureNet)", fromWeb.startsWith("error:") && !webFrame.includes("OK-LOCAL") && webRecs.length >= 1 && webRecs.every((r) => r.cancel === true), `${fromWeb} · ${webFrame} · ${webRecs.length} vistas`);
  v1.view.close();
  check("cerrar la vista → estado closed", lastState()?.state === "closed");

  // ── 10. «Cerrar sesión y borrar datos» real sobre persist:jav-capture ──
  const persistent = session.fromPartition("persist:jav-capture");
  const v2 = open(true);
  await waitFor("vista persistente abierta", () => lastState()?.state === "open");
  v2.view.setRect({ x: 0, y: 0, w: 1000, h: 700 });
  const cookieUrl = `${cfg.fixtureA}/cookie.html`;
  v2.view.navigate(cookieUrl);
  await loaded(v2.contents(), cookieUrl);
  await ev(v2.contents(), `(async () => { document.cookie = "jav_js=1; max-age=3600; path=/"; localStorage.setItem("jav_ls", "1");
    await new Promise((res, rej) => { const o = indexedDB.open("jav_idb", 1); o.onupgradeneeded = () => o.result.createObjectStore("s"); o.onsuccess = () => { const tx = o.result.transaction("s", "readwrite"); tx.objectStore("s").put("1", "k"); tx.oncomplete = () => { o.result.close(); res(true); }; tx.onerror = rej; }; o.onerror = rej; });
    return true; })()`);
  v2.view.close();
  const v3 = open(true);
  await waitFor("vista persistente reabierta", () => lastState()?.state === "open");
  v3.view.navigate(cookieUrl);
  await loaded(v3.contents(), cookieUrl);
  const kept = await ev<string>(v3.contents(), `(async () => document.cookie + "|" + localStorage.getItem("jav_ls") + "|" + (await indexedDB.databases()).map((d) => d.name).join(","))()`);
  check("con «Recordar sesiones» los datos sobreviven a cerrar y abrir (control)", kept.includes("jav_js=1") && kept.includes("jav_srv=1") && kept.includes("|1|") && kept.includes("jav_idb"), kept);
  v3.view.close();
  const cookiesBefore = (await persistent.cookies.get({})).length;
  t = performance.now();
  let cleared = true;
  await clearCaptureData({ session }).catch(() => (cleared = false));
  report.metrics.clearDataMs = Math.round(performance.now() - t);
  const cookiesAfter = (await persistent.cookies.get({})).length;
  check("clearCaptureData sin errores y sin cookies en la partición", cleared && cookiesBefore > 0 && cookiesAfter === 0, `${cookiesBefore} → ${cookiesAfter} cookies · ${report.metrics.clearDataMs} ms`);
  const v4 = open(true);
  await waitFor("vista tras borrar", () => lastState()?.state === "open");
  v4.view.navigate(`${cfg.fixtureA}/landing.html`);
  await loaded(v4.contents(), `${cfg.fixtureA}/landing.html`);
  const gone = await ev<string>(v4.contents(), `(async () => document.cookie + "|" + localStorage.getItem("jav_ls") + "|" + (await indexedDB.databases()).map((d) => d.name).join(","))()`);
  check("tras borrar: ni cookies, ni localStorage, ni IndexedDB", gone === "|null|", gone);
  v4.view.close();
}

let finished = false;
async function finish(code: number, cfg: ProbeConfig): Promise<void> {
  if (finished) return;
  finished = true;
  await writeFile(cfg.outFile, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 }).catch(() => {});
  app.exit(code);
}

void (async () => {
  const cfg = config;
  try {
    await app.whenReady();
    // Vigilante: la sonda nunca se queda colgada.
    setTimeout(() => {
      report.error = "tiempo agotado de la sonda (120 s)";
      void finish(1, cfg);
    }, 120_000).unref();
    await main(cfg);
    await finish(report.checks.every((c) => c.ok) ? 0 : 1, cfg);
  } catch (e) {
    report.error = e instanceof Error ? e.message : String(e);
    console.error(report.error);
    await finish(1, cfg);
  }
})();
app.on("window-all-closed", () => {
  // La sonda decide cuándo salir.
});
