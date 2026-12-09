// Puente escritorio ↔ servidor (spec 066 · F4-T4, C9) con clientes `ws` de prueba en 127.0.0.1: token por conexión
// (sin token, malo, ya usado), sin `Origin`, Host de Jav, una conexión a la vez, ping sin respuesta, lista blanca de
// métodos y eventos, regla del mundo aislado, respuesta cruda partida en marcos, y `/ws` igual tras pasar a
// `noServer` (Host, Origin, `maxPayload`, rutas desconocidas). Sin Electron, Chrome ni red.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { connect } from "node:net";
import { after, test } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { agentProcessEnv } from "../../../src/server/agents/runner.ts";
import { captureTokenMessage } from "../../../src/server/desktopIpc.ts";
import { createAccessPolicy } from "../../../src/server/http/access.ts";
import { CdpError } from "../../../src/server/web/cdp.ts";
import {
  createDesktopBridge,
  createWorldGuard,
  DESKTOP_BRIDGE_LIMITS,
  DESKTOP_CAPTURE_PATH,
  DESKTOP_CAPTURE_TOKEN_HEADER,
  DESKTOP_EVENTS,
  DESKTOP_MAIN_SESSION,
  DESKTOP_METHODS,
  type DesktopBridge,
  type DesktopConnection,
  parseDesktopMessage,
  routeUpgrades,
} from "../../../src/server/web/desktopBridge.ts";

const CANARY = "CANARIO-066-F4T4";
const newToken = () => randomBytes(32).toString("base64url");
const tick = () => new Promise((r) => setImmediate(r));

async function waitFor(fn: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error("tiempo agotado esperando la condición");
    await new Promise((r) => setTimeout(r, 5));
  }
}

const servers: Server[] = [];
after(async () => {
  for (const s of servers) {
    s.closeAllConnections?.();
    await new Promise<void>((r) => s.close(() => r()));
  }
});

/** El `connection` del `/ws` de `main.ts` (Host y Origin exactos) reducido a lo observable. */
function editorConnection(wss: WebSocketServer, port: () => number) {
  wss.on("connection", (ws, req: IncomingMessage) => {
    // Como `main.ts`: un error del socket (p. ej. `maxPayload`) se registra, no tumba el proceso.
    ws.on("error", () => {});
    const access = createAccessPolicy(port(), null);
    if (!access.isAllowedHost(req.headers.host) || !access.isAllowedOrigin(req.headers.origin)) return ws.close(1008, "origen no permitido");
    ws.send(JSON.stringify({ type: "hola", url: req.url }));
    ws.on("message", (raw) => ws.send(JSON.stringify({ type: "eco", bytes: String(raw).length })));
  });
}

async function listen(server: Server): Promise<number> {
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const a = server.address();
  return typeof a === "object" && a ? a.port : 0;
}

/** Como estaba antes de F4-T4: `{server, path: "/ws"}`. */
async function oldSetup(maxPayload: number) {
  const server = createServer((_, res) => res.end("http"));
  const wss = new WebSocketServer({ server, path: "/ws", maxPayload });
  let port = 0;
  editorConnection(wss, () => port);
  port = await listen(server);
  return { port };
}

/** Como en `main.ts` tras F4-T4: `noServer` + `routeUpgrades`, con o sin puente. */
async function newSetup(maxPayload: number, opts: { bridge?: boolean; pingMs?: number; tokenTtlMs?: number } = {}) {
  const server = createServer((_, res) => res.end("http"));
  const wss = new WebSocketServer({ noServer: true, path: "/ws", maxPayload });
  let port = 0;
  editorConnection(wss, () => port);
  const logs: string[] = [];
  const bridge = opts.bridge === false ? null : createDesktopBridge({ isAllowedHost: (h) => createAccessPolicy(port, null).isAllowedHost(h), log: (c) => logs.push(c), ...(opts.pingMs ? { pingMs: opts.pingMs } : {}), ...(opts.tokenTtlMs ? { tokenTtlMs: opts.tokenTtlMs } : {}) });
  routeUpgrades(server, { editor: wss, desktop: bridge });
  port = await listen(server);
  return { port, bridge, logs };
}

