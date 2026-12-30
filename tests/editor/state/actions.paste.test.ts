import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument, JavNode, Variable } from "../../../src/core/model/types.ts";
import { CLIPBOARD_MARK, pasteOps, type ClipboardPayload } from "../../../src/core/operations/edit.ts";
import { locate } from "../../../src/core/model/tree.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { connect, undo } from "../../../src/editor/services/net.ts";
import { altDuplicateOps } from "../../../src/editor/features/canvas/canvasNodes.ts";
import { alignSelection } from "../../../src/editor/state/alignActions.ts";
import { duplicateAndSelect } from "../../../src/editor/state/selectCopies.ts";
import { useResponsive } from "../../../src/editor/state/responsive.ts";
import { stepFontSize } from "../../../src/editor/state/transformActions.ts";
import { deleteSelection, detachInstance, duplicateSelection, makeComponent, paste, resetInstance, setReusable } from "../../../src/editor/state/actions.ts";
import { cancelPasteConflict, choosePasteConflictMode, confirmPasteConflict, getPasteConflict, resetPasteConflictForTests } from "../../../src/editor/state/pasteConflicts.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { dismissToast, useToasts } from "../../../src/editor/state/toasts.ts";

// Spec 032 · D10 · T6: pegar entre documentos desde el editor (diálogo de conflictos y un solo lote).

interface Sent { type: string; ops?: Op[]; intent?: string; variables?: Record<string, Variable>; themes?: Record<string, unknown> }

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
  sent: Sent[] = [];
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
const sentOps = () => FakeSocket.last!.sent.filter((m) => m.type === "ops");
const tick = () => new Promise((r) => setTimeout(r, 0));

const color = (value: string): Variable => ({ type: "color", value });

/** Destino «App» con `$color.primary` = #111111 y una pantalla. */
function target(): JavDocument {
  const doc = blankDocument("App");
  doc.variables = { "color.primary": color("#111111") };
  return applyOps(doc, [{ op: "insert", parent: null, node: { id: "screen", type: "frame", name: "Pantalla", x: 0, y: 0, width: 400, height: 300 } }]).doc;
}

const card: JavNode = { id: "card", type: "rect", name: "Tarjeta", x: 10, y: 10, width: 120, height: 80, fill: "$color.primary" } as JavNode;

function payload(extra: Partial<ClipboardPayload> = {}): ClipboardPayload {
  return { kind: CLIPBOARD_MARK, nodes: [structuredClone(card)], bounds: { card: { x: 10, y: 10, w: 120, h: 80 } }, ...extra };
}

/** Portapapeles de «Kit Marca» donde `$color.primary` vale otra cosa. */
const fromKit = () => payload({ source: { docId: "kit-marca", name: "Kit Marca" }, variables: { "color.primary": color("#2563eb") } });

function load(doc: JavDocument, docId = "app") {
  useEditor.setState({ doc, docId, pageId: doc.pages[0]!.id, selection: [] });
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
  resetPasteConflictForTests();
  for (const t of useToasts.getState().toasts) dismissToast(t.id);
  restore();
});

test("portapapeles antiguo (sin source): pega como hoy, sin variables ni diálogo", () => {
  const doc = target();
  load(doc);
  const p = payload();
  const expected = pasteOps(doc, p, null, 24);
  paste(p);
  assert.equal(getPasteConflict().open, false);
  const sent = sentOps();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].intent, "Pegar");
  assert.equal(sent[0].variables, undefined);
  assert.equal(sent[0].ops!.length, expected.length);
  const node = (sent[0].ops![0] as { node: JavNode }).node;
  assert.equal(node.fill, "$color.primary");
  assert.deepEqual(useEditor.getState().selection, [node.id]);
});

test("mismo documento: igual que hoy aunque traiga variables distintas", () => {
  load(target(), "kit-marca");
  paste(fromKit());
  assert.equal(getPasteConflict().open, false);
  const sent = sentOps();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].variables, undefined);
  assert.equal(sent[0].themes, undefined);
});

test("otro documento sin conflictos: no pregunta y manda un lote con las variables nuevas", () => {
  load(target());
  paste(payload({ source: { docId: "kit-marca", name: "Kit Marca" }, variables: { "color.primary": color("#111111"), "color.accent": color("#ff0066") } }));
  assert.equal(getPasteConflict().open, false);
  const sent = sentOps();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].intent, "Pegar");
  assert.deepEqual(sent[0].variables, { "color.accent": color("#ff0066") });
});

