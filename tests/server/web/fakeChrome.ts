// «Chrome» falso para las pruebas del importador (spec 025 · T3): un script de Node que habla CDP por los
// descriptores 3 y 4 con marcos `\0`, como `--remote-debugging-pipe`. El entorno del hijo es mínimo (no se le
// pueden pasar opciones por variables), así que el escenario va escrito dentro del propio script.
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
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
}

export interface FakeLogEntry {
  start?: { argv: string[]; env: Record<string, string>; pid: number };
  grandchild?: number;
  method?: string;
  params?: Record<string, unknown>;
  sessionId?: string;
}

const SOURCE = String.raw`
import fs from "node:fs";
import { spawn } from "node:child_process";
const cfg = __CFG__;
const log = (o) => fs.appendFileSync(cfg.log, JSON.stringify(o) + "\n");
log({ start: { argv: process.argv.slice(2), env: process.env, pid: process.pid } });
if (cfg.exitAtStart) process.exit(3);
if (cfg.grandchild) {
  const g = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  log({ grandchild: g.pid });
}
const out = fs.createWriteStream(null, { fd: 4 });
const inp = fs.createReadStream(null, { fd: 3 });
if (cfg.huge) out.write(Buffer.alloc(17 * 1024 * 1024, 0x61));
const send = (o) => out.write(JSON.stringify(o) + "\0");
const reply = (m, result) => send({ id: m.id, result, ...(m.sessionId ? { sessionId: m.sessionId } : {}) });
const waiting = new Map();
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
async function handle(m) {
  const p = m.params || {};
  const brief = m.method === "Fetch.fulfillRequest" ? { requestId: p.requestId, responseCode: p.responseCode, responseHeaders: p.responseHeaders, bodyLength: (p.body || "").length } : m.method === "Runtime.evaluate" ? { expression: String(p.expression).slice(0, 60) } : p;
  log({ method: m.method, params: brief, sessionId: m.sessionId });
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
      await Promise.all((cfg.subresources || []).map((s) => paused(s.url, s.type, s.frame, s.method)));
      send({ method: "Page.loadEventFired", sessionId: "S1", params: { timestamp: 1 } });
      return;
    }
    case "Page.createIsolatedWorld": return reply(m, { executionContextId: 7 });
    case "Runtime.evaluate": {
      const e = String(p.expression);
      if (e.includes("probeSelector")) return reply(m, { result: { type: "string", value: cfg.probe || "ok" } });
      if (e.includes("extractPage")) return reply(m, { result: { type: "string", value: cfg.treeSize ? "x".repeat(cfg.treeSize) : cfg.tree } });
      return reply(m, { result: { type: "number", value: 0 } });
    }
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

export function readFakeLog(path: string): FakeLogEntry[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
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
