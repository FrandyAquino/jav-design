import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { MAX_PRESENCE_ENTRIES } from "../../../src/core/editorProtocol.ts";
import { confirmSiteRevision, connect, onAgentError, requestHistory, sendOps, sendToAgent, uploadAttachment } from "../../../src/editor/services/net.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { dismissDocNotice, useDocNotice } from "../../../src/editor/state/docNotice.ts";

/** WebSocket falso: guarda lo enviado y deja inyectar mensajes del servidor. */
class FakeSocket {
  static readonly OPEN = 1;
  static last: FakeSocket | null = null;
  readyState = FakeSocket.OPEN;
  sent: unknown[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.last = this;
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {}
  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

const g = globalThis as Record<string, unknown>;
const saved = { WebSocket: g.WebSocket, location: g.location, fetch: g.fetch };
let dispose: () => void;

const doc = {
  version: 2,
  name: "Prueba",
  variables: {},
  pages: [
    { id: "page-1", name: "Página 1", children: [{ id: "a", type: "rect", x: 0, y: 0, width: 10, height: 10 }] },
    { id: "page-2", name: "Página 2", children: [] },
  ],
} as unknown as JavDocument;

function socket(): FakeSocket {
  assert.ok(FakeSocket.last);
  return FakeSocket.last;
}

function openDocument() {
  dispose = connect();
  socket().onopen?.();
  socket().receive({ type: "doc", id: "d1", page: "page-1", doc, documents: [] });
  socket().sent.length = 0;
}

beforeEach(() => {
  g.WebSocket = FakeSocket;
  g.location = { protocol: "http:", host: "localhost:5173" };
  openDocument();
});

afterEach(() => {
  dispose();
  Object.assign(g, saved);
});

test("dos sesiones Jav Agent conservan sus frames, se renuevan y vencen por separado", (t) => {
  dispose();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  openDocument();
  const first = "00000000-0000-4000-8000-000000000001";
  const second = "00000000-0000-4000-8000-000000000002";
  function read(agent: string, sessionId: string | undefined, frameId: string, docId = "d1") {
    const entry = { agent, sessionId, action: "Mirando", docId, nodeIds: [frameId], frameId, expiresAt: Date.now() + 8000 };
    socket().receive({ type: "presence", entry });
  }
  const frames = () => Object.values(useEditor.getState().presence).map(p => p.frameId).sort();
  read("Jav Agent", first, "a");
  t.mock.timers.tick(1000);
  read("Jav Agent", second, "b");
  assert.deepEqual(frames(), ["a", "b"]);
  const slots = () => Object.values(useEditor.getState().presence).map(p => p.slot);
  assert.deepEqual(slots(), [1, 2]);
  read("Jav Agent", second, "x", "otro");
  t.mock.timers.tick(7000);
  assert.deepEqual(frames(), ["b"], "la primera sesión vence aun sin nuevos mensajes");
  read("Jav Agent", second, "c");
  t.mock.timers.tick(1000);
  assert.deepEqual(frames(), ["c"]);
  assert.deepEqual(slots(), [2], "el identificador visible no salta al caducar el vecino");
  read("Jav Agent", undefined, "legado");
  read("Jav Agent", undefined, "legado-2");
  assert.deepEqual(frames(), ["c", "legado-2"]);
  socket().receive({ type: "doc", id: "d2", doc, documents: [] });
  assert.deepEqual(frames(), []);
  read("Jav Agent", second, "b", "d2");
  socket().onclose?.();
  assert.deepEqual(frames(), []);
});

test("la presencia antigua sigue acotada cuando el servidor no aplica el cupo", () => {
  for (let i = 0; i <= MAX_PRESENCE_ENTRIES; i++) {
    socket().receive({ type: "presence", entry: { agent: String(i), action: "Mirando", docId: "d1", nodeIds: [] } });
  }
  const entries = Object.values(useEditor.getState().presence);
  assert.equal(entries.length, MAX_PRESENCE_ENTRIES);
  assert.ok(entries.some(e => e.agent === "0"));
});

test("el socket conserva solo un identificador nativo válido de la ventana", () => {
  const id = "11111111-2222-3333-4444-555555555555";
  for (const [search, suffix] of [[`?nativeRenderer=${id}`, `?nativeRenderer=${id}`], ["?nativeRenderer=../otro", ""], ["", ""]]) {
    dispose();
    g.location = { protocol: "http:", host: "localhost:5173", search };
    dispose = connect();
    assert.equal(socket().url, `ws://localhost:5173/ws${suffix}`);
  }
});

test("un mensaje page cambia pageId y limpia selección, hover, edición y parches", () => {
  useEditor.setState({ selection: ["a"], hover: "a", editingText: "a", patches: { a: { x: 5 } } });
  socket().receive({ type: "page", id: "d1", page: "page-2" });
  const s = useEditor.getState();
  assert.equal(s.pageId, "page-2");
  assert.deepEqual(s.selection, []);
  assert.equal(s.hover, null);
  assert.equal(s.editingText, null);
  assert.deepEqual(s.patches, {});
});

test("un mensaje page de otro documento no cambia nada", () => {
  useEditor.setState({ selection: ["a"] });
  socket().receive({ type: "page", id: "otro", page: "page-2" });
  assert.equal(useEditor.getState().pageId, "page-1");
  assert.deepEqual(useEditor.getState().selection, ["a"]);
});

test("doc con otra página activa también cambia de página", () => {
  useEditor.setState({ selection: ["a"] });
  socket().receive({ type: "doc", id: "d1", page: "page-2", doc, documents: [] });
  assert.equal(useEditor.getState().pageId, "page-2");
  assert.deepEqual(useEditor.getState().selection, []);
});

test("sendOps incluye el documento y la página activos", () => {
  socket().receive({ type: "page", id: "d1", page: "page-2" });
  sendOps([{ op: "delete", id: "a" }], "borrar");
  assert.deepEqual(socket().sent.at(-1), { type: "ops", ops: [{ op: "delete", id: "a" }], intent: "borrar", docId: "d1", page: "page-2" });
});

test("setPage cambia la vista al momento y avisa al servidor", () => {
  useEditor.getState().setPage("page-2");
  assert.equal(useEditor.getState().pageId, "page-2");
  assert.deepEqual(socket().sent.at(-1), { type: "page", id: "page-2", docId: "d1" });
});

test("uploadAttachment da el error del servidor en español", async () => {
  g.fetch = async () => new Response(JSON.stringify({ ok: false, error: "la imagen no es compatible; usa PNG, JPG, WebP o GIF" }), { status: 415 });
  await assert.rejects(uploadAttachment(new Blob(["x"], { type: "image/png" }), "foto.png", "upload"), {
    message: "No se pudo adjuntar «foto.png»: la imagen no es compatible; usa PNG, JPG, WebP o GIF",
  });
});

test("un doc con la página vieja no deshace un setPage sin confirmar; tras el eco vuelve a mandar el servidor", () => {
  useEditor.getState().setPage("page-2");
  useEditor.setState({ selection: ["b"] });
  socket().receive({ type: "doc", id: "d1", page: "page-1", doc, documents: [] });
  assert.equal(useEditor.getState().pageId, "page-2");
  assert.deepEqual(useEditor.getState().selection, ["b"]);
  socket().receive({ type: "page", id: "d1", page: "page-2" });
  socket().receive({ type: "doc", id: "d1", page: "page-1", doc, documents: [] });
  assert.equal(useEditor.getState().pageId, "page-1");
});

test("el setPage pendiente caduca a los 2 s o con un error", () => {
  const realNow = Date.now;
  try {
    useEditor.getState().setPage("page-2");
    const t = realNow();
    Date.now = () => t + 2500;
    socket().receive({ type: "doc", id: "d1", page: "page-1", doc, documents: [] });
    assert.equal(useEditor.getState().pageId, "page-1");
  } finally {
    Date.now = realNow;
  }
  useEditor.getState().setPage("page-2");
  // Un error ajeno (p. ej. el aviso de un envío al agente) no suelta la página pendiente.
  socket().receive({ type: "error", message: "adjuntos inválidos" });
  socket().receive({ type: "doc", id: "d1", page: "page-1", doc, documents: [] });
  assert.equal(useEditor.getState().pageId, "page-2");
  socket().receive({ type: "error", message: 'página "page-2" no existe; usa el id o el nombre que da jav_get_state' });
  socket().receive({ type: "doc", id: "d1", page: "page-1", doc, documents: [] });
  assert.equal(useEditor.getState().pageId, "page-1");
});

test("agent:error llega a quien escucha con el ref del envío", () => {
  const seen: string[] = [];
  const off = onAgentError((ref, message) => seen.push(`${ref}:${message}`));
  const ref = sendToAgent({
    threadId: null,
    provider: "claude",
    settings: {} as never,
    prompt: "hola",
    role: "ui",
    review: 0,
    withSelection: false,
  });
  assert.equal((socket().sent.at(-1) as { ref: string }).ref, ref);
  socket().receive({ type: "agent:error", ref, message: "adjuntos inválidos" });
  off();
  socket().receive({ type: "agent:error", ref, message: "otra" });
  assert.deepEqual(seen, [`${ref}:adjuntos inválidos`]);
});

test("uploadAttachment manda el MIME detectado aunque el Blob no traiga tipo", async () => {
  const sent: string[] = [];
  g.fetch = async (_url: string, init: RequestInit) => {
    sent.push(new Headers(init.headers).get("content-type") ?? "");
    return new Response(JSON.stringify({ ok: true, attachment: { id: "x" } }), { status: 200 });
  };
  // PNG 1×1 mínimo: firma + IHDR.
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
  await uploadAttachment(new Blob([png]), "a.png");
  await uploadAttachment(new Blob(["x"]), "b.webp", "upload", "webp");
  assert.deepEqual(sent, ["image/png", "image/webp"]);
});

test("inserción de deck lleva documento y página capturados aunque cambie la vista", () => {
  const target = { docId: "destino", page: "pagina-destino" };
  sendOps([{ op: "insert", node: { type: "frame", width: 1280, height: 720 } }], "Insertar plantilla", undefined, target);
  const sent = socket().sent.at(-1) as Record<string, unknown>;
  assert.equal(sent.docId, "destino");
  assert.equal(sent.page, "pagina-destino");
});

test("la descarga conserva la secuencia visible y detecta una edición aún sin eco", async () => {
  socket().receive({ type: "doc", id: "d1", revision: 3, doc, documents: [] });
  const pending = confirmSiteRevision("d1");
  const { ref } = socket().sent.at(-1) as { ref: string };
  socket().receive({ type: "doc:confirmed", ok: true, ref, revision: "head-3", sequence: 3 });
  const receipt = await pending;
  assert.equal(receipt.revision, "head-3");
  receipt.assertCurrent();
  sendOps([{ op: "delete", id: "a" }]);
  assert.throws(receipt.assertCurrent, /cambios sin confirmar/);
});

test("una lectura de historial conserva el recibo y una restauración lo invalida al enviarla", async () => {
  socket().receive({ type: "doc", id: "d1", revision: 4, doc, documents: [] });
  const lastRef = () => (socket().sent.at(-1) as { ref: string }).ref;
  const pending = confirmSiteRevision("d1");
  socket().receive({ type: "doc:confirmed", ok: true, ref: lastRef(), revision: "head-4", sequence: 4 });
  const receipt = await pending;
  const read = requestHistory({ action: "view", id: "d1" });
  receipt.assertCurrent();
  socket().receive({ type: "history:result", ok: true, ref: lastRef() });
  await read;
  const restore = requestHistory({ action: "restore", id: "d1", revision: "head-4" });
  assert.throws(receipt.assertCurrent, /cambios sin confirmar/);
  socket().receive({ type: "history:result", ok: false, ref: lastRef() });
  await restore;
});

test("las sesiones antiguas y modernas homónimas se distinguen en ambos órdenes", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  for (const order of [[id, undefined], [undefined, id]]) {
    useEditor.setState({ presence: {} });
    for (const sessionId of [...order, ...order]) socket().receive({
      type: "presence", entry: { agent: "Jav Agent", sessionId, action: "Mirando", docId: "d1", nodeIds: [] },
    });
    assert.deepEqual(Object.values(useEditor.getState().presence).map(p => p.slot), [1, 2]);
  }
});

test("un fin tardío no reemplaza otra captura, un cambio de documento ni una escritura", t => {
  dispose();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  openDocument();
  const scan = (id: string, phase: string) => socket().receive({ type: "presence", entry: {
    agent: "A", docId: "d1", frameId: id, nodeIds: [id], action: "Capturando", reading: phase === "start",
    scan: { id, phase, method: "screenshot" }, expiresAt: Date.now() + 125000,
  } });
  const entries = () => Object.values(useEditor.getState().presence);
  scan("a", "start"); scan("b", "start");
  assert.equal(entries().length, 2);
  t.mock.timers.tick(20000);
  scan("a", "done");
  assert.deepEqual(entries().map(p => p.frameId), ["b"]);
  assert.ok(entries()[0]!.reading);
  scan("b", "done");
  assert.equal(entries()[0]!.reading, false);
  t.mock.timers.tick(1500);
  assert.equal(entries().length, 0);
  scan("a", "start");
  socket().receive({type:"presence",entry:{agent:"A",action:"Diseñando",docId:"d1",nodeIds:["x"]}});
  scan("a", "error");
  assert.deepEqual(entries().map(p => p.action), ["Diseñando"]);
  scan("b", "start");
  for (const id of ["d2","d1"]) socket().receive({ type: "doc", id, doc, documents: [] });
  scan("b", "done");
  assert.equal(entries().length, 0);
  scan("c", "start");
  t.mock.timers.tick(125000);
  assert.equal(entries().length, 0);
});

test("el fallo de una lectura larga se comunica si ya caducó la acción posterior", t => {
  dispose();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  openDocument();
  const scan = (id: string, phase: string) => socket().receive({ type: "presence", entry: {
    agent: "A", docId: "d1", nodeIds: [], action: phase, scan: { id, phase, method: "screenshot" }, expiresAt: Date.now() + 125000,
  } });
  scan("a", "start"); scan("b", "start"); scan("b", "done");
  t.mock.timers.tick(2000);
  scan("a", "error");
  assert.deepEqual(Object.values(useEditor.getState().presence).map(p => p.scan?.phase), ["error"]);
});

test("la ráfaga conserva la secuencia, agrupa el dibujo y pide un solo snapshot al detectar un hueco", () => {
  const original = useEditor.getState();
  const frames = new Map<number, () => void>();
  const old = { requestAnimationFrame: g.requestAnimationFrame, cancelAnimationFrame: g.cancelAnimationFrame };
  g.requestAnimationFrame = (fn: () => void) => { frames.set(1, fn); return 1; };
  g.cancelAnimationFrame = (n: number) => frames.delete(n);
  const session = crypto.randomUUID();
  const sync = { type:"timeline:sync",docId:"d1",session,omitted:0,active:[],events:[] };
  const push = (seq:number, key:string=session) => socket().receive({ type:"timeline:event",session:key,docId:"d1",
    event:{seq,at:100,participant:"a",agent:"Agente",kind:"read",phase:"done",targets:["a"]} });
  try {
    socket().receive(sync);
    let updates = 0;
    const stop = useEditor.subscribe((s,p) => { if (s.timeline !== p.timeline) updates++; });
    for(let i=1;i<=25;i++) { push(i); push(i); }
    push(26,"otra-sesión");
    socket().receive(sync); // El snapshot anterior no debe descartar la ráfaga pendiente.
    assert.equal(updates,0);
    frames.get(1)!();
    assert.equal(updates,1);
    assert.equal(useEditor.getState().timeline?.events.length,25);
    push(27); push(28);
    assert.equal(socket().sent.filter(m=>(m as {type:string}).type==="doc:resync").length,1);
    frames.get(1)!();
    assert.ok(useEditor.getState().timeline?.gap);
    socket().receive({type:"doc",id:"d1",doc,documents:[],revision:2});
    socket().receive({...sync,omitted:28});
    push(29);
    socket().receive({type:"doc",id:"d2",doc,documents:[],revision:3});
    assert.equal(frames.size,0);
    assert.equal(useEditor.getState().timeline,null);
    stop();
  } finally {
    Object.assign(g,old);
    useEditor.setState(original, true);
  }
});

test("restaurar una lectura no cambia la selección y su cierre no depende del texto visible", () => {
  const original=useEditor.getState();
  const session=crypto.randomUUID(), id=crypto.randomUUID();
  const pending={agent:"Agente",docId:"d1",action:"Mirando",nodeIds:["a"],reading:true,expiresAt:Date.now()+120000,
    scan:{id,method:"getNodes",phase:"start"}};
  try {
    socket().receive({type:"doc",id:"d1",doc,documents:[],activitySession:session});
    useEditor.setState({selection:["a"]});
    socket().receive({type:"timeline:sync",session,docId:"d1",events:[],omitted:0,active:[pending]});
    assert.ok(Object.values(useEditor.getState().presence)[0].reading);
    socket().receive({type:"presence",entry:{...pending,agent:"O'Neil · Diseñador",scan:{...pending.scan,phase:"done"}}});
    socket().receive({type:"timeline:sync",session:crypto.randomUUID(),docId:"d1",events:[],omitted:0,active:[pending]});
    assert.ok(Object.values(useEditor.getState().presence).every(p=>!p.reading));
    assert.deepEqual(useEditor.getState().selection,["a"]);
  } finally { useEditor.setState(original,true); }
});

test("#24: doc:notice queda como aviso persistente (no el error de 6 s) y cerrarlo lo descarta también al reconectar", async () => {
  useEditor.setState({ error: null });
  const roto = { kind: "unreadable", id: "roto", cause: "json" };
  socket().receive({ type: "doc:notice", ...roto });
  assert.deepEqual(useDocNotice.getState().notices, [roto]);
  assert.equal(useEditor.getState().error, null, "no usa el aviso rojo que caduca y queda bajo Inicio");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(useDocNotice.getState().notices.length, 1, "no caduca solo");
  socket().receive({ type: "doc:notice", ...roto });
  assert.equal(useDocNotice.getState().notices.length, 1, "repetido no se duplica");
  dismissDocNotice("unreadable:roto");
  assert.deepEqual(useDocNotice.getState().notices, []);
  socket().receive({ type: "doc:notice", ...roto });
  assert.deepEqual(useDocNotice.getState().notices, [], "el mismo aviso no vuelve tras cerrarlo");
  for (const bad of [{ kind: "unreadable", id: "x", cause: "SECRETO" }, { kind: "otro", id: "x" }, { kind: "recovered", id: "a/b\n" }]) {
    socket().receive({ type: "doc:notice", ...bad });
    assert.deepEqual(useDocNotice.getState().notices, [], JSON.stringify(bad));
  }
});

test("#24: dos avisos en la misma conexión se conservan juntos y se cierran por separado", () => {
  const a = { kind: "unreadable", id: "ultimo", cause: "schema" };
  const b = { kind: "recovered", id: "sustituto", name: "Sustituto" };
  socket().receive({ type: "doc:notice", ...a });
  socket().receive({ type: "doc:notice", ...b });
  assert.deepEqual(useDocNotice.getState().notices, [a, b], "el segundo no sustituye al primero");
  dismissDocNotice("unreadable:ultimo");
  assert.deepEqual(useDocNotice.getState().notices, [b]);
  dismissDocNotice("recovered:sustituto");
  assert.deepEqual(useDocNotice.getState().notices, []);
});

test("los destellos y las lecturas no sobreviven al cierre, la reconexión ni el desmontaje", (t) => {
  dispose();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  openDocument();
  const post = () => {
    const entry = { agent: "Nova", actor: "agent", docId: "d1", nodeIds: ["a"], pageId: "page-1", frameId: "a", action: "Leyendo" };
    socket().receive({ type: "activity", entry });
    socket().receive({ type: "presence", entry: { ...entry, reading: true, scan: { method: "screenshot", id: "shot", phase: "start" } } });
    assert.equal(useEditor.getState().flash.a.agent, "Nova");
    assert.equal(Object.values(useEditor.getState().presence)[0].reading, true);
  };
  const empty = () => {
    assert.deepEqual(useEditor.getState().flash, {});
    assert.deepEqual(useEditor.getState().presence, {});
  };
  post();
  const old = socket();
  old.onclose?.();
  empty();
  t.mock.timers.tick(1200);
  assert.notEqual(socket(), old);
  socket().onopen?.();
  empty();
  post();
  dispose();
  empty();
});

test("B2: solo la actividad con actor `agent` destella; persona, sistema y entradas sin actor no", () => {
  useEditor.setState({ flash: {}, activity: [] });
  const entry = (id: number, agent: string, actor: string | undefined, node: string) =>
    ({ id, at: new Date().toISOString(), agent, summary: "cambio", nodeIds: [node], docId: "d1", ...(actor ? { actor } : {}) });
  socket().receive({ type: "activity", entry: entry(1, "Tú", "human", "h1") });
  socket().receive({ type: "activity", entry: entry(2, "Persona: Claude", "human", "h2") });
  socket().receive({ type: "activity", entry: entry(3, "Jav Design", "system", "s") });
  socket().receive({ type: "activity", entry: entry(4, "Nova", undefined, "legacy") });
  socket().receive({ type: "activity", entry: entry(5, "Persona: Ana", "agent", "a") });
  assert.deepEqual(Object.keys(useEditor.getState().flash), ["a"]);
  assert.equal(useEditor.getState().flash.a?.agent, "Persona: Ana");
  assert.equal(useEditor.getState().activity.length, 5);
  // Reconexión: el historial conserva el actor tipado tal cual.
  socket().receive({ type: "activity:history", entries: [entry(6, "Persona: Claude", "human", "h3")] });
  assert.equal(useEditor.getState().activity[0]?.actor, "human");
});
