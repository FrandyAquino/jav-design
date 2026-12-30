// Sesión de la vista integrada (spec 066 · F4-T4) con un escritorio FALSO por el puente real (cliente `ws` en
// 127.0.0.1): la captura pasa por `extractV2` y da el mismo `WebTree` que el cliente CDP falso en proceso con el mismo
// snapshot grabado; «Elegir elemento» solo deja la etiqueta; navegación de la barra decidida con `decideLive`;
// dispositivo, rectángulo agrupado, carpeta, DevTools y puente perdido. Sin Electron, Chrome ni red.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { after, test } from "node:test";
import { runInNewContext } from "node:vm";
import { INSPECTION_BOX, INSPECTION_PATH } from "../../../src/server/web/inspectionTarget.ts";
import { WebSocket, WebSocketServer } from "ws";
import { DESKTOP_CAPTURE_LIMITS } from "../../../src/core/editorProtocol.ts";
import { CaptureError, type LiveCaptureHooks } from "../../../src/server/web/captureSource.ts";
import { CdpError, type CdpParams, type RawCdpClient } from "../../../src/server/web/cdp.ts";
import { createDecoderPool } from "../../../src/server/web/decoderPool.ts";
import { createDesktopBridge, DESKTOP_CAPTURE_PATH, DESKTOP_CAPTURE_TOKEN_HEADER, type DesktopBridge, routeUpgrades } from "../../../src/server/web/desktopBridge.ts";
import { createDesktopCaptureSession, desktopSchemeOf, desktopViewUrlOf, pickedLabel, viewRectOf } from "../../../src/server/web/desktopSource.ts";
import { captureLive } from "../../../src/server/web/liveExtract.ts";
import { fakeJpegBase64 } from "../../helpers/jpegFixture.ts";

const CANARY = "CANARIO-066-F4T4-VISTA";
const FORMULARIO = join(import.meta.dirname, "../../fixtures/web-capture/snapshots/formulario.json");
const recording = JSON.parse(readFileSync(FORMULARIO, "utf8")) as { snapshot: unknown };
const SNAPSHOT = Buffer.from(JSON.stringify(recording.snapshot), "utf8");
/** `backendNodeId` del `<form>` del snapshot grabado. */
const FORM_ID = 5;
/** El escritorio no quita el resaltado (prueba de la revisión). */
let failHide = false;
/** Padre del `<form>` para «Elemento padre». */
const PARENT_ID = 3;
const PARENT_OBJECT = "padre-1";
/** Ruta que la página devuelve para el `<form>` (una etiqueta hostil que la sesión sanea); la prueba la cambia. */
let formPath: unknown[] = ["body", "main", `x${CANARY}`, "form"];
const EMPTY_HELPER = JSON.stringify({ v: 1, svg: [], backdrop: [], faces: [], missing: 0 });
const JPEG = fakeJpegBase64(390, 844);

/** Respuestas CDP comunes al escritorio falso y al cliente en proceso. `"raw"` = bytes del snapshot. */
function reply(method: string, params: CdpParams): CdpParams | "raw" {
  switch (method) {
    case "Page.getFrameTree":
      return { frameTree: { frame: { id: "F1", url: `https://example.com/form?token=${CANARY}` } } };
    case "Page.createIsolatedWorld":
      return { executionContextId: 7 };
    case "Page.getLayoutMetrics":
      return { cssVisualViewport: { pageX: 0, pageY: 0, clientWidth: 390, clientHeight: 844 }, visualViewport: { clientWidth: 390 } };
    case "Page.captureScreenshot":
      return { data: JPEG };
    case "Runtime.evaluate":
      if (String(params.expression).includes("javReadinessSample")) return { result: { value: { usable: true, pending: 0, failed: 0, signature: "120-100" } } };
      if (String(params.expression).includes("__javLivePage")) {
        const expression = String(params.expression);
        if (expression.includes(".state.panes.length")) return { result: { value: 0 } };
        if (expression.includes(".measure(")) return { result: { value: {
          extent: 844, viewportScroll: { x: 0, y: 0 }, sticky: [], forced: 0, fallback: false,
          coverage: { reasons: [], start: 0, end: 844, extent: 844, steps: 0, pendingImages: 0, missingImages: 0, panes: [] },
        } } };
        return { result: { value: true } };
      }
      return { result: { value: [120, 100] } };
    case "Runtime.callFunctionOn": {
      if (params.objectId && String(params.functionDeclaration).includes("window.scrollX")) return { result: { value: [15, 30, 120, 31] } };
      // «Elemento padre» (navegador integrado): devuelve el padre como objeto del mundo aislado.
      if (String(params.functionDeclaration).includes("p === top")) {
        // Comprobación síncrona de la jerarquía: si la ruta esperada no es la de ahora, no sube.
        const expected = (params.arguments as { value?: unknown }[] | undefined)?.[1]?.value;
        const now = params.objectId === `nodo-${PARENT_ID}` ? ["body", "section"] : formPath;
        if (expected && JSON.stringify(expected) !== JSON.stringify(now)) return { result: { type: "string", value: "stale" } };
        return { result: { objectId: PARENT_OBJECT } };
      }
      // Ruta del elegido (miga de pan): nombres de etiqueta; uno hostil que la sesión sanea.
      if (String(params.functionDeclaration).includes("out.unshift")) return { result: { value: params.objectId === `nodo-${PARENT_ID}` ? ["body", "section"] : formPath } };
      // Búsqueda de la capa superior: sin ella (heurística). Medida del elegido. Ayudante vacío y válido.
      if (params.returnByValue === false) throw new CdpError(method, "sin capa superior");
      // Medida del elegido: la única llamada sobre un objeto (el ayudante va por `executionContextId`).
      if (params.objectId !== undefined) return { result: { value: [120.4, 30.6] } };
      return { result: { value: EMPTY_HELPER } };
    }
    case "DOM.resolveNode":
      return { object: { objectId: `nodo-${String(params.backendNodeId ?? 1)}` } };
    case "DOM.describeNode":
      if (params.objectId === PARENT_OBJECT) return { node: { backendNodeId: PARENT_ID, localName: "section", nodeValue: CANARY } };
      if (params.backendNodeId === PARENT_ID) return { node: { backendNodeId: PARENT_ID, localName: "section", nodeName: "SECTION", attributes: ["id", CANARY] } };
      return { node: { backendNodeId: params.backendNodeId, localName: "form", nodeName: "FORM", nodeValue: CANARY, attributes: ["id", CANARY, "class", CANARY, "aria-label", CANARY] } };
    case "DOMSnapshot.captureSnapshot":
      return "raw";
    case "Overlay.hideHighlight":
      if (failHide) throw new CdpError(method, "no se pudo");
      return {};
    default:
      return {};
  }
}

const servers: Server[] = [];
const sessions: Array<{ dispose(): Promise<void> }> = [];
const bridges: DesktopBridge[] = [];
const sockets: WebSocket[] = [];
after(async () => {
  for (const s of sessions) await s.dispose().catch(() => {});
  for (const b of bridges) b.dispose();
  for (const w of sockets) w.terminate();
  for (const s of servers) {
    s.closeAllConnections?.();
    await new Promise<void>((r) => s.close(() => r()));
  }
});

async function waitFor(fn: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error("tiempo agotado esperando la condición");
    await new Promise((r) => setTimeout(r, 5));
  }
}

interface Desktop {
  ws: WebSocket;
  cmds: Record<string, unknown>[];
  views: Record<string, unknown>[];
  sendView(patch: Record<string, unknown>): void;
}

/** El mismo programa del mundo aislado sobre una cadena mutada desde la prueba. */
function deepDom() {
  const doc: { body?: Link } = {};
  class Link {
    constructor(readonly id: number, public parent: Link | null) {}
    get ownerDocument() { return doc; }
    get isConnected() { return true; }
    get parentElement() { return this.parent; }
    getRootNode() { return {}; }
  }
  const nodes = new Map<number,Link>();
  for (let i = 2; i <= 83; i++) nodes.set(i, new Link(i, nodes.get(i - 1) ?? null));
  doc.body = nodes.get(3);
  const createWorld = () => runInNewContext("(" + INSPECTION_PATH + ")", { Node: Link, document: doc }) as (this: Link, scope: string) => Link[] & { gapBefore?: number; lineage?: number; scope?: string };
  let walk = createWorld();
  return {
    path: (id: number) => walk.call(nodes.get(id)!, randomUUID()),
    changeWorld: () => { walk = createWorld(); },
    reparent: () => { nodes.get(33)!.parent = new Link(92, nodes.get(31)!); },
  };
}

