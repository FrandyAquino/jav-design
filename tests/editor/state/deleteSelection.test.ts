import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { connect } from "../../../src/editor/services/net.ts";
import { deleteSelection } from "../../../src/editor/state/actions.ts";
import { commitCanvasText } from "../../../src/editor/state/textEditing.ts";
import { toggleBold } from "../../../src/editor/state/transformActions.ts";
import { useResponsive } from "../../../src/editor/state/responsive.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { dismissToast, useToasts } from "../../../src/editor/state/toasts.ts";

// Cableado del borrado seguro (spec 009): confirmación, eco del documento y «Restaurar».

/** Sin soltar la conexión, sus plazos de 30 s retienen el proceso de pruebas. */
let dispose: (() => void) | undefined;
after(() => dispose?.());

class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket | null = null;
  readyState = 1;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  sent: { type: string; ops?: Op[]; intent?: string }[] = [];
  constructor() {
    FakeSocket.last = this;
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = 3;
  }
}

let restore: () => void = () => {};
let docIds: string[] = [];

/** Documento con `n` pantallas (frames raíz) de 3 hijos cada una. */
function screens(n: number): JavDocument {
  const ops: Op[] = Array.from({ length: n }, (_, i) => ({
    op: "insert",
    parent: null,
    node: { id: `s${i}`, type: "frame", name: `Pantalla ${i}`, x: i * 500, y: 0, width: 400, height: 300, children: [0, 1, 2].map((j) => ({ id: `s${i}-c${j}`, type: "rect" })) },
  }));
  return applyOps(blankDocument("Prueba"), ops).doc;
}

const sentOps = () => FakeSocket.last!.sent.filter((m) => m.type === "ops");
const toasts = () => useToasts.getState().toasts;

function load(doc: JavDocument, selection: string[]) {
  docIds = selection;
  useEditor.setState({ doc, docId: "prueba", pageId: doc.pages[0]!.id, selection });
}

/** Simula el eco del servidor: el documento que llega tras aplicar las ops enviadas. */
function echo(ops: Op[]) {
  const { doc } = useEditor.getState();
  useEditor.setState({ doc: applyOps(doc!, ops, { page: doc!.pages[0]!.id }).doc });
}

beforeEach(() => {
  const originalWs = globalThis.WebSocket;
  const originalLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, writable: true, value: FakeSocket });
  Object.defineProperty(globalThis, "location", { configurable: true, value: { protocol: "http:", host: "localhost:1" } });
  dispose = connect();
  FakeSocket.last!.onopen?.();
  FakeSocket.last!.sent = [];
  restore = () => {
    globalThis.WebSocket = originalWs;
    if (originalLocation) Object.defineProperty(globalThis, "location", originalLocation);
    else Reflect.deleteProperty(globalThis, "location");
  };
});

afterEach(() => {
  for (const t of toasts()) dismissToast(t.id);
  restore();
});

test("borrado pequeño: borra al momento y el aviso sale solo cuando el documento lo confirma", () => {
  load(screens(1), ["s0"]);
  deleteSelection();
  const [batch] = sentOps();
  assert.equal(batch?.intent, "Borrar");
  assert.deepEqual(batch?.ops, [{ op: "delete", id: "s0" }]);
  assert.deepEqual(useEditor.getState().selection, []);
  assert.equal(toasts().length, 0, "sin eco del documento todavía no hay aviso");
  echo(batch!.ops!);
  assert.match(toasts()[0]?.message ?? "", /^Borraste «Pantalla 0»/);
});

test("borrado grande: la primera pulsación pide confirmar y la segunda borra", () => {
  load(screens(2), ["s0", "s1"]);
  deleteSelection();
  assert.equal(sentOps().length, 0, "no borra antes de confirmar");
  assert.equal(toasts()[0]?.tone, "confirm");
  assert.match(toasts()[0]!.message, /^¿Borrar «Pantalla 0» y «Pantalla 1»/);
  deleteSelection();
  assert.equal(sentOps().length, 1);
  assert.equal(toasts().some((t) => t.tone === "confirm"), false, "la confirmación se cierra al borrar");
});