test("otro documento con conflicto: abre el diálogo; cancelar no envía nada", async () => {
  load(target());
  paste(fromKit());
  const dialog = getPasteConflict();
  assert.equal(dialog.open, true);
  assert.equal(dialog.source, "Kit Marca");
  assert.deepEqual(dialog.conflicts.map((c) => c.name), ["color.primary"]);
  assert.equal(sentOps().length, 0);
  cancelPasteConflict();
  await tick();
  assert.equal(sentOps().length, 0);
});

test("«Usar las de este documento»: un lote sin tocar la variable existente", async () => {
  load(target());
  paste(fromKit());
  confirmPasteConflict();
  await tick();
  const sent = sentOps();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].variables, undefined);
  assert.equal((sent[0].ops![0] as { node: JavNode }).node.fill, "$color.primary");
});

test("«Reemplazar por las copiadas»: un lote con ops y la variable del origen", async () => {
  load(target());
  paste(fromKit());
  choosePasteConflictMode("replace");
  confirmPasteConflict();
  await tick();
  const sent = sentOps();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].intent, "Pegar");
  assert.deepEqual(sent[0].variables, { "color.primary": color("#2563eb") });
  assert.equal((sent[0].ops![0] as { node: JavNode }).node.fill, "$color.primary");
});

test("«Mantener las dos»: un lote con $color.primary-2 y la capa apuntando a ella", async () => {
  load(target());
  paste(fromKit());
  choosePasteConflictMode("rename");
  confirmPasteConflict();
  await tick();
  const sent = sentOps();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].variables, { "color.primary-2": color("#2563eb") });
  const node = (sent[0].ops![0] as { node: JavNode }).node;
  assert.equal(node.fill, "$color.primary-2");
  assert.deepEqual(useEditor.getState().selection, [node.id]);
  // El lote es válido para el servidor (mismo camino: parche de variables y ops en un commit).
  const doc = useEditor.getState().doc!;
  const withVars = { ...doc, variables: { ...doc.variables, ...sent[0].variables } };
  assert.doesNotThrow(() => applyOps(withVars, sent[0].ops!, { page: doc.pages[0]!.id }));
});

test("cambiar de documento con el diálogo abierto: no pega en el otro", async () => {
  load(target());
  paste(fromKit());
  useEditor.setState({ docId: "otro" });
  confirmPasteConflict();
  await tick();
  assert.equal(sentOps().length, 0);
});

const inserted = () => sentOps().at(-1)!.ops![0] as { parent: string | null; node: JavNode };

test("⌘X y ⌘V devuelven la capa a su frame, en su sitio la primera vez", () => {
  const doc = applyOps(target(), [{ op: "insert", parent: "screen", node: { ...card } }]).doc;
  load(doc);
  useEditor.getState().setSelection(["card"]);
  deleteSelection({ cut: true });
  load(applyOps(doc, [{ op: "delete", id: "card" }]).doc);
  paste(payload());
  assert.deepEqual([inserted().parent, inserted().node.x, inserted().node.y], ["screen", 10, 10]);
  useEditor.getState().setSelection([]);
  paste(payload());
  assert.deepEqual([inserted().parent, inserted().node.x, inserted().node.y], ["screen", 34, 34]);
});

test("en la raíz, lo que caería fuera de la vista se centra y conserva la distancia entre capas", () => {
  load(target());
  useEditor.setState({ camera: { x: -5000, y: -5000, zoom: 1 } });
  const other = { ...card, id: "other", x: 210 } as JavNode;
  paste(payload({ nodes: [structuredClone(card), other], bounds: { card: { x: 10, y: 10, w: 120, h: 80 }, other: { x: 210, y: 10, w: 120, h: 80 } } }));
  const [a, b] = sentOps().at(-1)!.ops!.map((op) => (op as { node: JavNode }).node);
  assert.deepEqual([a.x, a.y, b.x, b.y], [5440, 5360, 5640, 5360]);
  useEditor.setState({ camera: { x: 0, y: 0, zoom: 1 } });
});