/** Escritorio falso: contesta CDP con `reply` y aplica las órdenes de vista. */
async function desktop(port: number, bridge: DesktopBridge, opts: { url?: string; failOpen?: boolean; pointer?: boolean; hit?: () => number | null; zoom?: number; sampleShape?: () => string; detached?: () => boolean; iframe?: boolean; movingBox?: () => number; unanswered?: Set<string>; deep?: ReturnType<typeof deepDom> } = {}): Promise<Desktop> {
  const token = randomBytes(32).toString("base64url");
  bridge.setToken(token);
  const ws = new WebSocket(`ws://127.0.0.1:${port}${DESKTOP_CAPTURE_PATH}`, { headers: { [DESKTOP_CAPTURE_TOKEN_HEADER]: token } });
  ws.on("error", () => {});
  sockets.push(ws);
  await new Promise<void>((r) => ws.once("open", () => r()));
  const cmds: Record<string, unknown>[] = [];
  const views: Record<string, unknown>[] = [];
  let state: Record<string, unknown> = { t: "view", state: "closed", url: null, canBack: false, canForward: false, devtools: false };
  const sendView = (patch: Record<string, unknown>) => {
    state = { ...state, ...patch };
    ws.send(JSON.stringify(state));
  };
  ws.on("message", (data, isBinary) => {
    if (isBinary) return;
    const msg = JSON.parse(String(data)) as Record<string, unknown>;
    if (msg.t === "view") {
      views.push(msg);
      if (msg.op === "open") sendView(opts.failOpen ? { state: "crashed" } : { state: "open", nativePointer: opts.pointer === true, url: opts.url ?? `https://example.com/form?token=${CANARY}` });
      if (msg.op === "close") sendView({ state: "closed", url: null });
      if (msg.op === "openFolder") ws.send(JSON.stringify({ t: "folder", ok: true, label: "proyecto" }));
      return;
    }
    if (msg.t !== "cmd") return;
    cmds.push(msg);
    const method = String(msg.method);
    if (opts.unanswered?.has(method)) return;
    const params = (msg.params ?? {}) as CdpParams;
    let out: CdpParams | "raw";
    try {
      if (opts.sampleShape && method === "Runtime.evaluate" && String(params.expression).includes("javReadinessSample")) {
        out = { result: { value: { usable: true, pending: 0, failed: 0, signature: opts.sampleShape() } } };
      } else if (opts.zoom && method === "Page.getLayoutMetrics") out = { cssVisualViewport: { zoom: opts.zoom } };
      else if (opts.pointer && method === "Runtime.callFunctionOn" && String(params.functionDeclaration).includes("elementFromPoint")) {
        const id = opts.hit ? opts.hit() : 11;
        out = { result: id ? { objectId: "nodo-" + id } : { value: null } };
      }
      else if (opts.pointer && method === "Runtime.callFunctionOn" && String(params.functionDeclaration).includes("r.x,r.y,r.width,r.height")) out = { result:{value:[opts.movingBox?.() ?? 15,30,120,31,120,31]} };
      else if (opts.pointer && method === "Runtime.callFunctionOn" && String(params.functionDeclaration).includes("path.reverse")) out = { result: { objectId: "path-" + params.objectId } };
      else if (opts.pointer && method === "Runtime.evaluate" && params.expression === "document.body") out = {result:{objectId:"nodo-3"}};
      else if (opts.pointer && method === "Runtime.callFunctionOn" && String(params.functionDeclaration).includes("assignedElements")) out = {result:{objectId:"children-" + params.objectId}};
      else if (opts.pointer && method === "Runtime.getProperties") {
        const paths: Record<string,number[]> = { "path-nodo-3":[3], "path-nodo-5":[3,5], "path-nodo-7":[3,5,7], "path-nodo-11":[3,5,7,9,11], "children-nodo-3":[5], "children-nodo-5":[7], "children-nodo-7":[9], "children-nodo-9":[11] };
        if (opts.deep) {
          const [, , id] = String(params.objectId).split("-");
          if (String(params.objectId).startsWith("path-")) {
            const path = opts.deep.path(Number(id));
            const nodes: CdpParams[] = path.map((n,i) => ({name:String(i),value:{objectId:"nodo-"+n.id}}));
            if (path.lineage) nodes.push({name:"gapBefore",value:{value:path.gapBefore}}, {name:"lineage",value:{value:path.lineage}}, {name:"scope",value:{value:path.scope}});
            out = {result:nodes};
          } else out = { result: [{ name:"0",value:{objectId:"nodo-" + (Number(id) + 1)} }] };
        } else {
          const ids = opts.detached?.() && params.objectId === "path-nodo-11" ? [] : paths[String(params.objectId)] ?? [];
          out = { result: ids.map((id, i) => ({ name: String(i), value: { objectId: "nodo-" + id } })) };
        }
      } else if (opts.pointer && method === "Runtime.callFunctionOn" && String(params.functionDeclaration).includes("isConnected")) out = { result: { value: true } };
      else if (opts.pointer && method === "DOM.describeNode") {
        const id = Number(params.backendNodeId ?? String(params.objectId).split("-")[1]);
        if (opts.deep) out = {node:{backendNodeId:id,localName:id === 2 ? "html" : id === 3 ? "body" : "section"}};
        else if (opts.iframe && id === 11) out = { node:{backendNodeId:id,localName:"iframe",frameId:"child",attributes:["id",CANARY]} };
        else out = { node: { backendNodeId: id, localName: ({ 3: "body", 5: "article", 7: "button", 9: "svg", 11: "path" } as Record<number, string>)[id] } };
      } else out = reply(method, params);
    } catch (e) {
      ws.send(JSON.stringify({ t: "res", id: msg.id, error: (e as Error).message }));
      return;
    }
    if (out === "raw") {
      const head = Buffer.alloc(4);
      head.writeUInt32BE(msg.id as number, 0);
      ws.send(Buffer.concat([head, SNAPSHOT]), { binary: true });
    } else ws.send(JSON.stringify({ t: "res", id: msg.id, result: out }));
    // El escritorio marca el nodo al hacer clic con «Elegir elemento».
    if (method === "Overlay.setInspectMode" && params.mode === "searchForNode") {
      setTimeout(() => ws.send(JSON.stringify({ t: "evt", method: "Overlay.inspectNodeRequested", params: { backendNodeId: FORM_ID } })), 5);
    }
  });
  return { ws, cmds, views, sendView };
}

async function harness(extra: { lookup?: (h: string) => Promise<string[]>; limits?: Record<string, number> } = {}) {
  const server = createServer();
  servers.push(server);
  const editor = new WebSocketServer({ noServer: true, path: "/ws" });
  const bridge = createDesktopBridge({ isAllowedHost: () => true });
  bridges.push(bridge);
  routeUpgrades(server, { editor, desktop: bridge });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  const logs: string[] = [];
  const session = createDesktopCaptureSession({
    bridge,
    decoderPool: createDecoderPool(),
    javPorts: new Set([4573, port]),
    ownIps: () => new Set<string>(),
    lookup: extra.lookup ?? (async () => ["93.184.216.34"]),
    log: (c) => logs.push(c),
    limits: { openMs: 2000, pickMs: 2000, folderMs: 2000, lookupMs: 200, clearMs: 300, ...extra.limits },
  });
  sessions.push(session);
  const states: unknown[] = [];
  session.onView((v) => states.push(v));
  return { port, bridge, session, logs, states };
}

function hooks(signal = new AbortController().signal): LiveCaptureHooks & { steps: string[]; ghosts: number } {
  const h = { signal, steps: [] as string[], ghosts: 0, onStep: (s: string) => void h.steps.push(s), onGhost: () => void (h.ghosts += 1) };
  return h as LiveCaptureHooks & { steps: string[]; ghosts: number };
}
const isCode = (code: string) => (e: unknown) => e instanceof CaptureError && e.code === code;

/** Cliente CDP en proceso con las mismas respuestas (el «Chrome falso» de `liveExtract.test.ts`). */
function inProcessClient(): RawCdpClient {
  return {
    send: async (method, params = {}) => {
      const out = reply(method, params);
      if (out === "raw") throw new CdpError(method, "solo crudo");
      return out;
    },
    sendRaw: async () => new Uint8Array(SNAPSHOT),
    on: () => () => {},
    close: () => {},
    closed: () => false,
    setSessionMaxMessage: () => {},
    rawStats: () => ({ raw: 0, rawFallback: 0 }),
  };
}

test("puras: esquema y URL de la vista (sin query ni el token de la carpeta), rectángulo y etiqueta", () => {
  assert.equal(desktopSchemeOf(null), "blank");
  assert.equal(desktopSchemeOf("about:blank"), "blank");
  assert.equal(desktopSchemeOf("https://x.es/a"), "http");
  assert.equal(desktopSchemeOf("jav-local://TOKENSECRETO/index.html"), "local");
  assert.equal(desktopSchemeOf("file:///etc/passwd"), "other");
  assert.equal(desktopViewUrlOf(`https://x.es/a?q=${CANARY}#f`), "x.es/a");
  assert.equal(desktopViewUrlOf("jav-local://TOKENSECRETO/sub/index.html?x=1"), "local/sub/index.html");
  assert.equal(desktopViewUrlOf("chrome://settings"), null);
  assert.deepEqual(viewRectOf({ x: 10.4, y: 0, w: 720.6, h: 500 }), { x: 10, y: 0, w: 721, h: 500 });
  for (const bad of [null, { x: -1, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: Infinity, h: 1 }, { x: 0, y: 0, w: DESKTOP_CAPTURE_LIMITS.viewRectMax + 1, h: 1 }, { x: "1", y: 0, w: 1, h: 1 }]) {
    assert.equal(viewRectOf(bad), null, JSON.stringify(bad));
  }
  assert.equal(pickedLabel("div", 120.4, 30.6), "div · 120×31");
  assert.equal(pickedLabel("mi-componente", 1, 1), "mi-componente · 1×1");
  assert.equal(pickedLabel(`div class="${CANARY}"`, 1, 1), "elemento · 1×1");
  assert.equal(pickedLabel("x".repeat(33), 1, 1), "elemento · 1×1");
});