/** Resultado de abrir un WebSocket: abierto (con su primer mensaje), cerrado con código o rechazado con estado HTTP. */
type Outcome = { open: true; first: unknown; ws: WebSocket } | { open: false; status?: number; code?: number };

function tryWs(url: string, options: ConstructorParameters<typeof WebSocket>[2] = {}): Promise<Outcome> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, options);
    let settled = false;
    const done = (o: Outcome) => {
      if (settled) return;
      settled = true;
      resolve(o);
    };
    ws.on("unexpected-response", (_req, res) => {
      res.resume();
      done({ open: false, status: res.statusCode });
      ws.terminate();
    });
    ws.on("message", (data) => done({ open: true, first: JSON.parse(String(data)), ws }));
    ws.on("close", (code) => done({ open: false, code }));
    ws.on("error", () => {});
  });
}

/** Petición de `upgrade` cruda: los bytes exactos de la respuesta. */
function rawUpgrade(port: number, path: string, headers: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = connect(port, "127.0.0.1");
    let out = "";
    sock.on("data", (d) => (out += d.toString("latin1")));
    sock.on("end", () => resolve(out));
    sock.on("close", () => resolve(out));
    sock.on("error", reject);
    const lines = [`GET ${path} HTTP/1.1`, ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`), "", ""];
    sock.write(lines.join("\r\n"));
  });
}

const UPGRADE = (port: number) => ({ Host: `127.0.0.1:${port}`, Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==" });

// ── /ws no cambia ──────────────────────────────────────────────────────────────────────────────────────────────

test("/ws igual con `noServer`: abre con Host y Origin del editor y conserva la query (renderer nativo)", async () => {
  for (const setup of [await oldSetup(1024), await newSetup(1024)]) {
    const o = await tryWs(`ws://127.0.0.1:${setup.port}/ws?nativeRenderer=x`, { origin: `http://127.0.0.1:${setup.port}` });
    assert.equal(o.open, true);
    if (o.open) {
      assert.deepEqual(o.first, { type: "hola", url: "/ws?nativeRenderer=x" });
      o.ws.close();
    }
  }
});

test("/ws igual con `noServer`: Host ajeno u Origin ajeno o ausente → cierre 1008 en los dos montajes", async () => {
  const old = await oldSetup(1024);
  const neu = await newSetup(1024);
  for (const variant of ["host", "origin", "sinOrigin"] as const) {
    const results: Outcome[] = [];
    for (const { port } of [old, neu]) {
      const options = variant === "host" ? { origin: `http://127.0.0.1:${port}`, headers: { Host: `evil.example:${port}` } } : variant === "origin" ? { origin: "http://evil.example" } : {};
      results.push(await tryWs(`ws://127.0.0.1:${port}/ws`, options));
    }
    assert.deepEqual(results.map((r) => (r.open ? "abierto" : r.code ?? r.status)), [1008, 1008], variant);
  }
});

