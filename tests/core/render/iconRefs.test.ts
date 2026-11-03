import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { iconRefsIn } from "../../../src/core/render/iconRefs.ts";
import { locate } from "../../../src/core/model/tree.ts";

test("iconRefsIn: iconos sueltos, instancias, overrides con iconSet y propiedad de intercambio; sin repetir", () => {
  const { doc } = applyOps(blankDocument("Refs"), [
    { op: "insert", node: { id: "ico-a", type: "frame", reusable: true, width: 20, height: 20, children: [{ id: "ico-a-g", type: "icon", icon: "home", iconSet: "material" }] } },
    { op: "insert", node: { id: "ico-b", type: "frame", reusable: true, width: 20, height: 20, children: [{ id: "ico-b-g", type: "icon", icon: "house", iconSet: "phosphor" }] } },
    {
      op: "insert",
      node: {
        id: "btn",
        type: "frame",
        reusable: true,
        componentProps: [{ id: "icono", name: "Icono", type: "swap", default: "ico-a" }],
        children: [
          { id: "btn-icon", type: "instance", ref: "ico-a", bind: { ref: "icono" } },
          { id: "btn-arrow", type: "icon", icon: "arrow-right" },
        ],
      },
    },
    {
      op: "insert",
      node: {
        id: "screen",
        type: "frame",
        children: [
          { id: "plain", type: "icon", icon: "arrow-right" },
          { id: "b1", type: "instance", ref: "btn" },
          { id: "b2", type: "instance", ref: "btn", propValues: { icono: "ico-b" } },
          { id: "b3", type: "instance", ref: "btn", overrides: { "btn-arrow": { icon: "arrow_forward", iconSet: "material" } } },
          { id: "dup", type: "icon", icon: "home", iconSet: "material" },
        ],
      },
    },
  ]);
  const screen = locate(doc, "screen")!.node;
  assert.deepEqual(iconRefsIn(doc, [screen]), [
    { set: "lucide", name: "arrow-right" },
    { set: "material", name: "home" },
    { set: "phosphor", name: "house" },
    { set: "material", name: "arrow_forward" },
  ]);
  assert.deepEqual(iconRefsIn(doc, []), []);
});

test("iconRefsIn resuelve un icono por variable", () => {
  const base = blankDocument("Var");
  base.variables["ic"] = { type: "string", value: "star" };
  const { doc } = applyOps(base, [{ op: "insert", node: { id: "v", type: "icon", icon: "$ic", iconSet: "phosphor" } }]);
  assert.deepEqual(iconRefsIn(doc, [locate(doc, "v")!.node]), [{ set: "phosphor", name: "star" }]);
});