test("en un auto layout, la copia va detrás del original y lo cortado vuelve a su puesto", () => {
  const kid = (id: string) => ({ id, type: "rect", width: 10, height: 10 }) as JavNode;
  const doc = applyOps(target(), [{ op: "insert", parent: null, node: { id: "fila", type: "frame", layout: "horizontal", children: [kid("a"), kid("b"), kid("c")] } }]).doc;
  const copied = payload({ nodes: [kid("b")], bounds: {} });
  const index = () => (inserted() as { index?: number }).index;
  load(doc);
  paste(copied);
  assert.deepEqual([inserted().parent, index()], ["fila", 2]);
  useEditor.getState().setSelection(["b"]);
  deleteSelection({ cut: true });
  load(applyOps(doc, [{ op: "delete", id: "b" }]).doc);
  paste(copied);
  assert.equal(index(), 1);
});

test("⌘Z tras pegar vuelve a elegir lo que había antes", () => {
  const doc = target();
  load(doc);
  useEditor.getState().setSelection(["screen"]);
  paste(payload({ nodes: [{ ...card, id: "screen" } as JavNode] }));
  const pasted = useEditor.getState().selection;
  assert.notDeepEqual(pasted, ["screen"]);
  useEditor.setState({ doc: applyOps(doc, sentOps().at(-1)!.ops!).doc });
  useEditor.setState({ doc });
  assert.deepEqual(useEditor.getState().selection, ["screen"]);
});

/** Aplica lo último enviado y deja el documento como quedaría tras el eco. */
const echo = () => {
  const doc = applyOps(useEditor.getState().doc!, sentOps().at(-1)!.ops!).doc;
  useEditor.setState({ doc });
  return doc;
};
const kid = (id: string, extra = {}) => ({ id, type: "rect", width: 10, height: 10, ...extra }) as JavNode;
const cutNow = (doc: JavDocument, ids: string[]) => { load(doc); useEditor.getState().setSelection(ids); const p = payload({ source: { docId: "app", name: "App" }, nodes: ids.map((id) => structuredClone(locate(doc, id)!.node)), bounds: {} }); deleteSelection({ cut: true }); return p; };
const names = (doc: JavDocument, id: string) => locate(doc, id)!.node.children!.map((n) => n.name ?? n.id).join("");

test("cortar varias y pegar las devuelve a sus puestos, aunque el borrado siga de camino", () => {
  const doc = applyOps(target(), [{ op: "insert", parent: null, node: { id: "fila", type: "frame", layout: "horizontal", children: ["A", "B", "C", "D"].map((n) => kid(n.toLowerCase(), { name: n })) } }]).doc;
  const copied = cutNow(doc, ["c", "a"]);
  // Sin esperar al eco: los originales todavía están en el documento a la vista.
  paste(copied);
  assert.deepEqual(sentOps().at(-1)!.ops!.map((op) => (op as { index: number }).index), [0, 2]);
  load(applyOps(applyOps(doc, [{ op: "delete", id: "a" }, { op: "delete", id: "c" }]).doc, sentOps().at(-1)!.ops!).doc);
  assert.equal(names(useEditor.getState().doc!, "fila"), "ABCD");
});

test("cortar en la raíz vuelve al mismo sitio y una capa absolute lo sigue siendo", () => {
  const doc = applyOps(target(), [
    { op: "insert", parent: null, node: kid("suelta", { x: 100, y: 100 }) },
    { op: "insert", parent: null, node: { id: "fila", type: "frame", layout: "horizontal", children: [kid("q"), kid("libre", { absolute: true, x: 7, y: 8 })] } },
  ]).doc;
  const root = cutNow(doc, ["suelta"]);
  echo();
  paste(root);
  assert.deepEqual([inserted().parent, inserted().node.x, inserted().node.y], [null, 100, 100]);
  const free = cutNow(doc, ["libre"]);
  echo();
  paste(free);
  assert.deepEqual([inserted().node.absolute, inserted().node.x, inserted().node.y], [true, 7, 8]);
});

test("un slot conserva contenedor y puesto al cortar y al copiar", () => {
  const doc = applyOps(target(), [
    { op: "insert", parent: null, node: { id: "comp", type: "frame", reusable: true, children: [{ id: "hueco", type: "frame", layout: "vertical", slot: {} }] } },
    { op: "insert", parent: null, node: { id: "inst", type: "instance", ref: "comp" } },
    ...["a", "b", "c"].map((id): Op => ({ op: "insert", parent: "inst/hueco", node: kid(id, { name: id }) })),
  ]).doc;
  const copied = cutNow(doc, ["a"]);
  echo();
  paste(copied);
  assert.deepEqual([inserted().parent, (inserted() as { index?: number }).index], ["inst/hueco", 0]);
  assert.equal(names(echo(), "inst"), "abc");
  load(doc);
  paste(copied);
  assert.equal((inserted() as { index?: number }).index, 1);
});