test("captura por el puente: pasa por extractV2 y da el mismo WebTree que el cliente en proceso con el mismo snapshot", async () => {
  const pool = createDecoderPool();
  const direct = await captureLive(inProcessClient(), { sessionId: "PAGE", contextId: 7 }, pool.start(), { region: "viewport" }, { signal: new AbortController().signal, onGhost: () => {}, log: () => {} });

  const { port, bridge, session, logs, states } = await harness();
  const d = await desktop(port, bridge);
  const who = Symbol("dueño");
  await session.open(who);
  assert.equal(session.view().state, "open");
  assert.equal(session.view().url, "example.com/form", "sin query (lleva el canario)");
  await waitFor(() => d.cmds.some((c) => c.method === "Network.enable"));
  const h = hooks();
  const out = await session.take(who, { region: "viewport" }, h);
  assert.deepEqual(out.tree, direct.v2.tree, "mismo árbol que el Chrome falso en proceso");
  assert.equal(out.host, "example.com");
  assert.deepEqual(h.steps, ["snapshot", "convert"]);
  assert.equal(h.ghosts, 1);
  const methods = d.cmds.map((c) => c.method);
  assert.ok(methods.includes("DOMSnapshot.captureSnapshot"));
  assert.equal(d.cmds.find((c) => c.method === "DOMSnapshot.captureSnapshot")!.raw, true, "el snapshot sale crudo");
  // La evaluación y el ayudante corren en el mundo que creó el puente (7), nunca en el principal.
  for (const c of d.cmds) {
    const p = (c.params ?? {}) as CdpParams;
    if (c.method === "Runtime.evaluate") assert.equal(p.contextId, 7);
    if (c.method === "DOM.resolveNode") assert.equal(p.executionContextId, 7);
    assert.notEqual(c.method, "Fetch.enable", "la red la decide el escritorio, no Fetch");
  }
  const text = JSON.stringify([logs, states, session.view()]);
  assert.ok(!text.includes(CANARY), "ni registro ni vista llevan el canario");
  d.ws.close();
});

test("«Elegir elemento»: solo etiqueta y tamaño (sin id, clase ni texto) y la región `element` usa su backendNodeId", async () => {
  const { port, bridge, session, logs, states } = await harness();
  const d = await desktop(port, bridge);
  const who = Symbol("dueño");
  await session.open(who);
  await assert.rejects(session.take(who, { region: "element" }, hooks()), isCode("convert"), "sin elegir nada");
  const label = await session.pick(who, new AbortController().signal);
  assert.equal(label, "form · 120×31");
  assert.equal(session.view().picked, true);
  assert.ok(!JSON.stringify([label, logs, states]).includes(CANARY));
  const inspect = d.cmds.filter((c) => c.method === "Overlay.setInspectMode").map((c) => (c.params as CdpParams).mode);
  assert.deepEqual(inspect.slice(0, 1), ["searchForNode"]);
  await waitFor(() => d.cmds.filter((c) => c.method === "Overlay.setInspectMode").length === 2);
  assert.equal((d.cmds.filter((c) => c.method === "Overlay.setInspectMode")[1]!.params as CdpParams).mode, "none");
  assert.ok(d.views.some((v) => v.op === "pick"));
  assert.ok(!d.views.some((v) => v.op === "pickCancel"), "elegido: no se cancela");
  const out = await session.take(who, { region: "element" }, hooks());
  // Mismo árbol que el extractor en proceso con raíz en el <form> (y distinto del de la página entera).
  const pool = createDecoderPool();
  const live = (req: Parameters<typeof captureLive>[3]) => captureLive(inProcessClient(), { sessionId: "PAGE", contextId: 7 }, pool.start(), req, { signal: new AbortController().signal, onGhost: () => {}, log: () => {} });
  const element = await live({ region: "element", backendNodeId: FORM_ID });
  const page = await live({ region: "page" });
  assert.notDeepEqual(element.v2.tree.root, page.v2.tree.root);
  assert.deepEqual(out.tree, element.v2.tree, "la raíz es el elemento elegido");
  // Navegar a otra página olvida lo elegido.
  d.sendView({ url: "https://example.com/otra" });
  await waitFor(() => session.view().picked === false);
  d.ws.close();
});

test("«Elegir elemento» cancelado: rechaza con `canceled` y manda `pickCancel`", async () => {
  const { port, bridge, session } = await harness();
  const d = await desktop(port, bridge);
  d.ws.removeAllListeners("message");
  // Escritorio que no marca ningún nodo (la persona no hace clic): responde vacío a todo.
  d.ws.on("message", (data, isBinary) => {
    if (isBinary) return;
    const msg = JSON.parse(String(data)) as Record<string, unknown>;
    if (msg.t === "view") {
      d.views.push(msg);
      if (msg.op === "open") d.sendView({ state: "open", url: "https://example.com/" });
    } else if (msg.t === "cmd") d.ws.send(JSON.stringify({ t: "res", id: msg.id, result: {} }));
  });
  const who = Symbol("dueño");
  await session.open(who);
  const ctrl = new AbortController();
  const picking = session.pick(who, ctrl.signal);
  await waitFor(() => d.views.some((v) => v.op === "pick"));
  await assert.rejects(session.pick(who, new AbortController().signal), isCode("busy"));
  ctrl.abort(new CaptureError("canceled"));
  await assert.rejects(picking, isCode("canceled"));
  await waitFor(() => d.views.some((v) => v.op === "pickCancel"));
  d.ws.close();
});

test("navegación de la barra: puertos de Jav y nombres que resuelven a loopback bloqueados sin llegar al escritorio; una pública pasa", async () => {
  const { port, bridge, session } = await harness({ lookup: async (h) => (h === "rebind.example" ? ["127.0.0.1"] : ["93.184.216.34"]) });
  const d = await desktop(port, bridge);
  const who = Symbol("dueño");
  await session.open(who);
  for (const url of [`http://127.0.0.1:${port}/`, "http://localhost:4573/ws", `http://rebind.example:${port}/`]) {
    assert.deepEqual(await session.navigate(who, url), { ok: false, blocked: "jav" }, url);
  }
  for (const url of ["file:///etc/passwd", "javascript:alert(1)", "http://169.254.169.254/", "jav-local://otro/x.html"]) {
    assert.deepEqual(await session.navigate(who, url), { ok: false, blocked: "other" }, url);
  }
  assert.equal(session.view().blocked, "other");
  assert.ok(!d.views.some((v) => v.op === "navigate"), "nada bloqueado llega al escritorio");
  const sent = await session.navigate(who, "https://example.com/a b");
  assert.equal(sent.ok, true);
  await waitFor(() => d.views.some((v) => v.op === "navigate"));
  // El acuse lleva la orden que se envió a la vista (la que luego informa `navigationId`).
  assert.equal(sent.ok && sent.navigationId, (d.views.find((v) => v.op === "navigate") as { requestId?: number }).requestId);
  assert.deepEqual(d.views.filter((v) => v.op === "navigate").map((v) => v.url), ["https://example.com/a%20b"]);
  assert.equal(session.view().blocked, undefined);
  // Solo el dueño.
  await assert.rejects(session.navigate(Symbol("otro"), "https://example.com/"), isCode("notOwner"));
  d.ws.close();
});

test("dispositivo, atrás/adelante, rectángulo agrupado (el último cada 16 ms) y carpeta", async () => {
  const { port, bridge, session } = await harness();
  const d = await desktop(port, bridge);
  const who = Symbol("dueño");
  await session.open(who);
  // Al abrir, «Escritorio» por defecto (la web se ve e importa como en escritorio, no al ancho del panel).
  await waitFor(() => d.cmds.some((c) => c.method === "Emulation.setDeviceMetricsOverride"));
  assert.deepEqual(d.cmds.find((c) => c.method === "Emulation.setDeviceMetricsOverride")!.params, { width: 1440, height: 900, deviceScaleFactor: 0, mobile: false });
  await session.device(who, "mobile");
  const metrics = d.cmds.filter((c) => c.method === "Emulation.setDeviceMetricsOverride").at(-1)!.params as CdpParams;
  assert.deepEqual(metrics, { width: 390, height: 844, deviceScaleFactor: 0, mobile: true });
  await waitFor(() => d.views.some((v) => v.op === "device" && v.device === "mobile"));
  await assert.rejects(session.device(who, "tv" as never), isCode("convert"));
  session.nav(who, "back");
  await waitFor(() => d.views.some((v) => v.op === "back"));
  for (let i = 1; i <= 6; i++) session.viewRect(who, { x: i, y: 0, w: 700, h: 500 });
  session.viewRect(Symbol("otro"), { x: 99, y: 0, w: 1, h: 1 });
  await new Promise((r) => setTimeout(r, 60));
  const bounds = d.views.filter((v) => v.op === "bounds").map((v) => (v.rect as { x: number }).x);
  assert.deepEqual(bounds, [1, 6], "el primero al momento y el último al vencer la ventana");
  assert.deepEqual(await session.openFolder(who), { ok: true, label: "proyecto" });
  d.ws.close();
});

