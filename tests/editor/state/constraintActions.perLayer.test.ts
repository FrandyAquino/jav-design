import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { connect } from "../../../src/editor/services/net.ts";
import { commitSizeMany, updateEach } from "../../../src/editor/state/constraintActions.ts";
import { useEditor } from "../../../src/editor/state/store.ts";

// «Mixto» + `*2` en W/X: un valor por capa, un solo lote (un ⌘Z).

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
const batches = () => FakeSocket.last!.sent.filter((m) => m.type === "ops");

beforeEach(() => {
  const ws = globalThis.WebSocket;
  const location = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, writable: true, value: FakeSocket });
  Object.defineProperty(globalThis, "location", { configurable: true, value: { protocol: "http:", host: "localhost:1" } });
  // Sin canvas montado: las capas no se miden (`nodeEl` → null).
  const doc0 = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: { querySelector: () => null } });
  dispose = connect();
  FakeSocket.last!.onopen?.();
  FakeSocket.last!.sent = [];
  const doc = applyOps(blankDocument("Mixto"), [
    { op: "insert", parent: null, node: { id: "a", type: "rect", x: 0, y: 0, width: 100, height: 10 } },
    { op: "insert", parent: null, node: { id: "b", type: "rect", x: 300, y: 0, width: 200, height: 10 } },
  ]).doc;
  useEditor.setState({ doc, docId: "uno", pageId: doc.pages[0]!.id, selection: ["a", "b"] });
  restore = () => {
    globalThis.WebSocket = ws;
    if (doc0) Object.defineProperty(globalThis, "document", doc0);
    else Reflect.deleteProperty(globalThis, "document");
    if (location) Object.defineProperty(globalThis, "location", location);
    else Reflect.deleteProperty(globalThis, "location");
  };
});
afterEach(() => restore());

test("commitSizeMany con un ancho por capa: un lote, cada capa con el suyo", () => {
  commitSizeMany(["a", "b"], "width", [200, 400]);
  assert.equal(batches().length, 1);
  const widths = Object.fromEntries(batches()[0]!.ops!.map((op) => [(op as { id: string }).id, (op as { props: { width: number } }).props.width]));
  assert.deepEqual(widths, { a: 200, b: 400 });
});

test("commitSizeMany rechaza una lista que no cuadra con las capas o con valores no finitos", () => {
  commitSizeMany(["a", "b"], "width", [200]);
  commitSizeMany(["a", "b"], "width", [200, Number.NaN]);
  assert.equal(batches().length, 0);
});

test("updateEach: un valor por capa en un solo lote «Editar selección»", () => {
  updateEach(["a", "b"], "x", [10, 610]);
  assert.equal(batches().length, 1);
  assert.equal(batches()[0]!.intent, "Editar selección");
  assert.deepEqual(batches()[0]!.ops, [{ op: "update", id: "a", props: { x: 10 } }, { op: "update", id: "b", props: { x: 610 } }]);
  updateEach(["a", "b"], "x", [1]);
  assert.equal(batches().length, 1, "una lista que no cuadra no envía nada");
});

function manyRects(n: number) {
  const ops: Op[] = Array.from({ length: n }, (_, i) => ({ op: "insert", parent: null, node: { id: `r${i}`, type: "rect", x: i * 300, y: 0, width: 100, height: 10 } }) as Op);
  // El lote del documento de prueba también respeta el tope: se inserta por tandas.
  let doc = blankDocument("Muchas");
  for (let i = 0; i < ops.length; i += 20) doc = applyOps(doc, ops.slice(i, i + 20)).doc;
  const ids = Array.from({ length: n }, (_, i) => `r${i}`);
  useEditor.setState({ doc, docId: "uno", pageId: doc.pages[0]!.id, selection: ids, error: null });
  return ids;
}

test("un ancho sobre 1001 raíces no cabe en un lote: se rechaza entero con aviso y no sale ningún lote suelto", () => {
  const ids = manyRects(1001);
  commitSizeMany(ids, "width", 150);
  assert.equal(batches().length, 0, "dos lotes serían dos ⌘Z");
  assert.match(useEditor.getState().error ?? "", /demasiadas capas.*1001/);
});

test("200 raíces siguen saliendo en un solo lote", () => {
  const ids = manyRects(200);
  commitSizeMany(ids, "width", 150);
  assert.equal(batches().length, 1);
  assert.equal(batches()[0]!.ops!.length, 200);
});
