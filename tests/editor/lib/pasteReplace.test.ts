import assert from "node:assert/strict";
import { test } from "node:test";
import { CLIPBOARD_MARK, type ClipboardPayload } from "../../../src/core/operations/edit.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { planPasteReplace, replaceDisabledReason } from "../../../src/editor/lib/pasteReplace.ts";

const base = (): JavDocument =>
  applyOps(starterDocument(), [
    { op: "insert", node: { id: "a", type: "rect", x: 100, y: 100, width: 50, height: 50, name: "A" } },
    { op: "insert", node: { id: "b", type: "rect", x: 200, y: 100, width: 50, height: 50, name: "B" } },
    { op: "insert", node: { id: "c", type: "rect", x: 300, y: 100, width: 50, height: 50, name: "C", locked: true } },
    { op: "insert", node: { id: "box", type: "frame", x: 0, y: 400, width: 300, height: 200, children: [
      { id: "k1", type: "rect", x: 10, y: 20, width: 20, height: 20 },
      { id: "k2", type: "rect", x: 40, y: 20, width: 20, height: 20 },
    ] } },
    { op: "insert", node: { id: "comp", type: "frame", x: 0, y: 700, width: 50, height: 50, reusable: true } },
  ]).doc;

const clip = (doc: JavDocument, ...ids: string[]): ClipboardPayload => ({
  kind: CLIPBOARD_MARK,
  nodes: ids.map((id) => locate(doc, id)!.node) as JavNode[],
  bounds: {},
});
const nodeAt = (doc: JavDocument, id: string) => locate(doc, id)!.node;

test("reemplaza una capa por la copiada: mismo padre, índice y posición, en un solo lote", () => {
  const doc = base();
  const text = applyOps(doc, [{ op: "insert", node: { id: "src", type: "ellipse", x: 900, y: 900, width: 10, height: 10, name: "Nueva" } }]).doc;
  const result = planPasteReplace(text, "doc", clip(text, "src"), ["b"]);
  assert.ok("plan" in result);
  const index = locate(text, "b")!.index;
  const { doc: next } = applyOps(text, result.plan.ops);
  assert.equal(locate(next, "b"), null);
  const created = locate(next, result.plan.ids[0]!)!;
  assert.equal(created.node.type, "ellipse");
  assert.equal(created.index, index);
  assert.equal(created.parent, null);
  assert.deepEqual([created.node.x, created.node.y], [200, 100]);
  assert.equal(locate(next, "src") !== null, true);
});

test("dentro de un frame sin layout conserva padre e índice y las copias mantienen su separación", () => {
  const doc = base();
  const result = planPasteReplace(doc, "doc", clip(doc, "a", "b"), ["k1"]);
  assert.ok("plan" in result);
  const { doc: next } = applyOps(doc, result.plan.ops);
  const box = nodeAt(next, "box");
  assert.equal(box.children!.length, 3);
  assert.equal(box.children![2]!.id, "k2");
  const [first, second] = box.children!;
  assert.deepEqual([first!.x, first!.y], [10, 20]);
  assert.equal(second!.x! - first!.x!, 100);
  assert.equal(locate(next, "k1"), null);
});

test("una copia sustituye a cada capa elegida (varias capas, un solo lote)", () => {
  const doc = base();
  const result = planPasteReplace(doc, "doc", clip(doc, "a"), ["b", "k1"]);
  assert.ok("plan" in result);
  assert.equal(result.plan.ids.length, 2);
  assert.equal(new Set(result.plan.ids).size, 2);
  const { doc: next } = applyOps(doc, result.plan.ops);
  assert.equal(locate(next, "b"), null);
  assert.equal(locate(next, "k1"), null);
  assert.equal(nodeAt(next, "box").children!.length, 2);
});

test("varias copiadas y varias elegidas se niegan con un motivo", () => {
  const doc = base();
  const result = planPasteReplace(doc, "doc", clip(doc, "a", "b"), ["k1", "k2"]);
  assert.ok("problem" in result);
  assert.match(result.problem, /copia una sola/);
});

test("negativas claras: bloqueada, componente, hijo de instancia, sin selección, sin portapapeles", () => {
  const doc = base();
  const source = clip(doc, "a");
  const problem = (selection: string[], payload = source) => {
    const r = planPasteReplace(doc, "doc", payload, selection);
    assert.ok("problem" in r, selection.join());
    return r.problem;
  };
  assert.match(problem(["c"]), /bloqueada/);
  assert.match(problem(["comp"]), /componente/);
  assert.match(problem(["inst/hijo"]), /instancia/);
  assert.match(problem([]), /Elige la capa/);
  assert.match(problem(["a"], { ...source, nodes: [] }), /nada que pegar/);
  assert.match(problem(["fantasma"]), /ya no existe/);
  assert.equal(replaceDisabledReason(doc, ["a"]), undefined);
  assert.match(replaceDisabledReason(doc, ["c"])!, /bloqueada/);
});

test("un padre y su hijo elegidos a la vez: solo se reemplaza el padre", () => {
  const doc = base();
  const result = planPasteReplace(doc, "doc", clip(doc, "a"), ["box", "k1"]);
  assert.ok("plan" in result);
  assert.equal(result.plan.ids.length, 1);
  const { doc: next } = applyOps(doc, result.plan.ops);
  assert.equal(locate(next, "box"), null);
});