test("DevTools abiertas: sin capturar (`noPage`); al cerrarlas se vuelve a preparar la pestaña", async () => {
  const { port, bridge, session } = await harness();
  const d = await desktop(port, bridge);
  const who = Symbol("dueño");
  await session.open(who);
  await waitFor(() => d.cmds.filter((c) => c.method === "Network.enable").length === 1);
  d.sendView({ devtools: true });
  await waitFor(() => session.view().devtools === true);
  await assert.rejects(session.take(who, { region: "viewport" }, hooks()), isCode("noPage"));
  d.sendView({ devtools: false });
  await waitFor(() => d.cmds.filter((c) => c.method === "Network.enable").length === 2);
  assert.equal(session.view().devtools, false);
  d.ws.close();
});

test("puente perdido: la vista pasa a `crashed`, el dueño se conserva y abrir sin puente falla sin quedarse dueño", async () => {
  const { port, bridge, session } = await harness();
  const d = await desktop(port, bridge);
  const who = Symbol("dueño");
  await session.open(who);
  assert.equal(session.available(), true);
  d.ws.close();
  await waitFor(() => session.view().state === "crashed");
  assert.equal(session.owner(), who);
  assert.equal(session.available(), false);
  await assert.rejects(session.open(who), isCode("closedDuring"));
  const other = Symbol("otro");
  await session.release(who);
  assert.equal(session.owner(), null);
  await assert.rejects(session.open(other), isCode("closedDuring"));
  assert.equal(session.owner(), null, "sin puente no se queda dueño");
  // El escritorio vuelve con token nuevo: se abre otra vez.
  const d2 = await desktop(port, bridge);
  await session.open(other);
  assert.equal(session.view().state, "open");
  await assert.rejects(session.open(Symbol("tercero")), isCode("otherOwner"));
  d2.ws.close();
});

test("vista que no abre (`crashed`) → `closedDuring` y sin dueño", async () => {
  const { port, bridge, session } = await harness();
  const d = await desktop(port, bridge, { failOpen: true });
  const who = Symbol("dueño");
  await assert.rejects(session.open(who), isCode("closedDuring"));
  assert.equal(session.owner(), null);
  d.ws.close();
});

test("carpeta local: la URL de la barra y el host del nombre nunca llevan el token de `jav-local`", async () => {
  const { port, bridge, session } = await harness();
  const d = await desktop(port, bridge, { url: "jav-local://TOKENSECRETO123/index.html" });
  const who = Symbol("dueño");
  await session.open(who);
  assert.equal(session.view().url, "local/index.html");
  const out = await session.take(who, { region: "viewport" }, hooks());
  assert.equal(out.host, "local");
  assert.ok(!JSON.stringify(session.view()).includes("TOKENSECRETO123"));
  d.sendView({ url: "chrome://settings" });
  await waitFor(() => session.view().url === null);
  await assert.rejects(session.take(who, { region: "viewport" }, hooks()), isCode("notHttp"));
  d.ws.close();
});

// ── Revisión de seguridad de la parte 1 (F4-T5) ──

test("lo elegido se descarta con `Page.frameNavigated` del marco principal aunque la URL no cambie; un marco hijo no", async () => {
  const { port, bridge, session } = await harness();
  const d = await desktop(port, bridge);
  const who = Symbol("dueño");
  await session.open(who);
  await session.pick(who, new AbortController().signal);
  assert.equal(session.view().picked, true);
  // Un iframe que navega no cambia el documento del elemento elegido.
  d.ws.send(JSON.stringify({ t: "evt", method: "Page.frameNavigated", params: { frame: { id: "F2", parentId: "F1", url: "https://example.com/anuncio" } } }));
  // Un objetivo hijo (OOPIF) tampoco: solo cuenta la sesión principal.
  d.ws.send(JSON.stringify({ t: "evt", method: "Page.frameNavigated", sessionId: "OOPIF-1", params: { frame: { id: "F3", url: "https://otro.example/" } } }));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(session.view().picked, true, "marco hijo: sigue elegido");
  // Recarga de la misma URL (el escritorio no manda una `url` distinta): el marco principal navega.
  d.ws.send(JSON.stringify({ t: "evt", method: "Page.frameNavigated", params: { frame: { id: "F1", url: `https://example.com/form?token=${CANARY}` } } }));
  await waitFor(() => session.view().picked === false);
  await assert.rejects(session.take(who, { region: "element" }, hooks()), isCode("convert"), "sin elemento ya no hay región «Elemento»");
  d.ws.close();
});

/** El escritorio falso contesta `clearData` con `cleared` (o nada con `ok: null`). */
function answerClear(d: Desktop, ok: boolean | null) {
  d.ws.on("message", (data, isBinary) => {
    if (isBinary) return;
    const msg = JSON.parse(String(data)) as Record<string, unknown>;
    if (msg.t === "view" && msg.op === "clearData" && ok !== null) d.ws.send(JSON.stringify({ t: "cleared", ok }));
  });
}

test("clearData: cierra la vista, pide al escritorio vaciar la partición y espera su confirmación", async () => {
  const { port, bridge, session } = await harness();
  const d = await desktop(port, bridge);
  answerClear(d, true);
  const who = Symbol("dueño");
  await session.open(who);
  await assert.rejects(session.clearData(Symbol("otro")), isCode("otherOwner"));
  await session.clearData(who);
  const ops = d.views.map((v) => v.op);
  assert.ok(ops.indexOf("close") !== -1 && ops.indexOf("close") < ops.indexOf("clearData"), "primero se cierra, luego se borra");
  assert.equal(session.owner(), null);
  assert.equal(session.view().state, "closed");
  // Sin dueño también (botón de Ajustes con el navegador cerrado).
  await session.clearData(null);
  assert.equal(d.views.filter((v) => v.op === "clearData").length, 2);
  d.ws.close();
});

test("clearData: el escritorio dice que falló, no contesta o no hay puente → `convert` (nunca un «ok» sin borrar)", async () => {
  {
    const { port, bridge, session } = await harness();
    const d = await desktop(port, bridge);
    answerClear(d, false);
    await assert.rejects(session.clearData(null), isCode("convert"), "fallo confirmado");
    d.ws.close();
  }
  {
    const { port, bridge, session } = await harness();
    const d = await desktop(port, bridge);
    answerClear(d, null);
    await assert.rejects(session.clearData(null), isCode("convert"), "sin confirmación en su plazo");
    d.ws.close();
  }
  {
    const { session } = await harness();
    await assert.rejects(session.clearData(null), isCode("convert"), "sin puente");
  }
  {
    // El puente se corta mientras espera la confirmación.
    const { port, bridge, session } = await harness();
    const d = await desktop(port, bridge);
    d.ws.on("message", (data) => {
      const msg = JSON.parse(String(data)) as Record<string, unknown>;
      if (msg.t === "view" && msg.op === "clearData") d.ws.terminate();
    });
    await assert.rejects(session.clearData(null), isCode("convert"), "puente perdido");
  }
});

test("ruta de jerarquía: si la página cambió la jerarquía, se refresca la ruta y no se sube; una ruta que no acaba en el elegido no se usa", async () => {
  const { port, bridge, session } = await harness();
  const d = await desktop(port, bridge);
  const who = Symbol("dueño");
  try {
    await session.open(who);
    formPath = ["body", "main", "form"];
    await session.pick(who, new AbortController().signal);
    assert.deepEqual(session.pickedPath(), ["body", "main", "form"]);
    // La página mete un envoltorio: `levels` de la ruta vieja apuntaría a otro antepasado.
    formPath = ["body", "main", "div", "form"];
    const ancestorCalls = () => d.cmds.filter((c) => c.method === "Runtime.callFunctionOn" && String((c.params as CdpParams).functionDeclaration).includes("p === top"));
    const highlights = () => d.cmds.filter((c) => c.method === "Overlay.highlightNode").length;
    const lit = highlights();
    const label = await session.pickParent(who, 2);
    assert.equal(label, "form · 120×31", "sigue elegido el mismo");
    assert.deepEqual(session.pickedPath(), ["body", "main", "div", "form"], "ruta refrescada");
    // La comprobación va dentro de la misma llamada que sube (con la ruta en bruto que vio la persona).
    assert.deepEqual((ancestorCalls().at(-1)!.params as CdpParams).arguments, [{ value: 2 }, { value: ["body", "main", "form"] }]);
    assert.equal(highlights(), lit, "no se resaltó otro antepasado");
    // Con la ruta refrescada, subir ya vale.
    assert.equal(await session.pickParent(who, 2), "section · 120×31");
    // Una ruta que no acaba en la etiqueta del elegido: solo la etiqueta.
    formPath = ["body", "main", "section"];
    await session.pick(who, new AbortController().signal);
    assert.deepEqual(session.pickedPath(), ["form"]);
  } finally {
    formPath = ["body", "main", `x${CANARY}`, "form"];
    d.ws.close();
  }
});

