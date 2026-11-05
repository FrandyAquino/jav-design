import assert from "node:assert/strict";
import { test } from "node:test";
import {
  columnRects, DEFAULT_LAYOUT_GRID, LAYOUT_GRID_TYPE_MESSAGE, layoutGridProblem, MAX_PAGE_GUIDES, parsePageGuides, sameGuides,
} from "../../../src/core/model/canvasGuides.ts";
import { JavValidationError, parseNodeInput, parseUpdateProps, repairDocument, validateDocument } from "../../../src/core/model/schema.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { describeBatch } from "../../../src/core/operations/batchReport.ts";
import { applyDocumentDelta, createDocumentDelta } from "../../../src/core/operations/documentDelta.ts";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { exportReact } from "../../../src/core/export/exportReact.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

const frame = (extra: Record<string, unknown> = {}): JavNode =>
  ({ id: "f1", type: "frame", name: "F", x: 0, y: 0, width: 400, height: 300, children: [], ...extra }) as JavNode;

const docWith = (node: JavNode, guides?: unknown): JavDocument => {
  const d = starterDocument();
  d.pages = [{ id: "page-1", name: "Página 1", ...(guides !== undefined ? { guides } : {}), children: [node] } as JavDocument["pages"][number]];
  return d;
};

test("parsePageGuides: válidas, límites y mensajes con ruta", () => {
  assert.deepEqual(parsePageGuides([{ axis: "x", at: 10 }, { axis: "y", at: -4.5 }]), [{ axis: "x", at: 10 }, { axis: "y", at: -4.5 }]);
  assert.throws(() => parsePageGuides([{ axis: "z", at: 1 }]), /guides\[0\]\.axis/);
  assert.throws(() => parsePageGuides([{ axis: "x", at: Number.NaN }]), /guides\[0\]\.at/);
  assert.throws(() => parsePageGuides([{ axis: "x", at: 1e9 }]), /at/);
  assert.throws(() => parsePageGuides([{ axis: "x", at: 1, extra: 1 }]), /guides\[0\]/);
  assert.throws(() => parsePageGuides({}), /lista/);
  const many = Array.from({ length: MAX_PAGE_GUIDES + 1 }, (_, i) => ({ axis: "x", at: i }));
  assert.throws(() => parsePageGuides(many), new RegExp(`máximo ${MAX_PAGE_GUIDES}`));
});

test("sameGuides compara por valor y trata ausente como vacío", () => {
  assert.equal(sameGuides(undefined, []), true);
  assert.equal(sameGuides([{ axis: "x", at: 1 }], [{ axis: "x", at: 1 }]), true);
  assert.equal(sameGuides([{ axis: "x", at: 1 }], [{ axis: "y", at: 1 }]), false);
  assert.equal(sameGuides([{ axis: "x", at: 1 }], undefined), false);
});

test("columnRects: margen, medianil y columnas que no caben", () => {
  assert.deepEqual(columnRects(400, { count: 2, gutter: 20, margin: 10 }), [{ x: 10, w: 180 }, { x: 210, w: 180 }]);
  const twelve = columnRects(1440, DEFAULT_LAYOUT_GRID);
  assert.equal(twelve.length, 12);
  const last = twelve[11]!;
  assert.ok(Math.abs(last.x + last.w - (1440 - DEFAULT_LAYOUT_GRID.margin)) < 1e-9);
  assert.deepEqual(columnRects(40, { count: 4, gutter: 20, margin: 10 }), []);
  assert.equal(columnRects(100, { count: 1, gutter: 0, margin: 0 })[0]!.w, 100);
});