test("repetir ⌘V con un frame no lo mete dentro de la copia anterior, y ⌘Z dos veces desanda la selección", () => {
  const doc = target();
  const copied = cutNow(doc, ["screen"]);
  const empty = echo();
  paste(copied);
  const one = echo();
  const first = useEditor.getState().selection;
  paste(copied);
  assert.deepEqual([inserted().parent, inserted().node.x], [null, 24]);
  echo();
  useEditor.setState({ doc: one });
  assert.deepEqual(useEditor.getState().selection, first);
  useEditor.setState({ doc: empty });
  assert.deepEqual(useEditor.getState().selection, []);
  // Elegida a propósito, la copia sí es destino.
  load(one);
  useEditor.getState().setSelection([...first]);
  paste(payload());
  assert.equal(inserted().parent, first[0]);
});

/** Aplica el corte y el pegado como el servidor: primero el borrado, después lo enviado. */
const cutPaste = (doc: JavDocument, ids: string[], early: boolean) => {
  const copied = cutNow(doc, ids);
  const without = applyOps(doc, ids.map((id): Op => ({ op: "delete", id }))).doc;
  if (!early) useEditor.setState({ doc: without });
  paste(copied);
  return applyOps(without, sentOps().at(-1)!.ops!).doc;
};
/** Posición en la página de la capa con ese nombre. */
const placeOnPage = (doc: JavDocument, name: string) => {
  const find = (list: JavNode[], x: number, y: number): [number, number] | null => {
    for (const n of list) {
      const at: [number, number] = [x + (n.x ?? 0), y + (n.y ?? 0)];
      if (n.name === name) return at;
      const hit = n.children && find(n.children, ...at);
      if (hit) return hit;
    }
    return null;
  };
  return find(doc.pages[0]!.children, 0, 0);
};

for (const early of [true, false]) {
  test(`cortar de un grupo y pegar conserva la posición ${early ? "antes" : "después"} de confirmarse el borrado`, () => {
    const doc = applyOps(target(), [{ op: "insert", parent: null, node: { id: "g", type: "group", x: 100, y: 40, children: [kid("a", { name: "A", x: 0, y: 0 }), kid("b", { name: "B", x: 50, y: 5 })] } }]).doc;
    const part = cutPaste(doc, ["a"], early);
    assert.deepEqual([placeOnPage(part, "A"), placeOnPage(part, "B")], [[100, 40], [150, 45]]);
    const whole = cutPaste(doc, ["a", "b"], early);
    assert.deepEqual([placeOnPage(whole, "A"), placeOnPage(whole, "B")], [[100, 40], [150, 45]]);
  });

  test(`cortar de dos frames devuelve cada capa al suyo ${early ? "antes" : "después"} de confirmarse el borrado`, () => {
    const doc = applyOps(target(), [
      { op: "insert", parent: null, node: { id: "f", type: "frame", layout: "horizontal", children: ["A", "B"].map((n) => kid(n.toLowerCase(), { name: n })) } },
      { op: "insert", parent: null, node: { id: "h", type: "frame", x: 300, width: 90, height: 90, children: [kid("c", { name: "C", x: 7.5, y: 8 }), kid("d", { name: "D" })] } },
    ]).doc;
    const out = cutPaste(doc, ["a", "c"], early);
    assert.deepEqual([names(out, "f"), names(out, "h"), placeOnPage(out, "C")], ["AB", "CD", [307.5, 8]]);
  });
}

test("un grupo vaciado al cortar vuelve entero: aspecto, hijas y puesto en el auto layout", () => {
  const doc = applyOps(target(), [{ op: "insert", parent: null, node: { id: "fila", type: "frame", layout: "horizontal", children: [
    kid("q", { name: "Q" }), { id: "g", type: "group", opacity: 0.5, children: [kid("a", { name: "A", x: 0, y: 0 }), kid("b", { name: "B", x: 0, y: 30 })] }, kid("z", { name: "Z" }),
  ] } }]).doc;
  for (const early of [true, false]) {
    const row = locate(cutPaste(doc, ["a", "b"], early), "fila")!.node.children!;
    assert.deepEqual(row.map((n) => n.type), ["rect", "group", "rect"]);
    assert.equal(row[1]!.opacity, 0.5);
    assert.deepEqual(row[1]!.children!.map((n) => [n.name, n.x ?? 0, n.y ?? 0]), [["A", 0, 0], ["B", 0, 30]]);
  }
});