test("navegador integrado: el elegido queda resaltado, «Elemento padre» sube un nivel y el resaltado se quita antes de capturar", async () => {
  const { port, bridge, session, logs, states } = await harness();
  const d = await desktop(port, bridge);
  const who = Symbol("dueño");
  await session.open(who);
  await assert.rejects(session.pickParent(who), isCode("noPage"), "sin elegido");
  await assert.rejects(session.pickParent(Symbol("otro")), isCode("notOwner"));
  await session.pick(who, new AbortController().signal);
  const highlights = () => d.cmds.filter((c) => c.method === "Overlay.highlightNode").map((c) => (c.params as CdpParams).backendNodeId);
  assert.deepEqual(highlights(), [FORM_ID]);
  assert.deepEqual(session.pickedPath(), ["body", "main", "elemento", "form"], "ruta saneada: solo etiquetas válidas");
  const label = await session.pickParent(who);
  assert.equal(label, "section · 120×31");
  assert.deepEqual(highlights(), [FORM_ID, PARENT_ID]);
  // Un nivel por defecto; `levels` viaja como argumento de la función del mundo aislado.
  const ancestorCalls = () => d.cmds.filter((c) => c.method === "Runtime.callFunctionOn" && String((c.params as CdpParams).functionDeclaration).includes("p === top"));
  // Un nivel por defecto; la ruta en bruto viaja solo de vuelta a la página (nunca al editor ni al registro).
  assert.deepEqual(((ancestorCalls().at(-1)!.params as CdpParams).arguments as unknown[])[0], { value: 1 });
  // La ruta es la del padre (no la del elegido anterior) y acaba en su etiqueta.
  assert.deepEqual(session.pickedPath(), ["body", "section"]);
  for (const bad of [0, -1, 1.5, 33, Number.NaN]) await assert.rejects(session.pickParent(who, bad), isCode("convert"), String(bad));
  await session.pickParent(who, 3);
  assert.deepEqual(((ancestorCalls().at(-1)!.params as CdpParams).arguments as unknown[])[0], { value: 3 });
  assert.ok(!JSON.stringify(session.pickedPath()).includes(CANARY));
  assert.ok(!JSON.stringify([label, logs, states]).includes(CANARY));
  // El padre se busca en el mundo aislado (nunca en el de la página).
  const resolve = d.cmds.find((c) => c.method === "DOM.resolveNode" && (c.params as CdpParams).backendNodeId === FORM_ID && String((c.params as CdpParams).objectGroup).startsWith("jav-pick-"));
  assert.equal((resolve!.params as CdpParams).executionContextId, 7);
  await session.take(who, { region: "element" }, hooks());
  const order = d.cmds.map((c) => c.method);
  const hide = order.indexOf("Overlay.hideHighlight");
  const shot = order.indexOf("Page.captureScreenshot");
  assert.ok(hide >= 0 && shot > hide && hide < order.indexOf("DOMSnapshot.captureSnapshot"), `sin resaltado en el fantasma ni en la captura: ${order.join(",")}`);
  d.ws.close();
});

test("navegador integrado: Esc en la página (`pickEscape`) cancela la elección; carga y fallo de carga llegan al estado", async () => {
  const { port, bridge, session } = await harness();
  const d = await desktop(port, bridge);
  d.ws.removeAllListeners("message");
  d.ws.on("message", (data, isBinary) => {
    if (isBinary) return;
    const msg = JSON.parse(String(data)) as Record<string, unknown>;
    if (msg.t === "view") {
      d.views.push(msg);
      if (msg.op === "open") d.sendView({ state: "open", url: "https://example.com/a?token=x" });
    } else if (msg.t === "cmd") d.ws.send(JSON.stringify({ t: "res", id: msg.id, result: {} }));
  });
  const who = Symbol("dueño");
  await session.open(who);
  assert.equal(session.view().url, "example.com/a");
  assert.equal(session.view().href, null, "una URL con token no queda en el historial");
  const picking = session.pick(who, new AbortController().signal);
  await waitFor(() => d.views.some((v) => v.op === "pick"));
  d.ws.send(JSON.stringify({ t: "pickEscape" }));
  await assert.rejects(picking, isCode("canceled"));
  d.sendView({ loading: true, loadError: null });
  await waitFor(() => session.view().loading === true);
  d.sendView({ loading: false, loadError: "offline" });
  await waitFor(() => session.view().loadError === "offline");
  d.ws.close();
});

test("revisión: si el resaltado no se puede quitar no se captura (ni fantasma ni snapshot)", async () => {
  const { port, bridge, session } = await harness();
  const d = await desktop(port, bridge);
  const who = Symbol("dueño");
  await session.open(who);
  await session.pick(who, new AbortController().signal);
  failHide = true;
  try {
    await assert.rejects(session.take(who, { region: "page" }, hooks()), isCode("convert"));
  } finally {
    failHide = false;
  }
  const order = d.cmds.map((c) => c.method);
  assert.equal(order.includes("Page.captureScreenshot"), false);
  assert.equal(order.includes("DOMSnapshot.captureSnapshot"), false);
  d.ws.close();
});

test("revisión: cancelar la elección manda `pickCancel` al momento aunque la preparación siga colgada", async () => {
  const { port, bridge, session } = await harness();
  const d = await desktop(port, bridge);
  d.ws.removeAllListeners("message");
  // Escritorio que nunca contesta a `DOM.enable` (preparación colgada).
  d.ws.on("message", (data, isBinary) => {
    if (isBinary) return;
    const msg = JSON.parse(String(data)) as Record<string, unknown>;
    if (msg.t === "view") {
      d.views.push(msg);
      if (msg.op === "open") d.sendView({ state: "open", url: "https://example.com/" });
    } else if (msg.t === "cmd" && msg.method !== "DOM.enable") d.ws.send(JSON.stringify({ t: "res", id: msg.id, result: {} }));
  });
  const who = Symbol("dueño");
  await session.open(who);
  const ctrl = new AbortController();
  const picking = session.pick(who, ctrl.signal);
  await waitFor(() => d.views.some((v) => v.op === "pick"));
  ctrl.abort(new CaptureError("canceled"));
  await assert.rejects(picking, isCode("canceled"));
  await waitFor(() => d.views.some((v) => v.op === "pickCancel"), 500);
  d.ws.close();
});

test("recomprobación: elegir, «Elemento padre» y capturar se excluyen; cancelar mientras se resalta no confirma la elección", async () => {
  const { port, bridge, session } = await harness();
  const d = await desktop(port, bridge);
  d.ws.removeAllListeners("message");
  let holdHighlight: (() => void) | null = null;
  d.ws.on("message", (data, isBinary) => {
    if (isBinary) return;
    const msg = JSON.parse(String(data)) as Record<string, unknown>;
    if (msg.t === "view") {
      d.views.push(msg);
      if (msg.op === "open") d.sendView({ state: "open", url: "https://example.com/" });
      return;
    }
    if (msg.t !== "cmd") return;
    d.cmds.push(msg);
    const method = String(msg.method);
    const answer = () => d.ws.send(JSON.stringify({ t: "res", id: msg.id, result: reply(method, (msg.params ?? {}) as CdpParams) === "raw" ? {} : reply(method, (msg.params ?? {}) as CdpParams) }));
    // El resaltado queda colgado hasta soltarlo.
    if (method === "Overlay.highlightNode") holdHighlight = answer;
    else answer();
    if (method === "Overlay.setInspectMode" && (msg.params as CdpParams).mode === "searchForNode") {
      setTimeout(() => d.ws.send(JSON.stringify({ t: "evt", method: "Overlay.inspectNodeRequested", params: { backendNodeId: FORM_ID } })), 5);
    }
  });
  const who = Symbol("dueño");
  await session.open(who);
  const ctrl = new AbortController();
  const picking = session.pick(who, ctrl.signal);
  await waitFor(() => holdHighlight !== null);
  // Mientras se resalta: ni capturar ni subir al padre.
  await assert.rejects(session.take(who, { region: "viewport" }, hooks()), isCode("busy"));
  await assert.rejects(session.pickParent(who), isCode("busy"));
  ctrl.abort(new CaptureError("canceled"));
  holdHighlight!();
  await assert.rejects(picking, isCode("canceled"));
  assert.equal(session.view().picked, false);
  d.ws.close();
});

test("tercera revisión: navegar mientras se resalta no confirma un nodo de la página anterior; un resaltado colgado se cancela", async () => {
  const { port, bridge, session } = await harness();
  const d = await desktop(port, bridge);
  d.ws.removeAllListeners("message");
  let held: (() => void) | null = null;
  d.ws.on("message", (data, isBinary) => {
    if (isBinary) return;
    const msg = JSON.parse(String(data)) as Record<string, unknown>;
    if (msg.t === "view") {
      d.views.push(msg);
      if (msg.op === "open") d.sendView({ state: "open", url: "https://example.com/" });
      return;
    }
    if (msg.t !== "cmd") return;
    d.cmds.push(msg);
    const method = String(msg.method);
    const out = reply(method, (msg.params ?? {}) as CdpParams);
    const answer = () => d.ws.send(JSON.stringify({ t: "res", id: msg.id, result: out === "raw" ? {} : out }));
    if (method === "Overlay.highlightNode") held = answer;
    else answer();
    if (method === "Overlay.setInspectMode" && (msg.params as CdpParams).mode === "searchForNode") {
      setTimeout(() => d.ws.send(JSON.stringify({ t: "evt", method: "Overlay.inspectNodeRequested", params: { backendNodeId: FORM_ID } })), 5);
    }
  });
  const who = Symbol("dueño");
  await session.open(who);
  // 1) Navegación del marco principal mientras se resalta.
  const first = session.pick(who, new AbortController().signal);
  await waitFor(() => held !== null);
  d.ws.send(JSON.stringify({ t: "evt", method: "Page.frameNavigated", params: { frame: { id: "F1" } } }));
  await new Promise((r) => setTimeout(r, 30));
  held!();
  await assert.rejects(first, isCode("canceled"));
  assert.equal(session.view().picked, false);
  // 2) Resaltado que nunca responde: cancelar libera la sesión (capturar ya no da `busy`).
  held = null;
  const ctrl = new AbortController();
  const second = session.pick(who, ctrl.signal);
  await waitFor(() => held !== null);
  ctrl.abort(new CaptureError("canceled"));
  await assert.rejects(second, isCode("canceled"));
  await assert.rejects(session.take(who, { region: "element" }, hooks()), (e: unknown) => e instanceof CaptureError && e.code !== "busy");
  d.ws.close();
});

