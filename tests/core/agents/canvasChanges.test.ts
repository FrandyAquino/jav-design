import assert from "node:assert/strict";
import { test } from "node:test";
import { canvasChanges } from "../../../src/core/agents/canvasChanges.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";

test("un cambio de contenedor sin cambios de propiedades señala la capa que se movió", () => {
  const before = blankDocument("Traslado");
  const page = before.pages[0]!;
  before.pages.push({ id: "second", name: "Segunda", children: [] });
  page.children = [
    { id: "a", type: "frame", layout: "none", width: 100, height: 100, children: [
      { id: "label", type: "rect", width: 10, height: 10, fill: "#123456" },
    ] },
    { id: "b", type: "frame", layout: "none", x: 200, width: 100, height: 100, children: [] },
  ];
  const moved = applyOps(before, [{ op: "move", id: "label", parent: "b" }]).doc;
  assert.deepEqual(canvasChanges(before, moved, page.id)?.nodeIds, ["label"]);
  const raised = applyOps(moved, [{ op: "move", id: "label", parent: null }]).doc;
  assert.deepEqual(canvasChanges(moved, raised, page.id)?.nodeIds, ["label"]);
  const across = applyOps(raised, [{ op: "move", id: "label", parent: null, page: "second" }]).doc;
  for (const pageId of [page.id, "second"]) {
    assert.deepEqual(canvasChanges(raised, across, pageId), { pageId, nodeIds: ["label"], backgroundChanged: false });
  }
  const renamed = applyOps(moved, [{ op: "update", id: "b", props: { name: "Destino" } }]).doc;
  assert.equal(canvasChanges(moved, renamed, page.id), undefined);
});