test("en grupos anidados cada capa conserva su posición y el segundo ⌘V va 24 px más allá en su contenedor", () => {
  const doc = applyOps(target(), [{ op: "insert", parent: null, node: { id: "g", type: "group", x: 100, y: 0, children: [
    { id: "sub", type: "group", x: 0, y: 0, children: [kid("a", { name: "A", x: 0, y: 0 }), kid("b", { name: "B", x: 50, y: 0 })] }, kid("c", { name: "C", x: 100, y: 0 }),
  ] } }]).doc;
  for (const early of [true, false]) {
    const copied = cutNow(doc, ["a", "c"]);
    const without = applyOps(doc, [{ op: "delete", id: "a" }, { op: "delete", id: "c" }]).doc;
    if (!early) useEditor.setState({ doc: without });
    paste(copied);
    const one = applyOps(without, sentOps().at(-1)!.ops!).doc;
    assert.deepEqual(["A", "B", "C"].map((n) => placeOnPage(one, n)), [[100, 0], [150, 0], [200, 0]]);
    useEditor.setState({ doc: one });
    paste(copied);
    const again = sentOps().at(-1)!.ops! as Extract<Op, { op: "insert" }>[];
    assert.deepEqual(again.map((op) => op.parent), ["sub", "g"]);
    const nodes = again.map((op) => op.node as JavNode);
    const two = applyOps(one, again).doc;
    const at = (id: string) => { let l = locate(two, id), x = 0; while (l) { x += l.node.x ?? 0; l = l.parent ? locate(two, l.parent.id) : null; } return x; };
    assert.deepEqual(nodes.map((n) => at(n.id)), [124, 224]);
  }
});

test("cortar más de 40 capas y pegar antes del eco funciona", () => {
  const ids = Array.from({ length: 41 }, (_, i) => `k${i}`);
  const doc = applyOps(target(), [{ op: "insert", parent: null, node: { id: "caja", type: "frame", layout: "vertical", children: ids.map((id) => kid(id, { name: id })) } }]).doc;
  const copied = cutNow(doc, ids);
  paste(copied);
  assert.equal(sentOps().at(-1)!.ops!.length, 41);
  assert.equal(sentOps().at(-1)!.intent, "Pegar");
});

/** Confirma el último lote enviado y, si se pide, deja ver el documento ya cambiado. */
const confirmLast = async (show = true) => {
  const sent = sentOps().at(-1)! as Sent & { ref: string };
  const { doc, bound } = applyOps(useEditor.getState().doc!, sent.ops!) as { doc: JavDocument; bound?: Record<string, string> };
  const added = doc.pages[0]!.children.filter((n) => !locate(useEditor.getState().doc!, n.id)).map((n) => n.id);
  const ids = bound ?? Object.fromEntries(sent.ops!.flatMap((op, i) => ("as" in op && op.as ? [[op.as, added[i]!]] : [])));
  FakeSocket.last!.onmessage!({ data: JSON.stringify({ type: "ops:result", ref: sent.ref, ok: true, ids }) });
  await tick();
  if (show) useEditor.setState({ doc });
  await tick();
};

test("varios ⌘D seguidos esperan a la copia anterior; elegir otra capa olvida los pendientes", async () => {
  const doc = applyOps(target(), [{ op: "insert", parent: null, node: { id: "otra", type: "frame", x: 0, y: 900, width: 50, height: 50 } }]).doc;
  load(doc);
  useEditor.getState().setSelection(["screen"]);
  for (let i = 0; i < 3; i++) duplicateSelection();
  assert.equal(sentOps().length, 1);
  await confirmLast();
  assert.equal(sentOps().length, 2);
  await confirmLast();
  await confirmLast();
  assert.equal(sentOps().length, 3);
  assert.equal(useEditor.getState().doc!.pages[0]!.children.length, 5);

  load(doc, "app-2");
  useEditor.getState().setSelection(["screen"]);
  const from = sentOps().length;
  for (let i = 0; i < 3; i++) duplicateSelection();
  useEditor.getState().setSelection(["otra"]);
  duplicateSelection();
  assert.deepEqual(sentOps().slice(from).map((m) => (m.ops![0] as { id: string }).id), ["screen", "otra"]);
  await confirmLast();
  assert.equal(sentOps().length, from + 2);
});