/** Escritorio falso configurable: `hold` retiene la respuesta de esos métodos (se sueltan con `release`). */
async function heldDesktop(port: number, bridge: DesktopBridge, hold: Set<string>, opts: { clickEarly?: boolean } = {}) {
  const d = await desktop(port, bridge);
  d.ws.removeAllListeners("message");
  const held = new Map<string, Array<() => void>>();
  d.ws.on("message", (data, isBinary) => {
    if (isBinary) return;
    const msg = JSON.parse(String(data)) as Record<string, unknown>;
    if (msg.t === "view") {
      d.views.push(msg);
      if (msg.op === "open") d.sendView({ state: "open", url: "https://example.com/" });
      // Clic antes de que acabe la preparación.
      if (msg.op === "pick" && opts.clickEarly) d.ws.send(JSON.stringify({ t: "picked", backendNodeId: FORM_ID }));
      return;
    }
    if (msg.t !== "cmd") return;
    d.cmds.push(msg);
    const method = String(msg.method);
    const out = reply(method, (msg.params ?? {}) as CdpParams);
    const answer = () => d.ws.send(JSON.stringify({ t: "res", id: msg.id, result: out === "raw" ? {} : out }));
    if (hold.has(method)) held.set(method, [...(held.get(method) ?? []), answer]);
    else answer();
    if (!opts.clickEarly && method === "Overlay.setInspectMode" && (msg.params as CdpParams).mode === "searchForNode") {
      setTimeout(() => d.ws.send(JSON.stringify({ t: "evt", method: "Overlay.inspectNodeRequested", params: { backendNodeId: FORM_ID } })), 5);
    }
  });
  const release = (method: string) => {
    for (const fn of held.get(method) ?? []) fn();
    held.delete(method);
  };
  return { d, held, release };
}

test("cuarta revisión: el plazo sigue vivo tras el clic; un resaltado colgado no deja `take` ocupado", async () => {
  const { port, bridge, session } = await harness({ limits: { pickMs: 60 } });
  const { d } = await heldDesktop(port, bridge, new Set(["Overlay.highlightNode"]));
  const who = Symbol("dueño");
  await session.open(who);
  await assert.rejects(session.pick(who, new AbortController().signal), isCode("canceled"));
  // Libre para capturar; y como el resaltado pudo pintarse, se quita (y se confirma) antes de la captura de pantalla.
  await session.take(who, { region: "viewport" }, hooks()).catch(() => {});
  const order = d.cmds.map((c) => c.method);
  const hide = order.indexOf("Overlay.hideHighlight");
  const shot = order.indexOf("Page.captureScreenshot");
  assert.ok(hide >= 0 && (shot === -1 || hide < shot), order.join(","));
  d.ws.close();
});

test("cuarta revisión: un clic anterior al fin de la preparación seguido de una recarga no confirma el nodo", async () => {
  const { port, bridge, session } = await harness();
  const { d, release } = await heldDesktop(port, bridge, new Set(["Overlay.setInspectMode"]), { clickEarly: true });
  const who = Symbol("dueño");
  await session.open(who);
  const picking = session.pick(who, new AbortController().signal);
  await waitFor(() => d.cmds.some((c) => c.method === "Overlay.setInspectMode"));
  // Recarga de la misma URL antes del acuse de la preparación.
  d.ws.send(JSON.stringify({ t: "evt", method: "Page.frameNavigated", params: { frame: { id: "F1" } } }));
  await new Promise((r) => setTimeout(r, 30));
  release("Overlay.setInspectMode");
  await assert.rejects(picking, isCode("canceled"));
  assert.equal(session.view().picked, false);
  d.ws.close();
});

test("cuarta revisión: «Elemento padre» no confirma tras navegar y su plazo libera la sesión", async () => {
  const { port, bridge, session } = await harness({ limits: { parentMs: 80 } });
  const hold = new Set<string>();
  const { d, release } = await heldDesktop(port, bridge, hold);
  const who = Symbol("dueño");
  await session.open(who);
  await session.pick(who, new AbortController().signal);
  // 1) Navegación mientras se resalta el padre: no se confirma una etiqueta caducada.
  hold.add("Overlay.highlightNode");
  const parent = session.pickParent(who);
  await waitFor(() => d.cmds.filter((c) => c.method === "Overlay.highlightNode").length === 2);
  d.ws.send(JSON.stringify({ t: "evt", method: "Page.frameNavigated", params: { frame: { id: "F1" } } }));
  await new Promise((r) => setTimeout(r, 20));
  release("Overlay.highlightNode");
  await assert.rejects(parent, isCode("canceled"));
  assert.equal(session.view().picked, false);
  // 2) Sin respuesta: el plazo la cancela y capturar ya no da `busy`.
  hold.delete("Overlay.highlightNode");
  await session.pick(who, new AbortController().signal);
  assert.equal(session.view().picked, true);
  hold.add("DOM.resolveNode");
  await assert.rejects(session.pickParent(who), isCode("canceled"));
  hold.delete("DOM.resolveNode");
  release("DOM.resolveNode");
  const out = await session.take(who, { region: "viewport" }, hooks()).then(() => "ok", (e: unknown) => (e instanceof CaptureError ? e.code : "otro"));
  assert.notEqual(out, "busy");
  d.ws.close();
});

test("quinta revisión: «Elemento padre» no confirma si se abren DevTools durante el último paso", async () => {
  const { port, bridge, session } = await harness();
  const hold = new Set<string>();
  const { d, release } = await heldDesktop(port, bridge, hold);
  const who = Symbol("dueño");
  await session.open(who);
  await session.pick(who, new AbortController().signal);
  hold.add("Overlay.highlightNode");
  const parent = session.pickParent(who);
  await waitFor(() => d.cmds.filter((c) => c.method === "Overlay.highlightNode").length === 2);
  d.sendView({ devtools: true });
  await waitFor(() => session.view().devtools === true);
  release("Overlay.highlightNode");
  await assert.rejects(parent, isCode("canceled"));
  d.ws.close();
});

test("quinta revisión: un acuse tardío de quitar el resaltado no borra la obligación de un resaltado posterior", async () => {
  const { port, bridge, session } = await harness();
  const hold = new Set<string>();
  const { d, release } = await heldDesktop(port, bridge, hold);
  const who = Symbol("dueño");
  await session.open(who);
  await session.pick(who, new AbortController().signal);
  // Captura que se cancela con la retirada del resaltado aún sin acuse.
  hold.add("Overlay.hideHighlight");
  const ctrl = new AbortController();
  const first = session.take(who, { region: "viewport" }, hooks(ctrl.signal));
  await waitFor(() => d.cmds.some((c) => c.method === "Overlay.hideHighlight"));
  ctrl.abort(new CaptureError("canceled"));
  await assert.rejects(first);
  // Nueva elección (resalta otra vez) y llega el acuse viejo.
  hold.delete("Overlay.hideHighlight");
  await session.pick(who, new AbortController().signal);
  release("Overlay.hideHighlight");
  await new Promise((r) => setTimeout(r, 20));
  const before = d.cmds.length;
  await session.take(who, { region: "viewport" }, hooks()).catch(() => {});
  const order = d.cmds.slice(before).map((c) => c.method);
  const hide = order.indexOf("Overlay.hideHighlight");
  const shot = order.indexOf("Page.captureScreenshot");
  assert.ok(hide >= 0 && (shot === -1 || hide < shot), order.join(","));
  d.ws.close();
});

test("quinta revisión: cada operación usa su propio grupo de objetos CDP", async () => {
  const { port, bridge, session } = await harness();
  const { d } = await heldDesktop(port, bridge, new Set());
  const who = Symbol("dueño");
  await session.open(who);
  await session.pick(who, new AbortController().signal);
  await session.pickParent(who);
  const groups = new Set(d.cmds.filter((c) => c.method === "DOM.resolveNode").map((c) => String((c.params as CdpParams).objectGroup)));
  assert.ok(groups.size >= 2, [...groups].join(","));
  for (const g of groups) assert.match(g, /^jav-pick-\d+$/);
  d.ws.close();
});

