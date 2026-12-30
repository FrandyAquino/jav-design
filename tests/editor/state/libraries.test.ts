import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { connect, libraryAction, LibraryRequestError, listLibraries, onLibraryChanged, parseLibrariesReply, parseLibraryDone, parseVariableConflicts, sendOpsPatch } from "../../../src/editor/services/net.ts";
import {
  copyIdOf,
  getSharedLibraries,
  handleLibraryChanged,
  insertFromLibrary,
  librariesWatchActive,
  libraryOfNode,
  loadUnits,
  openLibrarySource,
  refreshLibraries,
  runLibraryAction,
  setLibrariesDepsForTests,
  startLibrariesWatch,
  updateLibrary,
  watchKey,
  type LibrariesReply,
  type LibraryActionInput,
  type LibraryDone,
} from "../../../src/editor/state/libraries.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { useToasts } from "../../../src/editor/state/toasts.ts";

const LIB = "lib-abcdefghij";
function consumer(): JavDocument {
  const doc = starterDocument("App");
  doc.pages.push({ id: "lp-1", name: "Librería · Kit Marca", library: LIB, children: [{ id: "lab12_btn", type: "frame", name: "Botón", reusable: true, locked: true, libraryRef: { lib: LIB, id: "btn", hash: "0123456789abcdef" } } as JavNode] });
  doc.pages[0]!.children.push({ id: "use-1", type: "instance", ref: "lab12_btn", name: "Botón" } as JavNode);
  doc.libraries = [{ id: LIB, docId: "kit-marca", name: "Kit Marca", prefix: "lab12_", page: "lp-1", variables: "keep", syncedAt: "2026-11-03T00:00:00Z" }];
  return doc;
}
const EMPTY: LibrariesReply = { self: null, available: [], links: [] };
const DONE: LibraryDone = { summary: "", added: [], updated: [], kept: [], warnings: [], conflicts: [] };