test("grupo reconstruido: ⌘V otra vez antes del eco va a él, y tras deshacer se reconstruye de nuevo", () => {
  const doc = applyOps(target(), [{ op: "insert", parent: null, node: { id: "g", type: "group", x: 9, children: [kid("s"), { id: "sub", type: "group", x: 40, children: [kid("a"), kid("b", { x: 20 })] }] } }]).doc;
  const copied = cutNow(doc, ["a", "b"]);
  const without = echo();
  paste(copied);
  paste(copied);
  assert.deepEqual(sentOps().at(-1)!.ops!.map((op) => (op as { parent: string }).parent), ["sub", "sub"]);
  const one = applyOps(without, sentOps().at(-2)!.ops!).doc;
  useEditor.setState({ doc: one });
  useEditor.setState({ doc: without, selection: [] });
  paste(copied);
  const again = sentOps().at(-1)!.ops! as { parent: string; node: JavNode }[];
  assert.deepEqual([again.length, again[0]!.parent, again[0]!.node.id], [1, "g", "sub"]);
});

test("cortar de un subgrupo volteado conserva la posición de su hermana", () => {
  const doc = applyOps(target(), [{ op: "insert", parent: null, node: { id: "g", type: "group", children: [{ id: "sub", type: "group", flipX: true, children: [kid("a"), kid("b", { x: 50 })] }, kid("c", { name: "C", x: 200 })] } }]).doc;
  assert.deepEqual(placeOnPage(cutPaste(doc, ["a", "c"], true), "C"), [200, 0]);
});

test("elegidas en otro orden, las copias repetidas siguen el del flujo; un slot cortado con otra capa lo sigue siendo", () => {
  const row = applyOps(target(), [{ op: "insert", parent: null, node: { id: "fila", type: "frame", layout: "horizontal", children: ["A", "B", "C", "D"].map((n) => kid(n.toLowerCase(), { name: n })) } }]).doc;
  const copied = cutNow(row, ["c", "a"]);
  echo();
  paste(copied);
  echo();
  paste(copied);
  assert.equal(names(echo(), "fila"), "ABCACD");

  const comp = applyOps(target(), [
    { op: "insert", parent: null, node: kid("suelta") },
    { op: "insert", parent: null, node: { id: "comp", type: "frame", reusable: true, children: [{ id: "hueco", type: "frame", slot: {} }] } },
  ]).doc;
  assert.deepEqual(locate(cutPaste(comp, ["suelta", "hueco"], false), "comp")!.node.children![0]!.slot, {});
});

const groupDoc = () => applyOps(target(), [{ op: "insert", parent: null, node: { id: "grp", type: "group", children: [kid("ra"), kid("rb", { x: 20 })] } }]).doc;

test("el eco del corte entre dos ⌘V: el segundo va al grupo que se está reconstruyendo", () => {
  const doc = groupDoc(), copied = cutNow(doc, ["ra", "rb"]);
  const without = applyOps(doc, sentOps().at(-1)!.ops!).doc;
  paste(copied);
  const first = sentOps().at(-1)!.ops!, count = sentOps().length;
  useEditor.setState({ doc: without });
  paste(copied);
  assert.equal(sentOps().length, count + 1);
  const both = applyOps(applyOps(without, first).doc, sentOps().at(-1)!.ops!).doc;
  assert.equal(locate(both, "grp")!.node.children!.length, 4);
});

test("⌘Z y ⌘V seguidos: el pegado espera a que se confirme, aunque llegue antes un cambio ajeno", async () => {
  const copied = cutNow(groupDoc(), ["ra", "rb"]), without = echo();
  paste(copied);
  echo();
  const count = sentOps().length;
  undo();
  paste(copied);
  await tick();
  useEditor.setState({ doc: structuredClone(useEditor.getState().doc) });
  await tick();
  assert.equal(sentOps().length, count);
  useEditor.setState({ doc: without, selection: [] });
  const travel = FakeSocket.last!.sent.findLast((m) => m.type === "undo") as unknown as { ref: string };
  FakeSocket.last!.onmessage!({ data: JSON.stringify({ type: "ops:result", ref: travel.ref, ok: true }) });
  await tick();
  assert.equal(sentOps().length, count + 1);
  assert.equal(locate(applyOps(without, sentOps().at(-1)!.ops!).doc, "grp")!.node.children!.length, 2);
});

