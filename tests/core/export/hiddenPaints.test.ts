import assert from "node:assert/strict";
import { test } from "node:test";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { exportReact } from "../../../src/core/export/exportReact.ts";
import { compactFill, compactShadows, compactStrokes } from "../../../src/core/model/paints.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

/** Capas ocultas con el ojo (`visible: false`): se conservan en el documento pero no salen en ninguna exportación. */

const rect = (extra: Record<string, unknown>): JavNode => ({ id: "r", type: "rect", name: "Caja", x: 0, y: 0, width: 80, height: 40, ...extra }) as unknown as JavNode;
const docWith = (node: JavNode): JavDocument => applyOps(starterDocument(), [{ op: "insert", node }]).doc;

const visible = rect({
  fill: [{ type: "solid", color: "#ff0000" }, { type: "solid", color: "#00ff00" }],
  stroke: [{ color: "#0000ff", width: 2 }, { color: "#ff00ff", width: 3 }],
  shadow: [{ x: 1, y: 2, blur: 3, color: "#123456" }, { x: 4, y: 5, blur: 6, color: "#abcdef" }],
});
const hidden = rect({
  fill: [{ type: "solid", color: "#ff0000" }, { type: "solid", color: "#00ff00", visible: false }],
  stroke: [{ color: "#0000ff", width: 2 }, { color: "#ff00ff", width: 3, visible: false }],
  shadow: [{ x: 1, y: 2, blur: 3, color: "#123456" }, { x: 4, y: 5, blur: 6, color: "#abcdef", visible: false }],
});

const html = (n: JavNode) => exportHtml(docWith(n), "r");
const tsx = (n: JavNode) => exportReact(docWith(n), "r").tsx;
const norm = (s: string) => s.toLowerCase();

test("HTML y React omiten relleno, borde y sombra ocultos, y los visibles siguen", () => {
  for (const out of [html(hidden), tsx(hidden)].map(norm)) {
    for (const gone of ["00ff00", "ff00ff", "abcdef"]) assert.ok(!out.includes(gone), `${gone} no debería salir`);
    for (const kept of ["ff0000", "0000ff", "123456"]) assert.ok(out.includes(kept), `${kept} debería salir`);
  }
  for (const out of [html(visible), tsx(visible)].map(norm)) {
    for (const kept of ["00ff00", "ff00ff", "abcdef"]) assert.ok(out.includes(kept), `${kept} debería salir`);
  }
});

test("todas las capas ocultas: sin color de relleno, borde ni sombra", () => {
  const all = rect({
    fill: [{ type: "solid", color: "#ff0000", visible: false }],
    stroke: [{ color: "#0000ff", width: 2, visible: false }],
    shadow: [{ x: 1, y: 2, blur: 3, color: "#123456", visible: false }],
  });
  for (const out of [html(all), tsx(all)].map(norm)) for (const gone of ["ff0000", "0000ff", "123456"]) assert.ok(!out.includes(gone), gone);
});

test("forma canónica: lo visible no guarda la clave y lo oculto sí; documentos viejos quedan igual", () => {
  assert.equal(compactFill([{ type: "solid", color: "#fff", visible: true }]), "#fff");
  assert.deepEqual(compactFill([{ type: "solid", color: "#fff", visible: false }]), [{ type: "solid", color: "#fff", visible: false }]);
  assert.deepEqual(compactStrokes([{ color: "#000", width: 1, visible: true }]), { color: "#000", width: 1 });
  assert.deepEqual(compactStrokes([{ color: "#000", width: 1, visible: false }]), { color: "#000", width: 1, visible: false });
  assert.deepEqual(compactShadows([{ x: 0, y: 1, blur: 2, color: "#000", visible: true }]), { x: 0, y: 1, blur: 2, color: "#000" });
  // Un documento sin `visible` sigue sin él tras una edición ajena (nadie añade claves neutras).
  const next = applyOps(docWith(visible), [{ op: "update", id: "r", props: { name: "Caja" } }]).doc.pages[0]!.children.find((c) => c.id === "r");
  assert.deepEqual(next, { ...visible });
  assert.ok(!JSON.stringify(next).includes("visible"));
});
