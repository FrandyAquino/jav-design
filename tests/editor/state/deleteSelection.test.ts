import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { connect } from "../../../src/editor/services/net.ts";
import { deleteSelection } from "../../../src/editor/state/actions.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { dismissToast, useToasts } from "../../../src/editor/state/toasts.ts";

// Cableado del borrado seguro (spec 009): confirmación, eco del documento y «Restaurar».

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
  connect();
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