test("en auto layout la copia ocupa el mismo índice sin x/y; una capa absoluta conserva su posición", () => {
  const doc = applyOps(base(), [
    { op: "insert", node: { id: "row", type: "frame", layout: "horizontal", width: 300, height: 100, x: 0, y: 900, children: [
      { id: "r1", type: "rect", width: 20, height: 20 },
      { id: "r2", type: "rect", width: 20, height: 20 },
      { id: "r3", type: "rect", width: 20, height: 20, absolute: true, x: 5, y: 6 },
    ] } },
  ]).doc;
  const flow = planPasteReplace(doc, "doc", clip(doc, "a"), ["r1"]);
  assert.ok("plan" in flow);
  const afterFlow = applyOps(doc, flow.plan.ops).doc;
  const created = nodeAt(afterFlow, flow.plan.ids[0]!);
  assert.equal(created.x, undefined);
  assert.equal(locate(afterFlow, flow.plan.ids[0]!)!.index, 0);
  const abs = planPasteReplace(doc, "doc", clip(doc, "a"), ["r3"]);
  assert.ok("plan" in abs);
  const afterAbs = nodeAt(applyOps(doc, abs.plan.ops).doc, abs.plan.ids[0]!);
  assert.deepEqual([afterAbs.absolute, afterAbs.x, afterAbs.y], [true, 5, 6]);
});

test("conserva los ids de las raíces que asignó planPaste: los vínculos de prototipo entre copias siguen válidos", () => {
  const doc = applyOps(base(), [
    { op: "insert", node: { id: "f2", type: "frame", x: 600, y: 0, width: 200, height: 200 } },
    { op: "insert", node: { id: "f1", type: "frame", x: 900, y: 0, width: 200, height: 200, prototype: [{ trigger: "click", action: "navigate", targetId: "f2" }] } },
  ]).doc;
  const result = planPasteReplace(doc, "doc", clip(doc, "f1", "f2"), ["a"]);
  assert.ok("plan" in result);
  // Antes se regeneraban los ids después de remapear el vínculo y applyOps rechazaba el lote.
  const { doc: next } = applyOps(doc, result.plan.ops);
  const [newF1, newF2] = result.plan.ids.map((id) => nodeAt(next, id));
  assert.equal(newF1!.prototype?.[0]?.targetId, newF2!.id);
  assert.notEqual(newF2!.id, "f2");
});

test("sin x/y en la capa reemplazada (0,0) las copias se colocan desde ahí, no desde su origen", () => {
  const doc = applyOps(base(), [{ op: "insert", node: { id: "nx", type: "rect", width: 10, height: 10 } }]).doc;
  const result = planPasteReplace(doc, "doc", clip(doc, "a", "b"), ["nx"]);
  assert.ok("plan" in result);
  const next = applyOps(doc, result.plan.ops).doc;
  const [first, second] = result.plan.ids.map((id) => nodeAt(next, id));
  assert.deepEqual([first!.x, first!.y], [0, 0]);
  assert.deepEqual([second!.x, second!.y], [100, 0]);
});

test("varias copiadas sobre una capa absoluta en auto layout no se apilan: una sola traslación", () => {
  const doc = applyOps(base(), [
    { op: "insert", node: { id: "row", type: "frame", layout: "horizontal", width: 300, height: 100, x: 0, y: 900, children: [
      { id: "r1", type: "rect", width: 20, height: 20, absolute: true, x: 5, y: 6 },
    ] } },
  ]).doc;
  const result = planPasteReplace(doc, "doc", clip(doc, "a", "b"), ["r1"]);
  assert.ok("plan" in result);
  const next = applyOps(doc, result.plan.ops).doc;
  const [first, second] = result.plan.ids.map((id) => nodeAt(next, id));
  assert.deepEqual([first!.absolute, first!.x, first!.y], [true, 5, 6]);
  assert.deepEqual([second!.absolute, second!.x, second!.y], [true, 105, 6]);
});

test("la traslación usa la caja medida cuando la copiada no trae x/y (venía de un auto layout)", () => {
  const doc = base();
  const flowCopy = { id: "q", type: "rect", width: 10, height: 10 } as JavNode;
  const payload: ClipboardPayload = { kind: CLIPBOARD_MARK, nodes: [flowCopy], bounds: { q: { x: 300, y: 50, w: 10, h: 10 } } };
  const result = planPasteReplace(doc, "doc", payload, ["b"]);
  assert.ok("plan" in result);
  const created = nodeAt(applyOps(doc, result.plan.ops).doc, result.plan.ids[0]!);
  assert.deepEqual([created.x, created.y], [200, 100]);
});

test("rechaza antes de clonar lo que no cabe en un lote: operaciones y nodos", () => {
  const rects = Array.from({ length: 501 }, (_, i) => ({ op: "insert" as const, node: { id: `t${i}`, type: "rect" as const, x: i * 10, y: 2000, width: 5, height: 5 } }));
  const many = applyOps(base(), rects, { editor: true }).doc;
  // 501 objetivos × (1 inserción + 1 borrado) = 1002 > 1000.
  const sourceIds = Array.from({ length: 501 }, (_, i) => `t${i}`);
  const noOneCopy = planPasteReplace(many, "doc", clip(many, "a"), sourceIds);
  assert.ok("problem" in noOneCopy && /demasiadas/.test(noOneCopy.problem));
  // 3 objetivos × 1000 nodos = 3000 > 2000, sin llegar a planear.
  const big = { id: "big", type: "frame", children: Array.from({ length: 999 }, (_, i) => ({ id: `n${i}`, type: "rect" })) } as JavNode;
  const doc = base();
  const heavy = planPasteReplace(doc, "doc", { kind: CLIPBOARD_MARK, nodes: [big], bounds: {} }, ["a", "b", "box"]);
  assert.ok("problem" in heavy && /demasiadas/.test(heavy.problem));
});