test("/ws igual con `noServer`: `maxPayload` sigue cortando (1009) y `main.ts` conserva el mismo tope", async () => {
  for (const { port } of [await oldSetup(1024), await newSetup(1024)]) {
    const o = await tryWs(`ws://127.0.0.1:${port}/ws`, { origin: `http://127.0.0.1:${port}` });
    assert.equal(o.open, true);
    if (!o.open) continue;
    const closed = new Promise<number>((r) => o.ws.on("close", (code) => r(code)));
    o.ws.send("x".repeat(2048));
    assert.equal(await closed, 1009);
  }
  const main = readFileSync(new URL("../../../src/server/main.ts", import.meta.url), "utf8");
  assert.match(main, /new WebSocketServer\(\{ noServer: true, path: "\/ws", maxPayload: MAX_WS_MESSAGE_BYTES \}\)/);
  assert.match(main, /routeUpgrades\(server, \{ editor: wss, desktop: desktopBridge \}\)/);
  assert.doesNotMatch(main, /new WebSocketServer\(\{ server\b/, "ningún WebSocketServer con `server`: un segundo oyente de upgrade respondería 400 a /desktop-capture");
});

test("/ws igual con `noServer`: una ruta desconocida y un upgrade mal formado dan los mismos bytes que antes", async () => {
  const old = await oldSetup(1024);
  const neu = await newSetup(1024, { bridge: false });
  const withBridge = await newSetup(1024);
  for (const [path, drop] of [["/otra", null], ["/ws/x", null], [`${DESKTOP_CAPTURE_PATH}`, null], ["/ws", "Sec-WebSocket-Key"], ["/ws", "Sec-WebSocket-Version"]] as const) {
    const responses: string[] = [];
    for (const { port } of [old, neu]) {
      const headers: Record<string, string> = UPGRADE(port);
      if (drop) delete headers[drop];
      responses.push(await rawUpgrade(port, path, headers));
    }
    assert.match(responses[0]!, /^HTTP\/1\.1 400 /, `${path} ${drop ?? ""}`);
    assert.equal(responses[1], responses[0], `${path} ${drop ?? ""}`);
    // Con puente, todo lo que no es `/desktop-capture` sigue igual.
    if (path !== DESKTOP_CAPTURE_PATH) {
      const headers: Record<string, string> = UPGRADE(withBridge.port);
      if (drop) delete headers[drop];
      assert.equal(await rawUpgrade(withBridge.port, path, headers), responses[0], `con puente: ${path}`);
    }
  }
});

// ── Token, Origin, Host y una conexión ──────────────────────────────────────────────────────────────────────────

const bridgeUrl = (port: number) => `ws://127.0.0.1:${port}${DESKTOP_CAPTURE_PATH}`;
const withToken = (token: string, extra: Record<string, string> = {}) => ({ headers: { [DESKTOP_CAPTURE_TOKEN_HEADER]: token, ...extra } });

/** Abre el puente como lo haría el escritorio. */
async function connectDesktop(port: number, bridge: DesktopBridge, options: ConstructorParameters<typeof WebSocket>[2] = {}): Promise<{ ws: WebSocket; conn: DesktopConnection }> {
  const token = newToken();
  bridge.setToken(token);
  const ws = new WebSocket(bridgeUrl(port), { ...withToken(token), ...options });
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("unexpected-response", (_q, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.once("error", reject);
  });
  await waitFor(() => bridge.connection() !== null);
  return { ws, conn: bridge.connection()! };
}

test("puente: sin token, token malo, con Origin o con Host ajeno → rechazo sin abrir; el token vigente no se gasta", async () => {
  const { port, bridge } = await newSetup(1024);
  const token = newToken();
  bridge!.setToken(token);
  const statusOf = async (o: Promise<Outcome>) => {
    const r = await o;
    if (r.open) r.ws.terminate();
    return r.open ? "abierto" : r.status;
  };
  assert.equal(await statusOf(tryWs(bridgeUrl(port))), 401, "sin token");
  assert.equal(await statusOf(tryWs(bridgeUrl(port), withToken(newToken()))), 401, "token malo");
  assert.equal(await statusOf(tryWs(bridgeUrl(port), withToken(token.slice(0, 42)))), 401, "token cortado");
  assert.equal(await statusOf(tryWs(bridgeUrl(port), { ...withToken(token), origin: `http://127.0.0.1:${port}` })), 403, "con Origin (cualquier navegador)");
  assert.equal(await statusOf(tryWs(bridgeUrl(port), withToken(token, { Host: `evil.example:${port}` }))), 421, "Host ajeno");
  assert.equal(bridge!.connected(), false);
  // Ninguno de esos intentos gastó el token: el escritorio entra con él.
  const raw = await rawUpgrade(port, DESKTOP_CAPTURE_PATH, { ...UPGRADE(port), [DESKTOP_CAPTURE_TOKEN_HEADER]: newToken() });
  assert.equal(raw, "HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n", "401 sin cuerpo");
  const ok = new WebSocket(bridgeUrl(port), withToken(token));
  await new Promise<void>((r) => ok.once("open", () => r()));
  await waitFor(() => bridge!.connected());
  ok.close();
});

test("puente: el token se gasta al usarse, la segunda conexión es 409 y tras cerrar entra otra con token nuevo", async () => {
  const { port, bridge } = await newSetup(1024);
  const token = newToken();
  bridge!.setToken(token);
  const first = new WebSocket(bridgeUrl(port), withToken(token));
  await new Promise<void>((r) => first.once("open", () => r()));
  await waitFor(() => bridge!.connected());
  const reused = await tryWs(bridgeUrl(port), withToken(token));
  assert.equal(reused.open ? "abierto" : reused.status, 401, "token ya usado");
  const second = newToken();
  bridge!.setToken(second);
  const busy = await tryWs(bridgeUrl(port), withToken(second));
  assert.equal(busy.open ? "abierto" : busy.status, 409, "una conexión a la vez");
  first.close();
  await waitFor(() => !bridge!.connected());
  const again = await tryWs(bridgeUrl(port), withToken(second));
  assert.equal(again.open ? "abierto" : again.status, 401, "el 409 también gastó su token");
  const { ws } = await connectDesktop(port, bridge!);
  assert.equal(bridge!.connected(), true);
  ws.close();
});

test("puente: el token nunca llega a process.env ni al entorno de los agentes; solo un mensaje IPC exacto lo entrega", async () => {
  const { port, bridge } = await newSetup(1024);
  const token = newToken();
  const parsed = captureTokenMessage({ type: "jav:captureToken", token });
  assert.equal(parsed, token);
  bridge!.setToken(parsed!);
  const ws = new WebSocket(bridgeUrl(port), withToken(token));
  await new Promise<void>((r) => ws.once("open", () => r()));
  for (const env of [process.env, agentProcessEnv(process.env)]) {
    for (const [k, v] of Object.entries(env)) assert.ok(!String(v).includes(token) && !k.includes(token), `entorno: ${k}`);
  }
  const main = readFileSync(new URL("../../../src/server/main.ts", import.meta.url), "utf8");
  assert.doesNotMatch(main, /process\.env\.\w*CAPTURE_TOKEN|JAV_CAPTURE_TOKEN/, "main.ts no lee ni escribe el token en el entorno");
  assert.match(main, /captureTokenMessage\(message\)/, "el token llega por el canal IPC");
  ws.close();
});

test("puente: ping sin respuesta invalida la conexión", async () => {
  const { port, bridge, logs } = await newSetup(1024, { pingMs: 40 });
  const { ws } = await connectDesktop(port, bridge!, { autoPong: false });
  const closed = new Promise<void>((r) => ws.on("close", () => r()));
  await waitFor(() => !bridge!.connected(), 2000);
  await closed;
  assert.ok(logs.includes("puente:sinRespuesta"));
});

// ── Comandos, eventos y respuestas crudas ───────────────────────────────────────────────────────────────────────

/** Escritorio falso: guarda cada `cmd` y contesta con `answer`. */
function fakeDesktop(ws: WebSocket, answer: (cmd: Record<string, unknown>) => unknown | ((ws: WebSocket, id: number) => void)) {
  const cmds: Record<string, unknown>[] = [];
  ws.on("message", (data, isBinary) => {
    if (isBinary) return;
    const msg = JSON.parse(String(data)) as Record<string, unknown>;
    if (msg.t !== "cmd") return;
    cmds.push(msg);
    const out = answer(msg);
    if (typeof out === "function") return (out as (ws: WebSocket, id: number) => void)(ws, msg.id as number);
    ws.send(JSON.stringify({ t: "res", id: msg.id, result: out ?? {} }));
  });
  return cmds;
}

test("puente: método fuera de la lista → error sin llegar al escritorio; el documento principal va sin sessionId", async () => {
  const { port, bridge } = await newSetup(1024);
  const { ws, conn } = await connectDesktop(port, bridge!);
  const cmds: Array<Record<string, unknown>> = fakeDesktop(ws, () => ({ ok: true }));
  for (const method of ["Page.navigate", "Runtime.compileScript", "Input.dispatchKeyEvent", "Fetch.enable", "Browser.close", "Target.createTarget"]) {
    await assert.rejects(conn.cdp.send(method, {}, DESKTOP_MAIN_SESSION), (e: unknown) => e instanceof CdpError, method);
  }
  assert.equal(cmds.length, 0);
  assert.deepEqual(await conn.cdp.send("Page.getLayoutMetrics", {}, DESKTOP_MAIN_SESSION), { ok: true });
  await conn.cdp.send("Page.getFrameTree", {}, "OOPIF-1");
  assert.equal(cmds[0]!.sessionId, undefined, "principal: sin sessionId");
  assert.equal(cmds[1]!.sessionId, "OOPIF-1");
  for (const m of DESKTOP_METHODS) assert.ok(/^[A-Z][A-Za-z]+\.[a-zA-Z]+$/.test(m));
  ws.close();
});

test("puente: Runtime.evaluate, DOM.resolveNode y Runtime.callFunctionOn solo en el mundo aislado del puente", async () => {
  const { port, bridge } = await newSetup(1024);
  const { ws, conn } = await connectDesktop(port, bridge!);
  let nextObject = 0;
  const cmds = fakeDesktop(ws, (cmd) => {
    switch (cmd.method) {
      case "Page.createIsolatedWorld":
        return { executionContextId: 7 };
      case "DOM.resolveNode":
        return { object: { objectId: `obj-${++nextObject}` } };
      case "Runtime.callFunctionOn":
        return { result: { type: "object", subtype: "array", objectId: "arr-1" } };
      case "Runtime.getProperties":
        return { result: [{ name: "0", value: { subtype: "node", objectId: "prop-1" } }] };
      default:
        return {};
    }
  });
  const S = DESKTOP_MAIN_SESSION;
  const refused = (p: Promise<unknown>) => assert.rejects(p, (e: unknown) => e instanceof CdpError);
  // Antes de crear el mundo: todo cerrado (el 1 sería el mundo principal de la página).
  await refused(conn.cdp.send("Runtime.evaluate", { expression: "1", contextId: 1 }, S));
  await refused(conn.cdp.send("Runtime.evaluate", { expression: "1" }, S));
  await refused(conn.cdp.send("DOM.resolveNode", { backendNodeId: 3 }, S));
  await refused(conn.cdp.send("Runtime.callFunctionOn", { functionDeclaration: "function(){}", executionContextId: 1 }, S));
  await refused(conn.cdp.send("Page.createIsolatedWorld", { frameId: "F", grantUniveralAccess: true }, S));
  assert.equal(cmds.length, 0);

  await conn.cdp.send("Page.createIsolatedWorld", { frameId: "F", worldName: "jav-capture" }, S);
  await conn.cdp.send("Runtime.evaluate", { expression: "1", contextId: 7 }, S);
  await refused(conn.cdp.send("Runtime.evaluate", { expression: "1", contextId: 7, uniqueContextId: "x" }, S));
  await refused(conn.cdp.send("Runtime.evaluate", { expression: "1", contextId: 7 }, "OTRA-SESION"));
  const node = await conn.cdp.send("DOM.resolveNode", { backendNodeId: 3, executionContextId: 7, objectGroup: "g" }, S);
  assert.deepEqual(node, { object: { objectId: "obj-1" } });
  await conn.cdp.send("Runtime.callFunctionOn", { functionDeclaration: "function(){}", objectId: "obj-1", returnByValue: true }, S);
  await refused(conn.cdp.send("Runtime.callFunctionOn", { functionDeclaration: "function(){}", objectId: "ajeno-del-mundo-principal" }, S));
  await refused(conn.cdp.send("Runtime.callFunctionOn", { functionDeclaration: "function(){}", executionContextId: 7, arguments: [{ objectId: "ajeno" }] }, S));
  await refused(conn.cdp.send("Runtime.getProperties", { objectId: "ajeno" }, S));
  await refused(conn.cdp.send("DOM.describeNode", { objectId: "ajeno" }, S));
  // Objetos obtenidos en el mundo (también las propiedades de un array del mundo) sí valen.
  await conn.cdp.send("Runtime.callFunctionOn", { functionDeclaration: "function(){}", executionContextId: 7, returnByValue: false, objectGroup: "g" }, S);
  await conn.cdp.send("Runtime.getProperties", { objectId: "arr-1", ownProperties: true }, S);
  await conn.cdp.send("DOM.describeNode", { objectId: "prop-1" }, S);
  await conn.cdp.send("Runtime.callFunctionOn", { functionDeclaration: "function(){}", executionContextId: 7, arguments: [{ objectId: "obj-1" }, { objectId: "prop-1" }] }, S);
  // Liberar el grupo olvida sus objetos.
  await conn.cdp.send("Runtime.releaseObjectGroup", { objectGroup: "g" }, S);
  await refused(conn.cdp.send("Runtime.callFunctionOn", { functionDeclaration: "function(){}", objectId: "obj-1" }, S));
  await refused(conn.cdp.send("DOM.describeNode", { objectId: "prop-1" }, S));
  // El mundo destruido (o reaparecido como mundo principal tras navegar) deja de valer.
  ws.send(JSON.stringify({ t: "evt", method: "Runtime.executionContextDestroyed", params: { executionContextId: 7 } }));
  await waitFor(() => true);
  await tick();
  await new Promise((r) => setTimeout(r, 20));
  await refused(conn.cdp.send("Runtime.evaluate", { expression: "1", contextId: 7 }, S));
  ws.close();
});

test("guardián del mundo: navegación del marco principal, contexto por defecto reutilizado y `executionContextsCleared` lo invalidan", () => {
  const g = createWorldGuard();
  const S = DESKTOP_MAIN_SESSION;
  const make = () => g.observe("Page.createIsolatedWorld", { frameId: "F" }, { executionContextId: 9 }, S);
  make();
  assert.equal(g.check("Runtime.evaluate", { contextId: 9 }, S), null);
  g.event("Page.frameNavigated", { frame: { id: "child", parentId: "F" } }, S);
  assert.equal(g.check("Runtime.evaluate", { contextId: 9 }, S), null, "un iframe que navega no toca el mundo principal");
  g.event("Page.frameNavigated", { frame: { id: "F" } }, S);
  assert.notEqual(g.check("Runtime.evaluate", { contextId: 9 }, S), null);
  make();
  g.event("Runtime.executionContextCreated", { context: { id: 9, auxData: { isDefault: true } } }, S);
  assert.notEqual(g.check("Runtime.evaluate", { contextId: 9 }, S), null, "el mismo id como mundo principal");
  make();
  g.event("Runtime.executionContextsCleared", {}, S);
  assert.notEqual(g.check("Runtime.evaluate", { contextId: 9 }, S), null);
  assert.deepEqual(g.size(), { worlds: 0, objects: 0 });
});

test("puente: solo suben los eventos de la lista blanca, con la sesión principal; los mensajes mal formados se descartan sin texto", async () => {
  const { port, bridge, logs } = await newSetup(1024);
  const { ws, conn } = await connectDesktop(port, bridge!);
  const seen: string[] = [];
  for (const m of ["Runtime.consoleAPICalled", "Page.frameNavigated", "Network.responseReceived", "Overlay.inspectNodeRequested"]) {
    conn.cdp.on(m, (p, sid) => seen.push(`${m}|${sid}|${JSON.stringify(p)}`));
  }
  const notices: unknown[] = [];
  conn.onNotice((n) => notices.push(n));
  ws.send(JSON.stringify({ t: "evt", method: "Runtime.consoleAPICalled", params: { args: [{ value: CANARY }] } }));
  ws.send(JSON.stringify({ t: "evt", method: "Overlay.inspectNodeRequested", params: { backendNodeId: 5 } }));
  ws.send(JSON.stringify({ t: "evt", method: "Network.responseReceived", params: { requestId: "r" }, sessionId: "OOPIF-2" }));
  ws.send(JSON.stringify({ t: "evt", method: "Page.frameNavigated", params: {}, sessionId: DESKTOP_MAIN_SESSION }));
  ws.send(JSON.stringify({ t: "view", state: "open", url: `https://x.es/?q=${CANARY}`, canBack: false, canForward: false, devtools: "no" }));
  ws.send(JSON.stringify({ t: "view", state: "open", url: `https://x.es/?q=${CANARY}`, canBack: true, canForward: false, devtools: false }));
  ws.send(JSON.stringify({ t: "folder", ok: true, label: `a\nb${CANARY}` }));
  ws.send(JSON.stringify({ t: "picked", backendNodeId: -1 }));
  ws.send(`{"t":"res","id":1,${CANARY}`);
  await waitFor(() => notices.length >= 2);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(seen, [`Overlay.inspectNodeRequested|${DESKTOP_MAIN_SESSION}|{"backendNodeId":5}`, `Network.responseReceived|OOPIF-2|{"requestId":"r"}`]);
  assert.deepEqual(notices, [
    { t: "view", state: "open", url: `https://x.es/?q=${CANARY}`, canBack: true, canForward: false, devtools: false, loading: false, loadError: null },
    { t: "folder", ok: true },
  ]);
  assert.ok(!logs.join(" ").includes(CANARY), "el registro solo lleva códigos");
  assert.ok(logs.includes("puente:mensaje") && logs.includes("puente:json"));
  for (const e of DESKTOP_EVENTS) assert.ok(parseDesktopMessage({ t: "evt", method: e, params: {} }));
  ws.close();
});

test("puente: respuesta cruda partida en marcos → los mismos bytes que una directa; sin JSON.parse y con su tope", async () => {
  const { port, bridge } = await newSetup(1024);
  const { ws, conn } = await connectDesktop(port, bridge!);
  const body = Buffer.from(JSON.stringify({ documents: [{ x: CANARY.repeat(2000) }], strings: ["ñ", "€"] }), "utf8");
  const frame = (id: number) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(id, 0);
    return Buffer.concat([head, body]);
  };
  let n = 0;
  fakeDesktop(ws, () => (sock: WebSocket, id: number) => {
    n += 1;
    const data = frame(id);
    if (n === 1) return sock.send(data, { binary: true });
    // Partida en marcos de WebSocket (continuaciones): `ws` la recompone en un solo mensaje.
    const parts = [data.subarray(0, 3), data.subarray(3, 50), data.subarray(50, 7000), data.subarray(7000)];
    parts.forEach((p, i) => sock.send(p, { binary: true, fin: i === parts.length - 1 }));
  });
  const direct = await conn.cdp.sendRaw("DOMSnapshot.captureSnapshot", {}, DESKTOP_MAIN_SESSION);
  const split = await conn.cdp.sendRaw("DOMSnapshot.captureSnapshot", {}, DESKTOP_MAIN_SESSION);
  assert.ok(direct instanceof Uint8Array && split instanceof Uint8Array);
  assert.deepEqual(Buffer.from(split), Buffer.from(direct));
  assert.deepEqual(Buffer.from(direct), body);
  assert.equal(direct.byteOffset, 0, "ArrayBuffer propio (transferible al worker)");
  assert.deepEqual(conn.cdp.rawStats(), { raw: 2, rawFallback: 0 });
  ws.close();
});

test("puente: respuesta cruda con forma inesperada, de texto o mayor que su tope → rechazo de esa petición sin matar el puente", async () => {
  const { port, bridge } = await newSetup(1024);
  const { ws, conn } = await connectDesktop(port, bridge!);
  let mode = "";
  fakeDesktop(ws, () => (sock: WebSocket, id: number) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(id, 0);
    if (mode === "texto") return sock.send(JSON.stringify({ t: "res", id, result: { a: 1 } }));
    if (mode === "error") return sock.send(JSON.stringify({ t: "res", id, error: `fallo ${CANARY}`.repeat(100) }));
    if (mode === "array") return sock.send(Buffer.concat([head, Buffer.from("[1,2]")]), { binary: true });
    // 16 MiB + 2 sobre una sesión sin tope propio.
    const big = Buffer.alloc(16 * 1024 * 1024 + 2, 0x20);
    big[0] = 0x7b;
    big[big.length - 1] = 0x7d;
    sock.send(Buffer.concat([head, big]), { binary: true });
  });
  mode = "texto";
  await assert.rejects(conn.cdp.sendRaw("Network.getResponseBody", { requestId: "1" }, DESKTOP_MAIN_SESSION), CdpError);
  mode = "error";
  await assert.rejects(conn.cdp.sendRaw("Network.getResponseBody", { requestId: "1" }, DESKTOP_MAIN_SESSION), (e: unknown) => e instanceof CdpError && e.message.length <= 300);
  mode = "array";
  await assert.rejects(conn.cdp.sendRaw("Network.getResponseBody", { requestId: "1" }, DESKTOP_MAIN_SESSION), CdpError);
  mode = "grande";
  await assert.rejects(conn.cdp.sendRaw("Network.getResponseBody", { requestId: "1" }, DESKTOP_MAIN_SESSION), (e: unknown) => (e as { reason?: string }).reason === "tooBig");
  assert.equal(conn.closed(), false, "el puente sigue vivo");
  assert.deepEqual(conn.cdp.rawStats(), { raw: 0, rawFallback: 2 });
  ws.close();
});