test("layoutGrid: solo frames, límites del esquema y fuera de overrides", () => {
  assert.equal(layoutGridProblem("frame", { layoutGrid: DEFAULT_LAYOUT_GRID }), null);
  assert.equal(layoutGridProblem("rect", { layoutGrid: DEFAULT_LAYOUT_GRID }), LAYOUT_GRID_TYPE_MESSAGE);
  assert.equal(layoutGridProblem("rect", { layoutGrid: null }), null);
  assert.deepEqual(parseNodeInput({ type: "frame", layoutGrid: { count: 3, gutter: 0, margin: 0, visible: false } }).layoutGrid, { count: 3, gutter: 0, margin: 0, visible: false });
  assert.throws(() => parseNodeInput({ type: "rect", layoutGrid: DEFAULT_LAYOUT_GRID }), /solo vale en nodos frame/);
  assert.throws(() => parseNodeInput({ type: "frame", layoutGrid: { count: 0, gutter: 0, margin: 0 } }), /count/);
  assert.throws(() => parseNodeInput({ type: "frame", layoutGrid: { count: 2.5, gutter: 0, margin: 0 } }), /count/);
  assert.throws(() => parseNodeInput({ type: "frame", layoutGrid: { count: 25, gutter: 0, margin: 0 } }), /count/);
  assert.throws(() => parseNodeInput({ type: "frame", layoutGrid: { count: 2, gutter: -1, margin: 0 } }), /gutter/);
  assert.throws(() => parseNodeInput({ type: "frame", layoutGrid: { count: 2, gutter: 0, margin: 1001 } }), /margin/);
  assert.throws(() => parseNodeInput({ type: "frame", layoutGrid: { count: 2, gutter: 0, margin: 0, color: "#f00" } }), /layoutGrid/);
  assert.throws(() => parseNodeInput({ type: "group", layoutGrid: DEFAULT_LAYOUT_GRID, children: [] }), JavValidationError);
  assert.throws(() => parseNodeInput({ type: "instance", ref: "c", overrides: { a: { layoutGrid: DEFAULT_LAYOUT_GRID } } }), /layoutGrid/);
  assert.deepEqual(parseUpdateProps({ layoutGrid: null }), { layoutGrid: null });
});

test("guías y rejilla: ida y vuelta por validateDocument y JSON sin perder campos", () => {
  const doc = docWith(frame({ layoutGrid: { count: 4, gutter: 16, margin: 8 } }), [{ axis: "x", at: 120 }, { axis: "y", at: 48.5 }]);
  const round = validateDocument(JSON.parse(JSON.stringify(doc)));
  assert.deepEqual(round.pages[0]!.guides, [{ axis: "x", at: 120 }, { axis: "y", at: 48.5 }]);
  assert.deepEqual(round.pages[0]!.children[0]!.layoutGrid, { count: 4, gutter: 16, margin: 8 });
  // Sin los campos opcionales el documento sigue igual (compatibilidad).
  const plain = validateDocument(JSON.parse(JSON.stringify(docWith(frame()))));
  assert.equal("guides" in plain.pages[0]!, false);
  assert.equal("layoutGrid" in plain.pages[0]!.children[0]!, false);
  assert.throws(() => validateDocument(JSON.parse(JSON.stringify(docWith(frame(), [{ axis: "x", at: "1" }])))), /pages\[0\]\.guides\[0\]\.at/);
  assert.throws(() => validateDocument(JSON.parse(JSON.stringify(docWith({ id: "r", type: "rect", layoutGrid: DEFAULT_LAYOUT_GRID } as JavNode)))), /layoutGrid/);
});

test("repairDocument descarta guías y rejillas inválidas sin tocar el resto", () => {
  const raw = docWith({ id: "r", type: "rect", width: 10, height: 10, layoutGrid: DEFAULT_LAYOUT_GRID } as JavNode, [{ axis: "q", at: 1 }]);
  const dropped = repairDocument(raw);
  assert.ok(dropped.includes("página page-1.guides"));
  assert.ok(dropped.includes("r.layoutGrid"));
  assert.equal(raw.pages[0]!.guides, undefined);
  assert.equal(raw.pages[0]!.children[0]!.width, 10);
  validateDocument(raw);
});