test("cambiar la selección descarta la confirmación sin borrar", () => {
  load(screens(2), ["s0", "s1"]);
  deleteSelection();
  assert.equal(toasts()[0]?.tone, "confirm");
  useEditor.setState({ selection: ["s0"] });
  assert.equal(toasts().length, 0);
  // Una pulsación nueva con otra selección vuelve a empezar (no hereda la confirmación).
  useEditor.setState({ selection: ["s0", "s1"] });
  deleteSelection();
  assert.equal(sentOps().length, 0);
});

test("Deshacer reinserta con «Restaurar», vuelve a seleccionar y no duplica lo que ya volvió", () => {
  load(screens(2), ["s0", "s1"]);
  deleteSelection();
  deleteSelection();
  echo(sentOps()[0]!.ops!);
  const undo = toasts()[0]?.actions.find((a) => a.label === "Deshacer");
  assert.ok(undo, "el aviso trae Deshacer");
  // s0 ya volvió por otro camino (⌘Z, un agente…): el aviso se cierra y Restaurar solo reinsertaría s1.
  const back: Op[] = [{ op: "insert", parent: null, node: { id: "s0", type: "frame", name: "Pantalla 0", children: [] } }];
  FakeSocket.last!.sent = [];
  undo!.run();
  const restored = sentOps();
  assert.equal(restored[0]?.intent, "Restaurar");
  assert.deepEqual(restored.flatMap((b) => b.ops!).map((op) => (op.op === "insert" ? (op.node as { id: string }).id : op.op)), ["s0", "s1"]);
  assert.deepEqual(useEditor.getState().selection, docIds);

  FakeSocket.last!.sent = [];
  echo(back);
  undo!.run();
  assert.deepEqual(sentOps().flatMap((b) => b.ops!).map((op) => (op.op === "insert" ? (op.node as { id: string }).id : op.op)), ["s1"]);
});

test("al volver lo borrado (⌘Z) recupera la selección, salvo que ya se haya elegido otra cosa", () => {
  const back: Op[] = [{ op: "insert", parent: null, node: { id: "s0", type: "frame", name: "Pantalla 0", children: [] } }];
  for (const other of [false, true]) {
    load(screens(2), ["s0"]);
    FakeSocket.last!.sent = [];
    deleteSelection();
    echo(sentOps()[0]!.ops!);
    if (other) useEditor.setState({ selection: ["s1"] });
    echo(back);
    assert.deepEqual(useEditor.getState().selection, other ? ["s1"] : ["s0"]);
  }
});

test("cambiar de documento antes del eco: ni aviso ni selección en el otro", () => {
  load(screens(2), ["s0"]);
  FakeSocket.last!.sent = [];
  deleteSelection();
  useEditor.setState({ docId: "otro", doc: screens(1), selection: [] });
  echo([{ op: "delete", id: "s0" }]);
  echo([{ op: "insert", parent: null, node: { id: "s0", type: "frame", children: [] } }]);
  assert.deepEqual(useEditor.getState().selection, []);
  assert.equal(toasts().length, 0);
});

test("un texto que se queda vacío se borra, salvo en una nota o un componente", () => {
  const text = (id: string) => ({ id, type: "text", text: "Hola" });
  const doc = applyOps(blankDocument("Prueba"), [
    { op: "insert", parent: null, node: { id: "f", type: "frame", children: [text("a")] } },
    { op: "insert", parent: null, node: { id: "n", type: "frame", note: true, children: [text("b")] } },
    { op: "insert", parent: null, node: { id: "c", type: "frame", reusable: true, children: [{ id: "d", type: "frame", children: [text("e")] }] } },
  ] as Op[]).doc;
  const sent = (id: string, value: string) => {
    load(doc, [id]);
    FakeSocket.last!.sent = [];
    commitCanvasText(id, "Hola", value);
    return sentOps().flatMap((m) => m.ops!);
  };
  assert.deepEqual(sent("a", "  "), [{ op: "delete", id: "a" }]);
  for (const id of ["b", "e"]) assert.equal(sent(id, "")[0]?.op, "update", id);
  assert.equal(sent("a", "Adiós")[0]?.op, "update");
  assert.deepEqual(sent("a", "Hola"), []);
});