test("en un frame libre las copias repetidas conservan el orden de apilamiento", () => {
  const doc = applyOps(target(), [{ op: "insert", parent: null, node: { id: "libre", type: "frame", children: ["A", "B", "C", "D"].map((id) => kid(id, { name: id })) } }]).doc;
  const copied = cutNow(doc, ["C", "A"]);
  echo();
  paste(copied);
  echo();
  paste(copied);
  assert.equal(names(echo(), "libre"), "ABCDAC");
});

test("un slot dentro del grupo que se reconstruye lo sigue siendo", () => {
  const doc = applyOps(target(), [
    { op: "insert", parent: null, node: kid("suelta") },
    { op: "insert", parent: null, node: { id: "comp", type: "frame", reusable: true, children: [{ id: "grp", type: "group", children: [{ id: "hueco", type: "frame", slot: {} }] }] } },
  ]).doc;
  assert.deepEqual(locate(cutPaste(doc, ["suelta", "hueco"], false), "grp")!.node.children![0]!.slot, {});
});

test("⌥arrastrar con decimales y ⌘D: repite el mismo paso en todas", async () => {
  const doc = applyOps(target(), [{ op: "insert", parent: null, node: kid("ra", { x: 0.1, y: 20 }) }, { op: "insert", parent: null, node: kid("rb", { x: 21.1, y: 20 }) }]).doc;
  load(doc);
  useEditor.getState().setSelection(["ra", "rb"]);
  const done = duplicateAndSelect(altDuplicateOps(doc, { ra: { x: 10.3, y: 20 }, rb: { x: 31.3, y: 20 } }).ops, "Duplicar");
  await confirmLast();
  await done;
  duplicateSelection();
  assert.deepEqual(sentOps().at(-1)!.ops!.map((op) => (op as { props?: { x?: number } }).props?.x), [20.5, 41.5]);
  await confirmLast();
});

const textDoc = () => applyOps(target(), [{ op: "insert", parent: null, node: { type: "text", id: "tx", text: "t", fontSize: 16 } }]).doc;
const sentSize = () => (sentOps().at(-1)?.ops?.[0] as { props?: { fontSize?: number } } | undefined)?.props?.fontSize;

test("tamaño de texto: lo enviado sin conexión o cambiado por otra persona no cuenta como pendiente", () => {
  load(textDoc(), "fuera");
  useEditor.getState().setSelection(["tx"]);
  useEditor.setState({ connected: false });
  stepFontSize(1);
  useEditor.setState({ connected: true });
  stepFontSize(1);
  assert.equal(sentSize(), 17);
  stepFontSize(1);
  assert.equal(sentSize(), 18);

  const doc = textDoc();
  load(doc, "externo");
  useEditor.getState().setSelection(["tx"]);
  stepFontSize(1);
  useEditor.setState({ doc: applyOps(doc, [{ op: "update", id: "tx", props: { fontSize: 20 } }]).doc });
  useEditor.setState({ doc });
  stepFontSize(1);
  assert.equal(sentSize(), 17);
});

test("alinear con una bloqueada sin medir: vale su caja numérica", () => {
  const original = globalThis.document;
  try {
    globalThis.document = { querySelector: () => null } as unknown as Document;
    load(applyOps(target(), [{ op: "insert", parent: null, node: kid("l", { locked: true, x: 100, y: 0 }) }, { op: "insert", parent: null, node: kid("m", { x: 10, y: 0 }) }]).doc);
    useEditor.getState().setSelection(["l", "m"]);
    alignSelection("left");
    assert.deepEqual(sentOps().at(-1)!.ops, [{ op: "update", id: "m", props: { x: 100 } }]);
  } finally {
    globalThis.document = original;
  }
});

const withInstance = (extra = {}) => applyOps(target(), [
  { op: "insert", parent: null, node: { id: "comp", type: "frame", reusable: true, width: 40, height: 20, fill: "#ffffff" } },
  { op: "insert", parent: null, node: { id: "ins", type: "instance", ref: "comp", x: 100, y: 5, width: 60, ...extra } },
]).doc;