test("updatePage guides: escribe, vacía con [] o null, valida y es atómico con el resto del lote", () => {
  const start = docWith(frame());
  const g = [{ axis: "x" as const, at: 10 }, { axis: "y" as const, at: 20 }];
  const { doc, entries, bindings } = applyOps(start, [{ op: "updatePage", page: "page-1", props: { guides: g } }]);
  assert.deepEqual(doc.pages[0]!.guides, g);
  assert.equal(start.pages[0]!.guides, undefined, "no muta el original");
  assert.match(describeBatch(doc, entries, bindings).summary[0]!, /las guías de la página/);
  assert.equal("guides" in applyOps(doc, [{ op: "updatePage", page: "page-1", props: { guides: [] } }]).doc.pages[0]!, false);
  assert.equal("guides" in applyOps(doc, [{ op: "updatePage", page: "page-1", props: { guides: null } }]).doc.pages[0]!, false);
  // El fondo y las guías juntos; una inválida no deja la otra a medias.
  const both = applyOps(start, [{ op: "updatePage", page: "page-1", props: { background: "#FFFFFF", guides: g } }]);
  assert.match(describeBatch(both.doc, both.entries, both.bindings).summary[0]!, /el fondo y las guías/);
  assert.throws(() => applyOps(start, [{ op: "updatePage", page: "page-1", props: { background: "#FFFFFF", guides: [{ axis: "x", at: "a" }] } }]), /props\.guides/);
  assert.throws(() => applyOps(start, [{ op: "updatePage", page: "page-1", props: { guides: Array.from({ length: MAX_PAGE_GUIDES + 1 }, () => ({ axis: "x", at: 0 })) } }]), /máximo/);
  assert.throws(
    () => applyOps(start, [{ op: "update", id: "f1", props: { name: "Nuevo" } }, { op: "updatePage", page: "page-1", props: { guides: "x" } }]),
    /guides/,
  );
  assert.throws(() => applyOps(start, [{ op: "updatePage", page: "page-1", props: { other: 1 } }]), /background y guides/);
  assert.throws(() => applyOps(start, [{ op: "updatePage", page: "page-1", props: {} }]), /props\.guides/);
});

test("duplicatePage copia las guías", () => {
  const start = applyOps(docWith(frame()), [{ op: "updatePage", page: "page-1", props: { guides: [{ axis: "x", at: 5 }] } }]).doc;
  const copy = applyOps(start, [{ op: "duplicatePage", page: "page-1" }]).doc.pages[1]!;
  assert.deepEqual(copy.guides, [{ axis: "x", at: 5 }]);
  assert.notEqual(copy.guides, start.pages[0]!.guides);
});

test("update layoutGrid: solo frames, null la quita", () => {
  const start = docWith(frame());
  const on = applyOps(start, [{ op: "update", id: "f1", props: { layoutGrid: { count: 6, gutter: 10, margin: 0 } } }]).doc;
  assert.deepEqual(on.pages[0]!.children[0]!.layoutGrid, { count: 6, gutter: 10, margin: 0 });
  const off = applyOps(on, [{ op: "update", id: "f1", props: { layoutGrid: null } }]).doc;
  assert.equal("layoutGrid" in off.pages[0]!.children[0]!, false);
  const withRect = applyOps(start, [{ op: "insert", parent: "f1", node: { type: "rect", id: "r1", width: 10, height: 10 } }]).doc;
  assert.throws(() => applyOps(withRect, [{ op: "update", id: "r1", props: { layoutGrid: DEFAULT_LAYOUT_GRID } }]), /solo vale en nodos frame/);
});

test("documentDelta: cambiar solo las guías crea una página nueva", () => {
  const before = docWith(frame());
  const after = applyOps(before, [{ op: "updatePage", page: "page-1", props: { guides: [{ axis: "y", at: 3 }] } }]).doc;
  const next = applyDocumentDelta(before, createDocumentDelta(before, after));
  assert.notEqual(next.pages[0], before.pages[0]);
  assert.deepEqual(next.pages[0]!.guides, [{ axis: "y", at: 3 }]);
});

test("exportación: guías y rejilla no cambian el HTML", () => {
  const plain = docWith(frame());
  const helped = docWith(frame({ layoutGrid: { count: 4, gutter: 16, margin: 8 } }), [{ axis: "x", at: 10 }]);
  assert.equal(exportHtml(helped), exportHtml(plain));
  assert.deepEqual(exportReact(helped, "f1"), exportReact(plain, "f1"));
});