test("puente: cerrar el escritorio rechaza lo pendiente con canal cerrado y avisa con `null`", async () => {
  const { port, bridge } = await newSetup(1024);
  const changes: Array<DesktopConnection | null> = [];
  bridge!.onConnection((c) => changes.push(c));
  const { ws, conn } = await connectDesktop(port, bridge!);
  const pending = conn.cdp.send("Page.getLayoutMetrics", {}, DESKTOP_MAIN_SESSION);
  ws.close();
  await assert.rejects(pending, (e: unknown) => (e as { reason?: string }).reason === "closed");
  await waitFor(() => changes.length === 2);
  assert.equal(changes[1], null);
  assert.equal(conn.closed(), true);
  await assert.rejects(conn.cdp.send("Page.getLayoutMetrics", {}, DESKTOP_MAIN_SESSION));
});

// ── Revisión de seguridad de la parte 1 (F4-T5) ──

test("puente: un token sin usar caduca (30 s por defecto); uno nuevo sustituye al anterior y reinicia el plazo", async () => {
  assert.equal(DESKTOP_BRIDGE_LIMITS.tokenTtlMs, 30_000);
  const { port, bridge, logs } = await newSetup(1024, { tokenTtlMs: 60 });
  const stale = newToken();
  bridge!.setToken(stale);
  await new Promise((r) => setTimeout(r, 120));
  const late = await tryWs(bridgeUrl(port), withToken(stale));
  assert.equal(late.open ? "abierto" : late.status, 401, "caducado");
  assert.ok(logs.includes("puente:tokenCaducado"));
  assert.ok(!logs.some((l) => l.includes(stale)), "el registro nunca lleva el token");
  // El temporizador del anterior no borra al nuevo.
  const first = newToken();
  bridge!.setToken(first);
  await new Promise((r) => setTimeout(r, 40));
  const fresh = newToken();
  bridge!.setToken(fresh);
  await new Promise((r) => setTimeout(r, 40));
  const replaced = await tryWs(bridgeUrl(port), withToken(first));
  assert.equal(replaced.open ? "abierto" : replaced.status, 401, "sustituido");
  const ok = new WebSocket(bridgeUrl(port), withToken(fresh));
  await new Promise<void>((r) => ok.once("open", () => r()));
  await waitFor(() => bridge!.connected());
  ok.close();
});