/** Temporizadores manuales: `flush()` ejecuta los pendientes. */
function fakeTimers() {
  const pending = new Map<number, () => void>();
  let n = 0;
  return {
    setTimer: (fn: () => void) => {
      pending.set(++n, fn);
      return n;
    },
    clearTimer: (t: unknown) => void pending.delete(t as number),
    flush: () => {
      const list = [...pending.values()];
      pending.clear();
      for (const fn of list) fn();
    },
    get size() {
      return pending.size;
    },
  };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test("library:changed: antirrebote de 300 ms y solo si el documento vincula esa librería", async () => {
  useEditor.setState({ doc: consumer(), docId: "app", connected: true });
  const timers = fakeTimers();
  let calls = 0;
  setLibrariesDepsForTests({ ...timers, list: async () => (calls++, EMPTY) });
  for (let i = 0; i < 5; i++) handleLibraryChanged(LIB);
  assert.equal(timers.size, 1, "cinco avisos → un refresco pendiente");
  timers.flush();
  await tick();
  assert.equal(calls, 1);
  handleLibraryChanged("lib-zzzzzzzzzz");
  assert.equal(timers.size, 0, "una librería que no usa no hace nada");
});

test("refresh: cargando solo la primera vez; respuesta de otro documento se ignora; error con Reintentar", async () => {
  useEditor.setState({ doc: consumer(), docId: "app", connected: true });
  let resolve: (r: LibrariesReply) => void = () => {};
  setLibrariesDepsForTests({ list: () => new Promise((r) => (resolve = r)) });
  const p = refreshLibraries();
  assert.equal(getSharedLibraries().phase, "loading");
  useEditor.setState({ docId: "otro" });
  resolve({ ...EMPTY, self: { id: LIB, name: "x", units: 1 } });
  await p;
  assert.equal(getSharedLibraries().reply, null, "llegó tarde: era de «app»");
  useEditor.setState({ docId: "app" });

  setLibrariesDepsForTests({ list: async () => Promise.reject(new Error("boom")) });
  await refreshLibraries();
  assert.equal(getSharedLibraries().phase, "error");
  setLibrariesDepsForTests({ list: async () => EMPTY });
  await refreshLibraries();
  assert.equal(getSharedLibraries().phase, "ready");
  // Con respuesta, un refresco no vuelve a esqueletos.
  let r2: (r: LibrariesReply) => void = () => {};
  setLibrariesDepsForTests({ list: () => new Promise((r) => (r2 = r)) });
  useEditor.setState({ docId: "app" });
  await (async () => {
    // Estado «ready» con respuesta: el siguiente refresco no vuelve a «loading».
    const seed = refreshLibraries();
    r2(EMPTY);
    await seed;
    const again = refreshLibraries();
    assert.equal(getSharedLibraries().phase, "ready");
    r2(EMPTY);
    await again;
  })();
});

test("loadUnits: si cambia el documento antes de responder, la respuesta del anterior se descarta", async () => {
  useEditor.setState({ doc: consumer(), docId: "app", connected: true });
  const OLD: LibrariesReply = { ...EMPTY, units: { library: "kit-marca", items: [], total: 7 } };
  let resolve: (r: LibrariesReply) => void = () => {};
  setLibrariesDepsForTests({ list: (library) => (library ? new Promise<LibrariesReply>((r) => (resolve = r)) : Promise.resolve(EMPTY)) });
  await refreshLibraries();
  const p = loadUnits("kit-marca");
  useEditor.setState({ docId: "otro" });
  await refreshLibraries();
  resolve(OLD);
  await p;
  const s = getSharedLibraries();
  assert.equal(s.docId, "otro");
  assert.deepEqual(s.reply, EMPTY);
  assert.equal(s.units["kit-marca"], undefined);
  // Mismo documento: sí se aplica.
  const q = loadUnits("kit-marca");
  resolve(OLD);
  await q;
  assert.equal(getSharedLibraries().units["kit-marca"]?.total, 7);
  assert.equal(getSharedLibraries().reply, OLD);
});

test("startLibrariesWatch: recuento de montajes; la última limpieza detiene la vigilancia", () => {
  useEditor.setState({ doc: consumer(), docId: "app", connected: false });
  let subs = 0;
  setLibrariesDepsForTests({
    onChanged: () => {
      subs++;
      return () => void subs--;
    },
  });
  const a = startLibrariesWatch();
  const b = startLibrariesWatch();
  assert.equal(subs, 1);
  assert.ok(librariesWatchActive());
  a();
  a(); // idempotente: no descuenta dos veces
  assert.ok(librariesWatchActive());
  b();
  assert.equal(librariesWatchActive(), false);
  assert.equal(subs, 0);
  const c = startLibrariesWatch();
  assert.equal(subs, 1);
  c();
  assert.equal(subs, 0);
});

test("watchKey cambia con documento, conexión, publicar y vínculos", () => {
  const doc = consumer();
  const k = watchKey("app", true, doc);
  assert.notEqual(k, watchKey("app", false, doc));
  assert.notEqual(k, watchKey("otro", true, doc));
  assert.notEqual(k, watchKey("app", true, { ...doc, library: { id: LIB, name: "x", publishedAt: "" } }));
  assert.notEqual(k, watchKey("app", true, { ...doc, libraries: [] }));
  assert.equal(k, watchKey("app", true, { ...doc }));
});

test("una acción por librería a la vez", async () => {
  useEditor.setState({ doc: consumer(), docId: "app", connected: true });
  const timers = fakeTimers();
  let release: (d: LibraryDone) => void = () => {};
  const sent: LibraryActionInput[] = [];
  setLibrariesDepsForTests({ ...timers, list: async () => EMPTY, action: (i) => (sent.push(i), new Promise((r) => (release = r))) });
  const first = runLibraryAction(LIB, { action: "update", library: LIB });
  assert.equal(getSharedLibraries().busy[LIB], "update");
  assert.equal(await runLibraryAction(LIB, { action: "update", library: LIB }), null);
  release(DONE);
  await first;
  assert.equal(getSharedLibraries().busy[LIB], undefined);
  assert.equal(sent.length, 1);
});

test("Actualizar: toast con «Deshacer» (⌘Z)", async () => {
  useEditor.setState({ doc: consumer(), docId: "app", connected: true });
  let undone = 0;
  setLibrariesDepsForTests({ ...fakeTimers(), action: async () => ({ ...DONE, updated: ["lab12_btn"] }), undo: () => void undone++ });
  useToasts.setState({ toasts: [] });
  await updateLibrary(LIB, "Kit Marca");
  const t = useToasts.getState().toasts.at(-1)!;
  assert.equal(t.message, "«Kit Marca» actualizada · 1 componente");
  assert.equal(t.actions[0]!.label, "Deshacer");
  assert.equal(t.actions[0]!.keyshortcuts, "Meta+Z");
  t.actions[0]!.run();
  assert.equal(undone, 1);
});

test("Usar con conflictos: pregunta, repite con la elección e inserta la copia; cancelar no envía nada más", async () => {
  const doc = consumer();
  doc.variables["color.primary"] = { type: "color", value: "#111111" };
  useEditor.setState({ doc, docId: "app", connected: true });
  const sent: LibraryActionInput[] = [];
  const asked: unknown[] = [];
  setLibrariesDepsForTests({
    ...fakeTimers(),
    action: async (i) => {
      sent.push(i);
      if (!i.variables) throw new LibraryRequestError("1 variable de «Kit Marca» ya existe", [{ name: "color.primary" }]);
      return { ...DONE, added: [{ original: "btn", id: "lab12_btn", name: "Botón" }] };
    },
    ask: async (req) => (asked.push(req), "rename"),
  });
  const inserted: string[] = [];
  await insertFromLibrary({ libraryId: LIB, docId: "kit-marca", libraryName: "Kit Marca", unit: { id: "btn", name: "Botón" } }, (id) => inserted.push(id));
  assert.deepEqual(sent, [
    { action: "use", library: "kit-marca", components: ["btn"] },
    { action: "use", library: "kit-marca", components: ["btn"], variables: "rename" },
  ]);
  assert.deepEqual(asked, [{ source: "Kit Marca", conflicts: [{ name: "color.primary", here: { type: "color", value: "#111111" } }] }], "con solo nombres, «Aquí» sale del documento");
  assert.deepEqual(inserted, ["lab12_btn"]);
  assert.equal(useToasts.getState().toasts.at(-1)!.message, "Usando «Botón» de «Kit Marca»");

  sent.length = 0;
  setLibrariesDepsForTests({
    ...fakeTimers(),
    action: async (i) => {
      sent.push(i);
      throw new LibraryRequestError("x", [{ name: "color.primary" }]);
    },
    ask: async () => null,
  });
  inserted.length = 0;
  await insertFromLibrary({ libraryId: LIB, docId: "kit-marca", libraryName: "Kit Marca", unit: { id: "btn", name: "Botón" } }, (id) => inserted.push(id));
  assert.equal(sent.length, 1);
  assert.deepEqual(inserted, []);
});

test("Abrir librería de origen: si falla la consulta y no hay estado verificado, error y no abre nada", async () => {
  useEditor.setState({ doc: consumer(), docId: "app", connected: true, error: null });
  const opened: string[] = [];
  setLibrariesDepsForTests({ ...fakeTimers(), list: async () => { throw new Error("sin conexión"); }, open: (id) => void opened.push(id) });
  await openLibrarySource("use-1");
  assert.equal(opened.length, 0);
  assert.equal(useEditor.getState().error, "sin conexión");

  // Con un estado verificado del servidor, se abre el documento que dice.
  const ok: LibrariesReply = { ...EMPTY, links: [{ id: LIB, state: "ok", docId: "kit-marca-2" } as LibrariesReply["links"][number]] };
  let fail = false;
  setLibrariesDepsForTests({ ...fakeTimers(), list: async () => { if (fail) throw new Error("sin conexión"); return ok; }, open: (id) => void opened.push(id) });
  await refreshLibraries();
  fail = true;
  await openLibrarySource("use-1");
  assert.deepEqual(opened, ["kit-marca-2"]);
  useEditor.setState({ error: null });
});

test("copyIdOf y libraryOfNode", () => {
  const doc = consumer();
  assert.equal(copyIdOf(doc, LIB, "btn"), "lab12_btn");
  assert.equal(copyIdOf(doc, LIB, "nada"), null);
  assert.equal(libraryOfNode(doc, "use-1")?.id, LIB);
  assert.equal(libraryOfNode(doc, "lab12_btn"), null, "no es una instancia");
});

test("parsers: formas del servidor; lo que no encaja se descarta", () => {
  const reply = parseLibrariesReply(
    {
      self: { id: LIB, name: "Kit", units: 3 },
      available: [{ id: "lib-0000000001", docId: "iconos", name: "Iconos", units: 4, updatedAt: "x", duplicate: true }, { id: 5 }, "x"],
      links: [{ id: LIB, name: "Kit", docId: "kit", state: "outdated", outdated: [{ id: "btn", name: "Botón" }], removed: [], units: 2 }, { id: LIB, state: "rara" }],
      units: [{ id: "btn", name: "Botón", kind: "component" }, { id: "set", name: "Chip", kind: "set", variants: 4 }],
      unitsTotal: 340,
    },
    "kit",
  );
  assert.deepEqual(reply.self, { id: LIB, name: "Kit", units: 3 });
  assert.equal(reply.available.length, 1);
  assert.equal(reply.available[0]!.duplicate, true);
  assert.equal(reply.links.length, 1);
  assert.equal(reply.links[0]!.state, "outdated");
  assert.equal(reply.units!.items.length, 2);
  assert.equal(reply.units!.items[1]!.variants, 4);
  assert.equal(reply.units!.total, 340);
  assert.equal(parseLibrariesReply({ units: [] }).units, undefined, "sin `library` no hay unidades");
  const all = Array.from({length: 398}, (_, i) => ({ id: "arc-" + i, name: "Arc " + i }));
  assert.equal(parseLibrariesReply({ units: all }, "arc").units?.items.length, 398);
  assert.equal(parseLibrariesReply({ units: [...all, ...all] }, "arc").units?.items.length, 400);

  const done = parseLibraryDone({ summary: "Usar «Botón»", added: [{ original: "btn", id: "lab12_btn", name: "Botón" }, { id: "x" }], updated: ["a", 3], conflicts: ["color.primary"] });
  assert.deepEqual(done.added, [{ original: "btn", id: "lab12_btn", name: "Botón" }]);
  assert.deepEqual(done.updated, ["a"]);
  assert.deepEqual(done.conflicts, [{ name: "color.primary" }]);
  assert.deepEqual(parseVariableConflicts([{ name: "a", here: { type: "color", value: "#fff" }, copied: { type: "bad", value: 1 }, renameTo: "a-2" }, null]), [
    { name: "a", here: { type: "color", value: "#fff" }, renameTo: "a-2" },
  ]);
});

class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket | null = null;
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    FakeSocket.last = this;
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  reply(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
}

test("net: library:list / library:action campo a campo, conflictos, library:changed, sendOpsPatch y desconexión", async () => {
  const g = globalThis as unknown as { WebSocket: unknown; location: unknown };
  const saved = { ws: g.WebSocket, location: g.location };
  g.WebSocket = FakeSocket;
  g.location = { protocol: "http:", host: "localhost:4573" };
  const dispose = connect();
  try {
    const ws = FakeSocket.last!;
    await assert.rejects(listLibraries(), /Sin conexión con Jav/);
    ws.open();
    useEditor.setState({ pageId: "page-1" });
    const msgs = () => ws.sent.map((s) => JSON.parse(s) as Record<string, unknown>);

    const list = listLibraries("kit-marca");
    const req = msgs().find((m) => m.type === "library:list")!;
    assert.deepEqual(Object.keys(req).sort(), ["library", "ref", "type"]);
    ws.reply({ type: "library:list", ref: req.ref, ok: true, self: null, available: [], links: [], units: [{ id: "btn", name: "Botón" }] });
    const r = await list;
    assert.equal(r.units!.library, "kit-marca");

    const act = libraryAction({ action: "use", library: "kit-marca", components: ["btn"], variables: "keep" });
    const a = msgs().find((m) => m.type === "library:action")!;
    assert.deepEqual(Object.keys(a).sort(), ["action", "components", "library", "ref", "type", "variables"]);
    ws.reply({ type: "library:done", ref: a.ref, ok: false, error: "1 variable…", conflicts: ["color.primary"] });
    const err = await act.catch((e: unknown) => e);
    assert.ok(err instanceof LibraryRequestError);
    assert.deepEqual(err.conflicts, [{ name: "color.primary" }]);

    const seen: string[] = [];
    const off = onLibraryChanged((id) => seen.push(id));
    ws.reply({ type: "library:changed", id: LIB, docId: "kit-marca" });
    ws.reply({ type: "library:changed", id: 3 });
    off();
    ws.reply({ type: "library:changed", id: LIB });
    assert.deepEqual(seen, [LIB]);

    sendOpsPatch([{ op: "delete", id: "x" }], "Pegar", { variables: { "c-2": { type: "color", value: "#fff" } }, themes: {} });
    const ops = msgs().find((m) => m.type === "ops")!;
    assert.deepEqual(ops, { type: "ops", ops: [{ op: "delete", id: "x" }], intent: "Pegar", docId: useEditor.getState().docId, page: "page-1", variables: { "c-2": { type: "color", value: "#fff" } } });

    const lost = listLibraries();
    ws.onclose?.();
    await assert.rejects(lost, /Se perdió la conexión/);
  } finally {
    dispose();
    g.WebSocket = saved.ws;
    g.location = saved.location;
  }
});
