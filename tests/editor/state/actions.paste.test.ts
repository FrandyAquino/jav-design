import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument, JavNode, Variable } from "../../../src/core/model/types.ts";
import { CLIPBOARD_MARK, pasteOps, type ClipboardPayload } from "../../../src/core/operations/edit.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { connect } from "../../../src/editor/services/net.ts";
import { paste } from "../../../src/editor/state/actions.ts";
import { cancelPasteConflict, choosePasteConflictMode, confirmPasteConflict, getPasteConflict, resetPasteConflictForTests } from "../../../src/editor/state/pasteConflicts.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { dismissToast, useToasts } from "../../../src/editor/state/toasts.ts";

// Spec 032 · D10 · T6: pegar entre documentos desde el editor (diálogo de conflictos y un solo lote).

interface Sent { type: string; ops?: Op[]; intent?: string; variables?: Record<string, Variable>; themes?: Record<string, unknown> }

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
