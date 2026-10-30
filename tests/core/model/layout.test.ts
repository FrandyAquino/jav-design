import assert from "node:assert/strict";
import { test } from "node:test";
import { clampSize, CONSTRAINTS_X, CONSTRAINTS_Y, effectiveParentLayout, freeChildren, isFreeChild, sizeLimits } from "../../../src/core/model/layout.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { expandInstance } from "../../../src/core/render/resolve.ts";

const free: JavNode = { id: "free", type: "frame", children: [] };
const row: JavNode = { id: "row", type: "frame", layout: "horizontal", children: [] };
const col: JavNode = { id: "col", type: "frame", layout: "vertical", children: [] };
const none: JavNode = { id: "none", type: "frame", layout: "none", children: [] };
const child: JavNode = { id: "c", type: "rect" };
const abs: JavNode = { id: "a", type: "rect", absolute: true };

test("isFreeChild", () => {
  assert.equal(isFreeChild(child, null), true); // raíz
  assert.equal(isFreeChild(abs, null), true); // absolute en la raíz = libre
  assert.equal(isFreeChild(child, free), true); // frame sin layout
  assert.equal(isFreeChild(child, none), true);
  assert.equal(isFreeChild(abs, free), true); // absolute en frame libre = libre
  assert.equal(isFreeChild(child, row), false); // en el flujo
  assert.equal(isFreeChild(child, col), false);
  assert.equal(isFreeChild({ ...child, absolute: false }, row), false);
  assert.equal(isFreeChild(abs, row), true);
  assert.equal(isFreeChild(abs, col), true);
});

test("effectiveParentLayout", () => {
  assert.equal(effectiveParentLayout(child, "horizontal"), "horizontal");
  assert.equal(effectiveParentLayout(child, "vertical"), "vertical");
  assert.equal(effectiveParentLayout(abs, "horizontal"), "none");
  assert.equal(effectiveParentLayout(abs, "vertical"), "none");
  assert.equal(effectiveParentLayout(abs, "root"), "root");
  assert.equal(effectiveParentLayout(abs, "none"), "none");
  assert.equal(effectiveParentLayout(child, "root"), "root");
});

test("freeChildren: libre → todos; auto layout → solo absolute", () => {
  const kids = [child, abs, { ...child, id: "c2" }];
  assert.deepEqual(freeChildren({ ...free, children: kids }).map((n) => n.id), ["c", "a", "c2"]);
  assert.deepEqual(freeChildren({ ...none, children: kids }).map((n) => n.id), ["c", "a", "c2"]);
  assert.deepEqual(freeChildren({ ...row, children: kids }).map((n) => n.id), ["a"]);
  assert.deepEqual(freeChildren({ id: "x", type: "frame" }), []);
});

test("clampSize y sizeLimits", () => {
  assert.equal(clampSize({}, "width", 123), 123);
  assert.equal(clampSize({ minWidth: 150 }, "width", 100), 150);
  assert.equal(clampSize({ maxWidth: 250 }, "width", 300), 250);
  assert.equal(clampSize({ maxWidth: 250 }, "height", 300), 300); // otro eje
  assert.equal(clampSize({ minHeight: 10, maxHeight: 20 }, "height", 15), 15);
  assert.equal(clampSize({ minWidth: 300, maxWidth: 200 }, "width", 250), 300); // min > max → gana el mínimo
  assert.equal(clampSize({ minWidth: 0 }, "width", 0), 0);
  assert.deepEqual(sizeLimits({}), {});
  assert.deepEqual(sizeLimits({ minWidth: 1, maxWidth: 2, minHeight: 0, maxHeight: 4 }), { minW: 1, maxW: 2, minH: 0, maxH: 4 });
});

test("CONSTRAINTS_X / CONSTRAINTS_Y", () => {
  assert.deepEqual([...CONSTRAINTS_X], ["left", "right", "stretch", "center", "scale"]);
  assert.deepEqual([...CONSTRAINTS_Y], ["top", "bottom", "stretch", "center", "scale"]);
});

function docWith(children: JavNode[]): JavDocument {
  return {
    format: "jav",
    version: 2,
    name: "t",
    variables: {},
    pages: [{ id: "page-1", name: "Página 1", children }],
    meta: { createdWith: "Jav Design", createdAt: "x", updatedAt: "x" },
  };
}

test("expandInstance: la raíz no hereda absolute/constraint* del componente pero sí mín./máx.", () => {
  const comp: JavNode = {
    id: "comp", type: "frame", reusable: true, absolute: true, constraintX: "right", constraintY: "bottom",
    maxWidth: 320, minHeight: 40, children: [{ id: "h", type: "rect", absolute: true }],
  };
  const inst: JavNode = { id: "i", type: "instance", ref: "comp" };
  const d = docWith([comp, inst]);
  const root = expandInstance(d, inst)!;
  assert.equal(root.absolute, undefined);
  assert.equal(root.constraintX, undefined);
  assert.equal(root.constraintY, undefined);
  assert.equal(root.maxWidth, 320);
  assert.equal(root.minHeight, 40);
  assert.equal(root.children![0].absolute, true); // los hijos internos sí conservan absolute
  assert.equal(comp.absolute, true); // el componente no se toca
});

test("expandInstance: la instancia con absolute, constraints y límites los conserva", () => {
  const comp: JavNode = { id: "comp", type: "frame", reusable: true, maxWidth: 320, constraintX: "right", children: [] };
  const inst: JavNode = { id: "i", type: "instance", ref: "comp", absolute: true, constraintX: "center", constraintY: "scale", maxWidth: 100, minWidth: 10 };
  const root = expandInstance(docWith([comp, inst]), inst)!;
  assert.equal(root.absolute, true);
  assert.equal(root.constraintX, "center");
  assert.equal(root.constraintY, "scale");
  assert.equal(root.maxWidth, 100);
  assert.equal(root.minWidth, 10);
});
