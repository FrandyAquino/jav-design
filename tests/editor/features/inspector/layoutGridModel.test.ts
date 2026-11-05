import assert from "node:assert/strict";
import { test } from "node:test";
import { editLayoutGrid, newLayoutGrid, toggleLayoutGrid } from "../../../../src/editor/features/inspector/layoutGridModel.ts";
import { LayoutGridSchema } from "../../../../src/core/model/canvasGuides.ts";

test("newLayoutGrid es válida para el esquema y visible", () => {
  const g = newLayoutGrid();
  assert.equal(LayoutGridSchema.safeParse(g).success, true);
  assert.equal(g.visible, true);
});

test("editLayoutGrid valida, redondea y no recorta en silencio", () => {
  const g = newLayoutGrid();
  assert.deepEqual(editLayoutGrid(g, "count", 4.4), { grid: { ...g, count: 4 } });
  assert.deepEqual(editLayoutGrid(g, "gutter", 12.345), { grid: { ...g, gutter: 12.35 } });
  assert.match((editLayoutGrid(g, "count", 0) as { error: string }).error, /entre 1 y 24/);
  assert.match((editLayoutGrid(g, "margin", -1) as { error: string }).error, /Margen/);
  assert.match((editLayoutGrid(g, "gutter", 2000) as { error: string }).error, /Medianil/);
  assert.match((editLayoutGrid(g, "count", "$x") as { error: string }).error, /número/);
  for (const r of [editLayoutGrid(g, "count", 24), editLayoutGrid(g, "margin", 0)]) {
    assert.ok("grid" in r && LayoutGridSchema.safeParse(r.grid).success);
  }
});

test("toggleLayoutGrid conserva la configuración", () => {
  const g = { count: 3, gutter: 4, margin: 5 };
  assert.deepEqual(toggleLayoutGrid(g), { ...g, visible: false });
  assert.deepEqual(toggleLayoutGrid({ ...g, visible: false }), { ...g, visible: true });
});