test("revisión final: elegir sale del modo de inspección antes de resaltar; nada lo borra después", async () => {
  const { port, bridge, session } = await harness();
  const { d } = await heldDesktop(port, bridge, new Set());
  const who = Symbol("dueño");
  await session.open(who);
  await session.pick(who, new AbortController().signal);
  await new Promise((r) => setTimeout(r, 20));
  const order = d.cmds.map((c) => `${c.method}${c.method === "Overlay.setInspectMode" ? `:${(c.params as CdpParams).mode}` : ""}`);
  const lastHighlight = order.lastIndexOf("Overlay.highlightNode");
  const none = order.lastIndexOf("Overlay.setInspectMode:none");
  assert.ok(none >= 0 && none < lastHighlight, order.join(","));
  assert.deepEqual(order.slice(lastHighlight + 1).filter((m) => m.startsWith("Overlay.")), [], "nada borra el resaltado al terminar");
  d.ws.close();
});

test("revisión final: una captura cancelada con la salida de inspección pendiente no oculta el resaltado de un padre nuevo", async () => {
  const { port, bridge, session } = await harness();
  const hold = new Set<string>();
  const { d, release } = await heldDesktop(port, bridge, hold);
  const who = Symbol("dueño");
  await session.open(who);
  await session.pick(who, new AbortController().signal);
  hold.add("Overlay.setInspectMode");
  const ctrl = new AbortController();
  const take = session.take(who, { region: "viewport" }, hooks(ctrl.signal));
  await waitFor(() => d.cmds.filter((c) => c.method === "Overlay.setInspectMode").length >= 3);
  ctrl.abort(new CaptureError("canceled"));
  await assert.rejects(take);
  hold.delete("Overlay.setInspectMode");
  await session.pickParent(who);
  const before = d.cmds.length;
  release("Overlay.setInspectMode");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(d.cmds.slice(before).some((c) => c.method === "Overlay.hideHighlight"), false, "la captura cancelada no manda hideHighlight");
  d.ws.close();
});

test("revisión final: DevTools abiertas y cerradas antes del acuse invalidan «Elemento padre»", async () => {
  const { port, bridge, session } = await harness();
  const hold = new Set<string>();
  const { d, release } = await heldDesktop(port, bridge, hold);
  const who = Symbol("dueño");
  await session.open(who);
  await session.pick(who, new AbortController().signal);
  hold.add("Overlay.highlightNode");
  const parent = session.pickParent(who);
  await waitFor(() => d.cmds.filter((c) => c.method === "Overlay.highlightNode").length === 2);
  d.sendView({ devtools: true });
  await waitFor(() => session.view().devtools === true);
  d.sendView({ devtools: false });
  await waitFor(() => session.view().devtools === false);
  release("Overlay.highlightNode");
  await assert.rejects(parent, isCode("canceled"));
  d.ws.close();
});

test("puntero nativo: hover y bloqueo del botón, miga exacta del artículo y fantasma con la caja elegida", async () => {
  const { port, bridge, session } = await harness();
  const d = await desktop(port, bridge, { pointer: true });
  const who = Symbol("dueño");
  await session.open(who);
  const pick = session.pick(who, new AbortController().signal);
  await waitFor(() => d.views.some(v => v.op === "pick"));
  const point = (phase: string) => d.ws.send(JSON.stringify({ t: "pointer", phase, x: 40.25, y: 60.75 }));
  point("hover");
  await waitFor(() => session.view().hoverLabel === "button · 120×31");
  assert.equal(session.view().picked, false);
  assert.deepEqual((d.cmds.find(c => c.method === "Runtime.callFunctionOn" && String((c.params as CdpParams).functionDeclaration).includes("elementFromPoint"))?.params as CdpParams).arguments, [{ value: 40 }, { value: 61 }]);
  const hoverKey = session.view().hoverKey;
  point("lock");
  assert.equal(await pick, "button · 120×31");
  assert.deepEqual(session.pickedPath(), ["body", "article", "button", "svg (icono)", "path (trazo)"]);
  assert.equal(d.cmds.filter(c => c.method === "Page.createIsolatedWorld").length, 1);
  const [body, article, button] = session.pickedKeys!();
  assert.ok(article && button && body);
  assert.equal(hoverKey, button);
  assert.match(await session.inspectBody!(who), /^body/);
  assert.equal(session.pickedKeys!().at(-1), session.view().inspection!.keys.at(-1));
  assert.equal(session.view().inspection!.path.at(-1),"path (trazo)");
  assert.equal(await session.pickParent(who, 1, body), "body · 120×31");
  assert.equal(await session.pickParent(who, 1, article), "article · 120×31");
  assert.deepEqual(session.pickedKeys!().slice(0,3), [body, article, button]);
  assert.equal(session.view().inspection?.activeKey, article);
  await assert.rejects(session.take(who, { region: "element", targetKey: button }, hooks()), isCode("canceled"));
  await session.take(who, { region: "element", targetKey: article }, hooks());
  const shot = d.cmds.find(c => c.method === "Page.captureScreenshot");
  assert.deepEqual((shot?.params as CdpParams).clip, { x: 15, y: 30, width: 120, height: 31, scale: 1 });
  d.ws.close();
});

test("el clic fija lo que está bajo el puntero aunque el hover no lo alcanzara; un hit vacío limpia la vista y permite reintentar", async () => {
  let hit: number | null = 7;
  const { port, bridge, session } = await harness();
  const d = await desktop(port, bridge, { pointer: true, hit: () => hit });
  const who = Symbol();
  await session.open(who);
  const picking = session.pick(who, new AbortController().signal);
  const point = (phase: string) => d.ws.send(JSON.stringify({ t: "pointer", phase, x: 20, y: 40 }));
  await waitFor(() => d.views.some(v => v.op === "pick"));
  point("hover");
  await waitFor(() => session.view().hoverLabel?.startsWith("button") === true);
  hit = null;
  point("hover");
  await waitFor(() => session.view().hoverLabel === undefined);
  assert.ok(d.cmds.some(c => c.method === "Overlay.hideHighlight"));
  assert.equal(session.view().picked, false);
  // El resaltado sigue vacío y la página cambió bajo el puntero: un solo clic basta.
  hit = 5;
  point("lock");
  assert.match(await picking, /^article/);
  d.ws.close();
});

test("con zoom del viewport se usa el inspector de Chromium y se libera la trampa del puntero", async () => {
  const { port, bridge, session } = await harness();
  const d = await desktop(port, bridge, { pointer: true, zoom: 1.25 });
  const who = Symbol();
  await session.open(who);
  assert.match(await session.pick(who, new AbortController().signal), /^article/);
  const modes = d.views.filter(v => v.op === "pick").map(v => v.nativePointer === true);
  assert.deepEqual(modes, [true, false]);
  assert.deepEqual(session.pickedKeys!(), []);
  d.ws.close();
});

test("la intención invalida la guarda antes de DNS y descarta el estado tardío de una petición anterior", async () => {
  let resume!: (addresses: string[]) => void;
  const { port, bridge, session } = await harness({ lookup: () => new Promise(resolve => { resume = resolve; }), limits: { lookupMs: 3000 } });
  const d = await desktop(port, bridge);
  const who = Symbol();
  await session.open(who);
  d.sendView({ navigation: { generation: 1, phase: "committed" }, requestId: 0 });
  await waitFor(() => session.view().readiness?.phase === "ready");
  const check = session.captureGuard!(who);
  const first = session.navigate(who, "https://example.test/siguiente");
  assert.throws(check, isCode("canceled"));
  assert.equal(session.view().readiness?.phase, "loading");
  assert.equal(session.view().url, "example.test/siguiente");
  session.nav(who, "stop");
  resume(["93.184.216.34"]);
  await assert.rejects(first, isCode("canceled"));
  await waitFor(() => d.views.some(op => op.op === "stop"));
  d.sendView({ navigation: { generation: 1, phase: "committed" }, requestId: 0 });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(session.view().readiness?.phase, "stopped");
  assert.equal(session.view().readiness?.usable, false);
  assert.throws(() => session.captureGuard!(who), isCode("noPage"));
  d.ws.close();
});

test("tras un rechazo de política una navegación nueva de la página sustituye el destino de reintento", async () => {
  const { port, bridge, session } = await harness();
  const d = await desktop(port, bridge);
  const who = Symbol();
  await session.open(who);
  d.sendView({ navigation: { generation: 1, phase: "committed" }, requestId: 0 });
  await waitFor(() => session.view().readiness?.phase === "ready");
  const denied = await session.navigate(who, "http://127.0.0.1:4573/prohibido");
  assert.equal(denied.ok, false);
  assert.equal(session.view().readiness?.reason, "jav"); // la vista dice que es Jav, no «política de red»
  assert.throws(() => session.nav(who, "reload"), isCode("noPage"));
  d.sendView({ navigation: { generation: 1, phase: "committed" } });
  d.sendView({ url: "https://example.com/nueva", navigation: { generation: 2, phase: "committed" } });
  await waitFor(() => session.view().readiness?.phase === "ready");
  assert.equal(session.view().url, "example.com/nueva");
  assert.equal(session.view().blocked, undefined);
  session.nav(who, "reload");
  await waitFor(() => d.views.some(message => message.op === "reload"));
  assert.equal(d.views.some(message => message.op === "navigate"), false);
  d.ws.close();
});

