import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../../src/core/model/types.ts";
import type { Op } from "../../../../src/core/operations/ops.ts";
import { dropLayer, startLayerDrag, useDnd } from "../../../../src/editor/features/layers/layerTreeState.ts";
import { connect, guardResponsiveOps } from "../../../../src/editor/services/net.ts";
import { pasteText } from "../../../../src/editor/state/pasteText.ts";
import { useResponsive } from "../../../../src/editor/state/responsive.ts";
import { useEditor } from "../../../../src/editor/state/store.ts";

// Lo que de verdad sale por el socket al soltar en Capas o pegar texto cuando el contexto cambia a mitad del gesto.

class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket;
  readyState = 1;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  sent: { type: string; docId?: string; page?: string; ops?: Op[] }[] = [];
  constructor() { FakeSocket.last = this; }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() { this.readyState = 3; }
}

const g = globalThis as Record<string, unknown>;
const saved = { WebSocket: g.WebSocket, location: g.location };
let dispose: (() => void) | undefined;
before(() => {
  g.WebSocket = FakeSocket;
  g.location = { protocol: "http:", host: "127.0.0.1", search: "", pathname: "/" };
  dispose = connect() as unknown as () => void;
});
after(() => { dispose?.(); Object.assign(g, saved); });

const sample = (): JavDocument => {
  const doc = blankDocument("Capas");
  doc.pages[0]!.children = [{ id: "f", type: "frame", children: [{ id: "a", type: "rect" }, { id: "b", type: "rect" }] }, { id: "g", type: "frame", children: [] }];
  return doc;
};
const ops = () => FakeSocket.last.sent.filter((m) => m.type === "ops");
const load = (docId: string, doc: JavDocument) => useEditor.setState({ doc, docId, pageId: doc.pages[0]!.id, selection: ["a"], connected: true });

test("soltar en Capas va al documento donde empezó o no va", async () => {
  load("A", sample());
  startLayerDrag("a");
  const from = useDnd.getState().from!;
  load("B", sample());
  await dropLayer(from, "b", "after");
  const moved = sample();
  moved.pages[0]!.children[1]!.children!.push(moved.pages[0]!.children[0]!.children!.shift()!);
  load("A", moved);
  await dropLayer(from, "b", "after");
  assert.equal(ops().length, 0, "ni a otro documento ni sobre una capa que otra persona ya movió");
  load("A", sample());
  await dropLayer(from, "b", "after");
  assert.equal(ops().length, 1);
  assert.equal(ops()[0]!.docId, "A");
  assert.deepEqual(ops()[0]!.ops, [{ op: "move", id: "a", parent: "f", index: 1, page: from.pageId, expectedPage: from.pageId, expectedParent: "f" }]);
});

test("la vista responsive conserva la condición de sitio de un arrastre", () => {
  const doc = sample();
  doc.pages[0]!.children[0]!.responsive = { enabled: true } as never;
  load("A", doc);
  useResponsive.getState().setPreview({ docId: "A", rootId: "f", profile: "mobile", width: 390 });
  const [op] = guardResponsiveOps([{ op: "update", id: "a", props: { x: 1 }, expectedParent: "f", expectedPage: "p" }])!;
  useResponsive.getState().setPreview(null);
  assert.ok(op!.op === "update" && op!.expectedResponsive !== undefined);
  assert.equal(op!.expectedParent, "f");
  assert.equal(op!.expectedPage, "p");
});

test("pegar texto sin conexión no deja elegida una capa que no existe", async () => {
  load("A", sample());
  FakeSocket.last.readyState = 3;
  const before = ops().length;
  assert.equal(pasteText("Abc"), true);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(useEditor.getState().selection, ["a"]);
  assert.equal(ops().length, before);
  FakeSocket.last.readyState = 1;
});

test("un SVG soltado va al documento donde se soltó y solo se elige si el servidor lo confirma", async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#f00"/></svg>';
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const file = { name: "logo.svg", size: svg.length, slice: () => ({ text: async () => svg, arrayBuffer: async () => new TextEncoder().encode(svg).buffer }), text: async () => { await gate; return svg; } };
  const { importSvgTexts, insertDroppedFiles } = await import("../../../../src/editor/state/importFiles.ts");
  load("A", sample());
  const before = ops().length;
  const dropping = insertDroppedFiles([file as unknown as File], { x: 0, y: 0 });
  await new Promise((r) => setTimeout(r, 20));
  load("B", sample());
  release();
  await dropping;
  assert.equal(ops().length, before, "nada llega al otro documento");
  FakeSocket.last.readyState = 3;
  await importSvgTexts([{ text: svg }], { x: 0, y: 0 });
  assert.deepEqual(useEditor.getState().selection, ["a"], "sin conexión la selección no cambia");
  FakeSocket.last.readyState = 1;
});