test("lista blanca: `Animation.disable` (la pareja de `Animation.enable` que cierra `liveExtract`) se permite; `cleared` del escritorio con forma comprobada", () => {
  assert.ok(DESKTOP_METHODS.includes("Animation.disable"));
  assert.equal(createWorldGuard().check("Animation.disable", {}, DESKTOP_MAIN_SESSION), null);
  assert.deepEqual(parseDesktopMessage({ t: "cleared", ok: true }), { t: "cleared", ok: true });
  assert.deepEqual(parseDesktopMessage({ t: "cleared", ok: false, extra: CANARY }), { t: "cleared", ok: false });
  assert.equal(parseDesktopMessage({ t: "cleared", ok: "sí" }), null);
});

test("el hit nativo solo admite puntos del viewport y nunca atraviesa sombras internas ni pointer-events", () => {
  const g = createWorldGuard();
  const point = {x:10, y:30, includeUserAgentShadowDOM:false, ignorePointerEventsNone:false};
  assert.equal(g.check("DOM.getNodeForLocation",point,DESKTOP_MAIN_SESSION),null);
  for (const invalid of [{x:-1}, {y:Infinity}, {x:0.5}, {ignorePointerEventsNone:true}, {includeUserAgentShadowDOM:true}]) {
    assert.ok(g.check("DOM.getNodeForLocation",{...point,...invalid},DESKTOP_MAIN_SESSION));
  }
  assert.deepEqual(parseDesktopMessage({t:"pointer",phase:"leave",x:0,y:0,text:CANARY}),{t:"pointer",phase:"leave",x:0,y:0});
});