test("la captura conserva la generación durante cambios de geometría y Stop conserva una selección vigente", async () => {
  const { port, bridge, session } = await harness();
  let shape = "1";
  const d = await desktop(port, bridge, { sampleShape: () => shape });
  const who = Symbol();
  await session.open(who);
  d.sendView({ navigation: { generation: 1, phase: "committed" }, requestId: 0 });
  await waitFor(() => session.view().readiness?.phase === "ready");
  const check = session.captureGuard!(who);
  shape = "2";
  const result = await session.take(who, { region: "page" }, hooks());
  assert.ok(result.tree);
  check();
  await session.pick(who, new AbortController().signal);
  const path = session.pickedPath();
  await session.device(who, "mobile");
  await waitFor(() => session.view().readiness?.phase === "settling" && session.view().readiness?.usable === true);
  session.nav(who, "stop");
  assert.equal(session.view().readiness?.phase, "stopped");
  assert.equal(session.view().picked, true);
  assert.deepEqual(session.pickedPath(), path);
  assert.throws(check, isCode("canceled"), "el cambio real de dispositivo invalida la generación anterior");
  d.ws.close();
});

test("la ruta conserva la hoja SVG y las claves solo sirven hasta el reemplazo o Escape", async () => {
  let detached = false;
  const { port, bridge, session } = await harness();
  const d = await desktop(port, bridge, { pointer:true, detached:() => detached });
  const who = Symbol();
  await session.open(who);
  const pending = session.pick(who, new AbortController().signal);
  await waitFor(() => d.views.some(v => v.op === "pick"));
  d.ws.send(JSON.stringify({t:"pointer",phase:"hover",x:30,y:30}));
  await waitFor(() => !!session.view().inspection);
  const projected = session.view().inspection!;
  assert.equal(projected.path.at(-1), "path (trazo)");
  assert.equal(projected.activeKey, projected.keys[2]);
  const pathKey = projected.keys.at(-1)!;
  assert.match(await session.pickParent(who,1,pathKey), /^path/);
  assert.match(await pending, /^path/);
  assert.equal(session.view().inspection?.activeKey, pathKey);
  await waitFor(() => d.views.some(v => v.op === "pickLocked"));
  detached = true;
  await assert.rejects(session.validateSelection!(who,pathKey), isCode("canceled"));
  assert.equal(session.view().inspectionEnd, "changed");
  assert.equal(session.view().picked,false);
  detached = false;
  await session.inspectBody!(who);
  const body = session.view().inspection!.activeKey;
  const [child] = await session.inspectChildren!(who,body);
  assert.equal(child?.label, "article");
  assert.match(await session.pickParent(who,1,child!.key), /^article/);
  let canceled = false;
  const releaseEscape = session.onTakeEscape!(who, () => { canceled = true; });
  d.ws.send(JSON.stringify({t:"pickEscape"}));
  await waitFor(() => canceled);
  assert.equal(session.view().picked, true, "Escape cancela primero la importación y conserva la selección");
  releaseEscape();
  await assert.rejects(session.pickParent(who,1,pathKey), isCode("canceled"));
  d.ws.send(JSON.stringify({t:"pickEscape"}));
  await waitFor(() => session.view().inspectionEnd === "escape");
  assert.equal(session.view().picked,false);
  d.ws.close();
});

test("cancelar una captura con selección libera la siguiente aunque el resaltado no responda", async () => {
  const { port, bridge, session } = await harness();
  const unanswered = new Set<string>();
  const d = await desktop(port, bridge, { pointer: true, unanswered });
  try {
    const who = Symbol();
    await session.open(who);
    await session.inspectBody!(who);
    unanswered.add("Overlay.hideHighlight");
    unanswered.add("Overlay.highlightNode");
    const start = d.cmds.length;
    const ctrl = new AbortController();
    const first = session.take(who, { region: "viewport" }, hooks(ctrl.signal));
    await waitFor(() => d.cmds.slice(start).some(c => c.method === "Overlay.hideHighlight"));
    ctrl.abort(new CaptureError("canceled"));
    let settled = false;
    const canceled = assert.rejects(first, isCode("canceled")).then(() => { settled = true; });
    await waitFor(() => settled);
    await canceled;
    await waitFor(() => d.cmds.slice(start).some(c => c.method === "Overlay.highlightNode"));
    unanswered.delete("Overlay.hideHighlight");
    const retry = d.cmds.length;
    assert.ok((await session.take(who, { region: "viewport" }, hooks())).tree);
    const methods = d.cmds.slice(retry).map(c => c.method);
    assert.ok(methods.indexOf("Overlay.hideHighlight") >= 0 && methods.indexOf("Overlay.hideHighlight") < methods.indexOf("Page.captureScreenshot"));
  } finally { d.ws.close(); }
});

test("la etiqueta mide el borde CSS sin giro y conserva por separado la caja visual transformada", () => {
  const rect = { x: 19, y: 31, width: 42, height: 108 };
  const css = { width:"100px", height:"30px", boxSizing:"content-box", paddingLeft:"3px", paddingRight:"3px", borderLeftWidth:"1px", borderRightWidth:"1px", paddingTop:"5px", paddingBottom:"5px", borderTopWidth:"1px", borderBottomWidth:"1px" };
  const read = () => Array.from(runInNewContext("(" + INSPECTION_BOX + ").call({})", { Element:{prototype:{getBoundingClientRect:() => rect}}, getComputedStyle:() => css }) as number[]);
  assert.deepEqual(read(),[19,31,42,108,108,42]);
  css.boxSizing = "border-box";
  assert.deepEqual(read(),[19,31,42,108,100,30]);
});

test("el marco opaco solo entrega el host; navegar ese marco invalida sus claves", async () => {
  const {port,bridge,session} = await harness();
  const d = await desktop(port,bridge,{pointer:true,iframe:true});
  const who = Symbol();
  await session.open(who);
  const picking = session.pick(who,new AbortController().signal);
  await waitFor(() => d.views.some(v => v.op === "pick"));
  const send = (phase:string) => d.ws.send(JSON.stringify({t:"pointer",phase,x:30,y:25}));
  send("hover");
  await waitFor(() => !!session.view().inspection);
  const hovered = session.view().inspection!;
  assert.equal(hovered.path.at(-1),"iframe (marco)");
  assert.ok(!JSON.stringify(hovered).includes(CANARY));
  send("leave");
  await waitFor(() => d.cmds.some(c => c.method === "Overlay.hideHighlight"));
  assert.equal(session.view().inspection?.activeKey,hovered.activeKey);
  await session.pickParent(who,1,hovered.activeKey);
  await picking;
  d.ws.send(JSON.stringify({t:"evt",method:"Page.frameNavigated",params:{frame:{id:"other-child",parentId:"root"}}}));
  d.ws.send(JSON.stringify({t:"evt",method:"Page.frameNavigated",params:{frame:{id:"child",parentId:"root"}}}));
  await waitFor(() => session.view().inspectionEnd === "changed");
  assert.equal(session.view().picked,false);
  d.ws.close();
});

test("una ruta profunda fija Body, vuelve a la hoja y baja a un hijo aunque cambie el corte", async () => {
  const deep = deepDom();
  let x = 2;
  const {port,bridge,session} = await harness();
  const d = await desktop(port,bridge,{pointer:true,deep,hit:()=>82,movingBox:()=>++x});
  const who = Symbol();
  await session.open(who);
  const picking = session.pick(who,new AbortController().signal);
  await waitFor(() => d.views.some(v => v.op === "pick"));
  const point = (phase: string) => d.ws.send(JSON.stringify({t:"pointer",phase,x:20,y:30}));
  point("hover");
  await waitFor(() => !!session.view().inspection);
  point("lock");
  await picking;
  const first = session.view().inspection!;
  assert.equal(first.path.length,DESKTOP_CAPTURE_LIMITS.pathDepth);
  assert.deepEqual(first.path.slice(0,2), ["html","body"]);
  assert.equal(first.omittedAfter,1);
  await session.inspectBody!(who);
  assert.equal(session.view().inspection?.activeKey,first.keys[1]);
  await session.pickParent(who,1,first.activeKey);
  const [child] = await session.inspectChildren!(who,first.activeKey);
  await session.pickParent(who,1,child!.key);
  const extended = session.view().inspection!;
  assert.equal(extended.keys.at(-2),first.activeKey);
  assert.equal(extended.activeKey,child!.key);
  assert.equal(extended.path.length,DESKTOP_CAPTURE_LIMITS.pathDepth);
  await session.inspectBody!(who);
  await session.pickParent(who,1,child!.key);
  // Conserva el largo, los ids visibles, los anclajes y el contador inicial, pero cambia la rama y el mundo.
  const oldPath = deep.path(83);
  deep.reparent();
  deep.changeWorld();
  const newPath = deep.path(83);
  assert.deepEqual(Array.from(oldPath, n => n.id), Array.from(newPath, n => n.id));
  assert.equal(oldPath.lineage, newPath.lineage, "dos mundos pueden repetir el contador para ramas distintas");
  assert.notEqual(oldPath.scope, newPath.scope);
  await assert.rejects(session.validateSelection!(who,child!.key), isCode("canceled"));
  const prior = d.views.filter(v=>v.op === "pickCancel").length;
  d.ws.send(JSON.stringify({t:"pickEscape"}));
  await waitFor(() => d.views.filter(v=>v.op === "pickCancel").length > prior);
  d.ws.close();
});