test("un componente con instancias no deja de serlo; sin ellas, sí", () => {
  load(withInstance());
  setReusable("comp", false);
  assert.equal(sentOps().length, 0);
  assert.match(useToasts.getState().toasts.at(-1)!.message, /Una capa usa este componente/);
  load(applyOps(withInstance(), [{ op: "delete", id: "ins" }]).doc);
  setReusable("comp", false);
  assert.deepEqual(sentOps().at(-1)!.ops, [{ op: "update", id: "comp", props: { reusable: null }, expectedUnused: true }]);
});

test("restablecer una instancia quita también su aspecto propio y conserva sitio y tamaño", () => {
  load(withInstance({ fill: "#ff0000" }));
  useEditor.getState().setSelection(["ins"]);
  resetInstance();
  const ins = locate(echo(), "ins")!.node;
  assert.deepEqual([ins.fill, ins.x, ins.width], [undefined, 100, 60]);
});

test("desvincular una instancia que es componente conserva las que dependen de ella", () => {
  load(applyOps(withInstance({ reusable: true }), [{ op: "insert", parent: null, node: { id: "nieta", type: "instance", ref: "ins" } }]).doc);
  useEditor.getState().setSelection(["ins"]);
  detachInstance();
  const doc = echo();
  assert.deepEqual([locate(doc, "ins")!.node.type, locate(doc, "ins")!.node.reusable], ["frame", true]);
});

test("⌥⌘K sobre capas que no son frames las envuelve en un componente", () => {
  const original = globalThis.document;
  try {
    globalThis.document = { querySelector: () => null } as unknown as Document;
    load(applyOps(target(), [{ op: "insert", parent: null, node: kid("ra", { name: "Rojo", x: 7, y: 9 }) }]).doc);
    useEditor.getState().setSelection(["ra"]);
    makeComponent();
  } finally {
    globalThis.document = original;
  }
  const [insert] = sentOps().at(-1)!.ops! as { node: JavNode }[];
  assert.deepEqual([insert!.node.type, insert!.node.name, insert!.node.reusable], ["frame", "Rojo", true]);
});

test("⌥⌘K con un frame y una capa suelta: los dos quedan como componentes en un lote", () => {
  const original = globalThis.document;
  try {
    globalThis.document = { querySelector: () => null } as unknown as Document;
    const doc = applyOps(target(), [{ op: "insert", parent: null, node: kid("suelta", { name: "Chapa", x: 500, y: 0 }) }]).doc;
    load(doc, "mixta");
    useEditor.getState().setSelection(["screen", "suelta"]);
    makeComponent();
    assert.equal(sentOps().length, 1);
    const next = applyOps(doc, sentOps()[0]!.ops!).doc;
    assert.deepEqual(next.pages[0]!.children.map((n) => [n.name, n.reusable]), [["Pantalla", true], ["Chapa", true]]);
  } finally {
    globalThis.document = original;
  }
});

test("quitar «Reutilizable» no deja vacía la instancia que alguien acaba de crear", () => {
  const doc = applyOps(target(), [{ op: "insert", parent: null, node: { id: "comp", type: "frame", reusable: true } }]).doc;
  load(doc, "carrera");
  setReusable("comp", false);
  const ops = sentOps().at(-1)!.ops!;
  assert.equal(locate(applyOps(doc, ops).doc, "comp")!.node.reusable, undefined);
  const used = applyOps(doc, [{ op: "insert", parent: null, node: { type: "instance", ref: "comp" } }]).doc;
  assert.throws(() => applyOps(used, ops), /sigue siendo reutilizable/);
});

test("tamaño de texto en móvil: dos pulsaciones antes del eco se guardan las dos", () => {
  const doc = applyOps(target(), [{ op: "insert", parent: null, node: { id: "web", type: "frame", width: 1440, height: 600, responsive: { enabled: true }, children: [{ id: "tx", type: "text", text: "t", fontSize: 16 }] } }]).doc;
  load(doc, "movil");
  useEditor.getState().setSelection(["tx"]);
  useResponsive.setState({ preview: { docId: "movil", rootId: "web", profile: "mobile", width: 390 } });
  try {
    stepFontSize(1);
    stepFontSize(1);
    stepFontSize(1);
    assert.equal(sentOps().length, 1);
    const first = applyOps(doc, sentOps()[0]!.ops!).doc;
    useEditor.setState({ doc: first });
    assert.equal(sentOps().length, 2);
    const last = applyOps(first, sentOps()[1]!.ops!).doc;
    assert.equal(locate(last, "tx")!.node.breakpoints!.mobile!.fontSize, 19);
  } finally {
    useResponsive.setState({ preview: null });
  }
});