test("salir de un texto vacío que otra ventana rellenó no borra la capa", () => {
  const doc = (text: string) => applyOps(blankDocument("Prueba"), [{ op: "insert", parent: null, node: { id: "t", type: "text", text } }] as Op[]).doc;
  const sent = (now: string, before: string, value: string) => {
    load(doc(now), ["t"]);
    FakeSocket.last!.sent = [];
    commitCanvasText("t", before, value);
    return sentOps().flatMap((m) => m.ops!).map((op) => op.op);
  };
  assert.deepEqual(sent("De otra ventana", "", ""), []);
  assert.deepEqual(sent("De otra ventana", "Hola", ""), []);
  assert.deepEqual(sent("", "", ""), ["delete"]);
});

test("vaciar el texto de una instancia o de un slot no borra ninguna capa", () => {
  const doc = applyOps(blankDocument("Prueba"), [
    { op: "insert", parent: null, node: { id: "t", type: "text", text: "Hola", reusable: true } },
    { op: "insert", parent: null, node: { id: "card", type: "frame", reusable: true, children: [{ id: "hueco", type: "frame", slot: {} }] } },
    { op: "insert", parent: null, node: { id: "i", type: "instance", ref: "t" } },
    { op: "insert", parent: null, node: { id: "k", type: "instance", ref: "card" } },
    { op: "insert", parent: "k/hueco", node: { id: "s", type: "text", text: "Hola" } },
  ] as Op[]).doc;
  for (const id of ["i", "s"]) {
    load(doc, [id]);
    FakeSocket.last!.sent = [];
    commitCanvasText(id, "Hola", "");
    assert.deepEqual(sentOps().flatMap((m) => m.ops!).map((op) => op.op), ["update"], id);
  }
});

test("cambiar de página: el aviso de borrado no aparece ni se queda en la otra", () => {
  const doc = screens(2);
  doc.pages.push({ id: "b", name: "B", children: [] });
  load(doc, ["s0"]);
  deleteSelection();
  useEditor.setState({ pageId: "b" });
  echo([{ op: "delete", id: "s0" }]);
  assert.equal(toasts().length, 0);
  load(doc, ["s1"]);
  deleteSelection();
  echo([{ op: "delete", id: "s1" }]);
  assert.equal(toasts().length, 1);
  useEditor.setState({ pageId: "b" });
  assert.equal(toasts().length, 0);
});

test("⌘B mira el peso que se ve: el de la vista móvil o el de la variable", () => {
  const doc = applyOps(blankDocument("Prueba"), [
    { op: "insert", parent: null, node: { id: "f", type: "frame", responsive: { enabled: true }, children: [{ id: "a", type: "text", text: "Hola", fontWeight: 400, breakpoints: { mobile: { fontWeight: 700 } } }] } },
    { op: "insert", parent: null, node: { id: "v", type: "text", text: "Hola", fontWeight: "$peso" } },
  ] as Op[]).doc;
  doc.variables = { ...doc.variables, peso: { type: "number", value: 700 } };
  const weight = (id: string) => {
    load(doc, [id]);
    FakeSocket.last!.sent = [];
    toggleBold();
    return JSON.stringify(sentOps()[0]?.ops?.[0]);
  };
  assert.match(weight("v"), /"fontWeight":400/);
  assert.match(weight("a"), /"fontWeight":700/);
  useResponsive.setState({ preview: { docId: "prueba", rootId: "f", profile: "mobile" } as never });
  try { assert.match(weight("a"), /"fontWeight":400/); } finally { useResponsive.setState({ preview: null }); }
});
