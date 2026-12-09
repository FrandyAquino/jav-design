// «Chrome» falso para las pruebas del importador (spec 025 · T3): un script de Node que habla CDP por los
// descriptores 3 y 4 con marcos `\0`, como `--remote-debugging-pipe`. El entorno del hijo es mínimo (no se le
// pueden pasar opciones por variables), así que el escenario va escrito dentro del propio script.
import { appendFileSync, chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface FakeSubresource {
  url: string;
  type: string;
  frame?: string;
  method?: string;
}

export interface FakeScenario {
  /** Archivo donde el falso apunta argv, env, pid y cada comando recibido (una línea JSON cada uno). */
  log: string;
  exitAtStart?: boolean;
  /** Escribe 17 MB sin terminador nada más arrancar. */
  huge?: boolean;
  /** No responde nunca a `Page.navigate`. */
  hangNavigate?: boolean;
  /** Abre un nieto en el mismo grupo de procesos (para comprobar que se mata el grupo). */
  grandchild?: boolean;
  popup?: boolean;
  dialog?: boolean;
  subresources?: FakeSubresource[];
  probe?: string;
  tree?: string;
  /** Árbol de `n` caracteres (para pasarse de 4 MB sin escribirlo en el script). */
  treeSize?: number;
  // ── Extractor v2 (spec 066 · F1-T9). Sin estos campos, el falso responde como siempre (`{}`). ──
  /** Respuesta del sondeo de elementos (`countElements`): cuenta total. */
  elements?: number;
  /** Cuenta comparable con v1 del sondeo; sin ella, la misma que `elements`. */
  comparable?: number;
  /** El ayudante (`Runtime.callFunctionOn` del snapshot) no responde hasta `Runtime.terminateExecution`. */
  hangHelper?: boolean;
  /** Archivo JSON grabado (`tests/fixtures/web-capture/snapshots/*.json`): su `snapshot` responde a `captureSnapshot`. */
  snapshotFile?: string;
  /** `result` crudo (texto JSON tal cual) de `captureSnapshot`; gana a `snapshotFile`. */
  snapshotRaw?: string;
  /** `captureSnapshot` responde con un error de CDP. */
  snapshotError?: boolean;
  /** `captureSnapshot` no responde nunca. */
  hangSnapshot?: boolean;
  /** Respuesta (cadena) del ayudante; por defecto un ayudante vacío y válido. */
  helper?: string;
  /** Ayudante de `n` caracteres (para pasarse de 4 MB). */
  helperSize?: number;
  /** `backendNodeId` del elemento del selector (`DOM.describeNode`); sin él, el selector no tiene nodo. */
  selectorBackendId?: number;
  /** Escenario «con ventana» (spec 066 · F2-T7): pestañas, auto-attach del navegador y órdenes de la prueba. */
  headed?: FakeHeaded;
}

/** Pestaña del escenario con ventana. */
export interface FakeTab {
  targetId: string;
  sessionId: string;
  url: string;
}

/**
 * Órdenes que la prueba añade (una línea JSON cada una) al archivo `control`; el falso las lee cada 15 ms:
 * - `newTab`: `Target.targetCreated` + `Target.attachedToTarget` (pausada) de una pestaña nueva.
 * - `worker`: `Target.attachedToTarget` de un worker dentro de la sesión `parent`.
 * - `navigate`: `Target.targetInfoChanged` con la URL nueva.
 * - `focus`: `Runtime.bindingCalled` del aviso de foco en esa sesión.
 * - `destroy`: `Target.detachedFromTarget` + `Target.targetDestroyed`.
 * - `exit`: el proceso sale con ese código.
 */
export type FakeControl =
  | { do: "newTab"; targetId: string; sessionId: string; url?: string }
  | { do: "worker"; parent: string; targetId: string; sessionId: string; url?: string }
  | { do: "navigate"; targetId: string; url: string }
  | { do: "focus"; sessionId: string; name?: string }
  | { do: "destroy"; targetId: string; sessionId: string }
  | { do: "exit"; code: number };

export interface FakeHeaded {
  /** Archivo de órdenes (ver `FakeControl`); `sendControl` lo escribe. */
  control: string;
  /** Pestañas abiertas al arrancar (por defecto una: `T1`/`S1` en `about:blank`). */
  tabs?: FakeTab[];
  /** Al recibir este método, el proceso sale con `exitCode` (salida a mitad de captura). */
  exitOnMethod?: string;
  exitCode?: number;
  /** Recursos que la pestaña «ya cargó»: se anuncian con `Network.responseReceived` al hacer `Network.enable`. */
  resources?: Array<{ url: string; mimeType: string; base64: string }>;
}

export interface FakeLogEntry {
  start?: { argv: string[]; env: Record<string, string>; pid: number };
  grandchild?: number;
  /** Orden de `control` ejecutada (escenario con ventana). */
  control?: string;
  method?: string;
  params?: Record<string, unknown>;
  sessionId?: string;
}

const SOURCE = String.raw`
import fs from "node:fs";
import { spawn } from "node:child_process";
import net from "node:net";
const cfg = __CFG__;
const log = (o) => fs.appendFileSync(cfg.log, JSON.stringify(o) + "\n");
log({ start: { argv: process.argv.slice(2), env: process.env, pid: process.pid } });
if (cfg.exitAtStart) process.exit(3);
if (cfg.grandchild) {
  const g = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  log({ grandchild: g.pid });
}
// Con ventana, los pipes van por net.Socket (no bloquean el pool de hilos): así el proceso puede salir con su código.
const out = cfg.headed ? new net.Socket({ fd: 4, readable: false, writable: true }) : fs.createWriteStream(null, { fd: 4 });
const inp = cfg.headed ? new net.Socket({ fd: 3, readable: true, writable: false }) : fs.createReadStream(null, { fd: 3 });
if (cfg.huge) out.write(Buffer.alloc(17 * 1024 * 1024, 0x61));
const send = (o) => out.write(JSON.stringify(o) + "\0");
const H = cfg.headed || null;
const tabs = H ? (H.tabs || [{ targetId: "T1", sessionId: "S1", url: "about:blank" }]).map((t) => ({ ...t })) : [];
const tabBySession = (sid) => tabs.find((t) => t.sessionId === sid);
const pageInfo = (t) => ({ targetId: t.targetId, type: "page", url: t.url, title: "", attached: true, browserContextId: "B1" });
// Un JPEG mínimo con SOF0 de 1280×800 (fantasma de 1440×900 a escala 1280/1440): el fantasma lee sus dimensiones.
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x20, 0x05, 0x00, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9]).toString("base64");
if (H) {
  let offset = 0;
  setInterval(() => {
    let text = "";
    try { text = fs.readFileSync(H.control, "utf8"); } catch { return; }
    if (text.length <= offset) return;
    const lines = text.slice(offset).split("\n");
    const rest = lines.pop();
    offset = text.length - rest.length;
    for (const line of lines) if (line.trim()) control(JSON.parse(line));
  }, 15);
}
function control(c) {
  log({ control: c.do });
  if (c.do === "newTab") {
    const t = { targetId: c.targetId, sessionId: c.sessionId, url: c.url || "about:blank" };
    tabs.push(t);
    send({ method: "Target.targetCreated", params: { targetInfo: pageInfo(t) } });
    send({ method: "Target.attachedToTarget", params: { sessionId: t.sessionId, targetInfo: pageInfo(t), waitingForDebugger: true } });
  } else if (c.do === "worker") {
    send({ method: "Target.attachedToTarget", sessionId: c.parent, params: { sessionId: c.sessionId, targetInfo: { targetId: c.targetId, type: "worker", url: c.url || "https://example.com/w.js", attached: true }, waitingForDebugger: true } });
  } else if (c.do === "navigate") {
    const t = tabs.find((x) => x.targetId === c.targetId);
    if (t) { t.url = c.url; if (/^https?:/.test(t.url)) send({ method:"Page.frameNavigated", sessionId:t.sessionId, params:{frame:{id:t.targetId,url:t.url}} }); send({ method: "Target.targetInfoChanged", params: { targetInfo: pageInfo(t) } }); }
  } else if (c.do === "focus") {
    send({ method: "Runtime.bindingCalled", sessionId: c.sessionId, params: { name: c.name || "__javCaptureFocus", payload: "", executionContextId: 9 } });
  } else if (c.do === "destroy") {
    const i = tabs.findIndex((x) => x.targetId === c.targetId);
    if (i >= 0) tabs.splice(i, 1);
    send({ method: "Target.detachedFromTarget", params: { sessionId: c.sessionId, targetId: c.targetId } });
    send({ method: "Target.targetDestroyed", params: { targetId: c.targetId } });
  } else if (c.do === "exit") {
    process.exit(c.code);
  }
}
function headed(m) {
  const p = m.params || {};
  if (H.exitOnMethod && m.method === H.exitOnMethod) process.exit(typeof H.exitCode === "number" ? H.exitCode : 1);
  const t = m.sessionId ? tabBySession(m.sessionId) : null;
  switch (m.method) {
    case "Target.setDiscoverTargets":
      for (const x of tabs) send({ method: "Target.targetCreated", params: { targetInfo: pageInfo(x) } });
      reply(m, {});
      return true;
    case "Target.setAutoAttach":
      // Chrome anuncia los destinos que ya existían antes de responder.
      if (!m.sessionId) for (const x of tabs) send({ method: "Target.attachedToTarget", params: { sessionId: x.sessionId, targetInfo: pageInfo(x), waitingForDebugger: true } });
      reply(m, {});
      return true;
    case "Target.createTarget": {
      const x = { targetId: "T" + (tabs.length + 100), sessionId: "S" + (tabs.length + 100), url: p.url || "about:blank" };
      tabs.push(x);
      reply(m, { targetId: x.targetId });
      send({ method: "Target.attachedToTarget", params: { sessionId: x.sessionId, targetInfo: pageInfo(x), waitingForDebugger: true } });
      return true;
    }
    case "Page.getFrameTree":
      reply(m, { frameTree: { frame: { id: t ? t.targetId : "F1", url: t ? t.url : "about:blank" } } });
      return true;
    case "Page.navigate":
      if (t) { t.url = p.url; send({ method: "Target.targetInfoChanged", params: { targetInfo: pageInfo(t) } }); }
      reply(m, { frameId: t ? t.targetId : "F1", loaderId: "L1" });
      return true;
    case "Page.addScriptToEvaluateOnNewDocument":
      reply(m, { identifier: "1" });
      return true;
    case "Page.getLayoutMetrics":
      reply(m, { cssVisualViewport: { pageX: 0, pageY: 0, clientWidth: 1440, clientHeight: 900 }, visualViewport: { clientWidth: 1440, clientHeight: 900 } });
      return true;
    case "Page.captureScreenshot":
      reply(m, { data: JPEG });
      return true;
    case "Network.enable":
      reply(m, {});
      (H.resources || []).forEach((r, i) => {
        const requestId = "net-" + i;
        send({ method: "Network.responseReceived", sessionId: m.sessionId, params: { requestId, frameId: t ? t.targetId : "F1", response: { url: r.url, mimeType: r.mimeType, headers: {}, encodedDataLength: Buffer.from(r.base64, "base64").length } } });
        send({ method: "Network.loadingFinished", sessionId: m.sessionId, params: { requestId, encodedDataLength: Buffer.from(r.base64, "base64").length } });
      });
      return true;
    case "Page.getResourceContent": {
      const r = (H.resources || []).find((x) => x.url === p.url);
      if (!r) { send({ id: m.id, error: { code: -32000, message: "sin recurso" }, ...(m.sessionId ? { sessionId: m.sessionId } : {}) }); return true; }
      reply(m, { content: r.base64, base64Encoded: true });
      return true;
    }
  }
  return false;
}
const reply = (m, result) => send({ id: m.id, result, ...(m.sessionId ? { sessionId: m.sessionId } : {}) });
const waiting = new Map();
let hung = null;
const queued = [];
let n = 0;
function paused(url, resourceType, frameId, method) {
  const requestId = "r" + ++n;
  send({ method: "Fetch.requestPaused", sessionId: "S1", params: { requestId, request: { url, method: method || "GET", headers: {} }, resourceType, frameId: frameId || "F1" } });
  return new Promise((r) => waiting.set(requestId, r));
}
let buf = Buffer.alloc(0);
inp.on("data", (c) => {
  buf = Buffer.concat([buf, c]);
  let i;
  while ((i = buf.indexOf(0)) !== -1) {
    const m = JSON.parse(buf.subarray(0, i).toString("utf8"));
    buf = buf.subarray(i + 1);
    handle(m);
  }
});
inp.on("end", () => process.exit(0));
async function handle(m, replay) {
  const p = m.params || {};
  const brief = m.method === "Fetch.fulfillRequest" ? { requestId: p.requestId, responseCode: p.responseCode, responseHeaders: p.responseHeaders, bodyLength: (p.body || "").length } : m.method === "Runtime.evaluate" ? { expression: String(p.expression).slice(0, 60), count: String(p.expression).includes("countElements"), extract: String(p.expression).includes("extractPage") } : m.method === "Runtime.callFunctionOn" ? { kind: String(p.functionDeclaration).includes("findSelector") ? "selector" : String(p.functionDeclaration).includes("findTopLayer") ? "top" : "helper", args: (p.arguments || []).length } : m.method === "DOMSnapshot.captureSnapshot" ? { styles: (p.computedStyles || []).length } : p;
  if (!replay) log({ method: m.method, params: brief, sessionId: m.sessionId });
  if (H && headed(m)) return;
  switch (m.method) {
    case "Browser.getVersion": return reply(m, { product: "HeadlessChrome/131.0.6778.0" });
    case "Target.getTargets": return reply(m, { targetInfos: [{ targetId: "T1", type: "page", url: "about:blank" }] });
    case "Target.attachToTarget": return reply(m, { sessionId: "S1" });
    case "Page.getFrameTree": return reply(m, { frameTree: { frame: { id: "F1" } } });
    case "Fetch.fulfillRequest":
    case "Fetch.failRequest": {
      reply(m, {});
      const w = waiting.get(p.requestId);
      waiting.delete(p.requestId);
      if (w) w({ method: m.method, params: p });
      return;
    }
    case "Page.navigate": {
      if (cfg.hangNavigate) return;
      if (cfg.popup) send({ method: "Target.targetCreated", params: { targetInfo: { targetId: "T2", type: "page", openerId: "T1" } } });
      if (cfg.dialog) send({ method: "Page.javascriptDialogOpening", sessionId: "S1", params: { message: "hola", type: "alert" } });
      let url = p.url;
      for (let hop = 0; hop < 10; hop++) {
        const r = await paused(url, "Document");
        if (r.method === "Fetch.failRequest") return reply(m, { errorText: "net::ERR_BLOCKED_BY_CLIENT" });
        const code = r.params.responseCode;
        const loc = (r.params.responseHeaders || []).find((h) => h.name === "location");
        if (code >= 300 && code < 400 && loc) { url = loc.value; continue; }
        break;
      }
      reply(m, { frameId: "F1", loaderId: "L1" });
      const assets = Promise.all((cfg.subresources || []).map((s) => paused(s.url, s.type, s.frame, s.method)));
      send({ method: "Page.domContentEventFired", sessionId: "S1", params: { timestamp: 1 } });
      await assets;
      send({ method: "Page.loadEventFired", sessionId: "S1", params: { timestamp: 1 } });
      return;
    }
    case "Page.createIsolatedWorld": return reply(m, { executionContextId: 7 });
    case "Runtime.evaluate": {
      // Una evaluación mientras el ayudante sigue colgado queda en cola detrás de él, como en una pestaña real.
      if (hung) return void queued.push(m);
      const e = String(p.expression);
      if (e.includes("javReadinessSample")) return reply(m, { result: { type: "object", value: { usable: true, signature: "10-20", pending: 0, failed: 0 } } });
      if (e.includes("probeSelector")) return reply(m, { result: { type: "string", value: cfg.probe || "ok" } });
      if (e.includes("extractPage")) return reply(m, { result: { type: "string", value: cfg.treeSize ? "x".repeat(cfg.treeSize) : cfg.tree } });
      if (e.includes("countElements")) {
        const total = typeof cfg.elements === "number" ? cfg.elements : 0;
        return reply(m, { result: { type: "object", value: [total, typeof cfg.comparable === "number" ? cfg.comparable : total] } });
      }
      return reply(m, { result: { type: "number", value: 0 } });
    }
    case "DOMSnapshot.captureSnapshot": {
      if (cfg.hangSnapshot) return;
      if (cfg.snapshotError) return send({ id: m.id, error: { code: -32000, message: "fallo" }, ...(m.sessionId ? { sessionId: m.sessionId } : {}) });
      // Marco con la forma exacta de Chrome (id primero, sessionId al final) para el transporte crudo.
      if (cfg.snapshotRaw !== undefined) return out.write('{"id":' + m.id + ',"result":' + cfg.snapshotRaw + (m.sessionId ? ',"sessionId":' + JSON.stringify(m.sessionId) : "") + "}\0");
      if (cfg.snapshotFile) return reply(m, JSON.parse(fs.readFileSync(cfg.snapshotFile, "utf8")).snapshot);
      return reply(m, {});
    }
    case "Runtime.callFunctionOn": {
      if (!cfg.snapshotFile && cfg.snapshotRaw === undefined && cfg.selectorBackendId === undefined) return reply(m, {});
      // Capa superior real (findTopLayer): un array vacío por referencia.
      if (String(p.functionDeclaration).includes("findTopLayer")) return reply(m, { result: { type: "object", subtype: "array", objectId: "top-1" } });
      if (String(p.functionDeclaration).includes("findSelector")) {
        if (cfg.selectorBackendId === undefined) return reply(m, { result: { type: "object", subtype: "null", value: null } });
        return reply(m, { result: { type: "object", subtype: "node", objectId: "sel-1" } });
      }
      if (cfg.hangHelper) {
        hung = m;
        return;
      }
      const value = cfg.helperSize ? "x".repeat(cfg.helperSize) : cfg.helper !== undefined ? cfg.helper : JSON.stringify({ v: 1, svg: [], backdrop: [], faces: [], missing: 0 });
      return reply(m, { result: { type: "string", value } });
    }
    case "Runtime.terminateExecution": {
      // Corta el ayudante colgado (responde con la excepción de la terminación) y libera la cola.
      if (hung) {
        send({ id: hung.id, result: { result: { type: "undefined" }, exceptionDetails: { text: "Uncaught", exception: { description: "terminated" } } }, ...(hung.sessionId ? { sessionId: hung.sessionId } : {}) });
        hung = null;
        reply(m, {});
        for (const q of queued.splice(0)) handle(q, true);
        return;
      }
      return reply(m, {});
    }
    case "Runtime.getProperties": return reply(m, { result: [{ name: "length", value: { type: "number", value: 0 } }] });
    case "DOM.describeNode": return reply(m, cfg.selectorBackendId === undefined ? {} : { node: { backendNodeId: cfg.selectorBackendId } });
    case "DOM.resolveNode": return reply(m, { object: { type: "object", subtype: "node", objectId: "o-" + p.backendNodeId } });
    default: return reply(m, {});
  }
}
`;

/** Escribe el ejecutable (con `#!` al Node de las pruebas) y devuelve su ruta. */
export function writeFakeChrome(dir: string, scenario: FakeScenario, name = "fake-chrome.mjs"): string {
  const path = join(dir, name);
  writeFileSync(path, `#!${process.execPath}\n${SOURCE.replace("__CFG__", JSON.stringify(scenario))}`);
  chmodSync(path, 0o755);
  return path;
}

/** Añade una orden al archivo de control del escenario con ventana. */
export function sendControl(headed: FakeHeaded, command: FakeControl): void {
  appendFileSync(headed.control, `${JSON.stringify(command)}\n`);
}

export function readFakeLog(path: string): FakeLogEntry[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    // El otro proceso puede estar escribiendo la última entrada; el salto de línea confirma que terminó.
    .slice(0, -1)
    .filter(Boolean)
    .map((l) => JSON.parse(l) as FakeLogEntry);
}

export function alive(pid: number | undefined): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
