import assert from "node:assert/strict";
import { test } from "node:test";
import { applyOps } from "../../../../src/core/operations/ops.ts";
import { starterDocument } from "../../../../src/core/library/starter.ts";
import { buildMenu, type MenuItem } from "../../../../src/editor/features/canvas/contextMenuModel.ts";

const noParent = () => null;
const flat = (sections: MenuItem[][]) => sections.flat();
const item = (sections: MenuItem[][], action: MenuItem["action"]) => flat(sections).find((i) => i.action === action);

test("lienzo vacío: pegar, seleccionar todo, ajustar y paneles", () => {
  const menu = buildMenu(starterDocument(), [], noParent, true);
  assert.deepEqual(flat(menu).map((i) => i.action), ["paste", "selectAll", "fit", "togglePanels"]);
  assert.equal(item(menu, "togglePanels")!.label, "Ocultar paneles");
  assert.equal(item(buildMenu(starterDocument(), [], noParent, false), "togglePanels")!.label, "Mostrar paneles");
});

test("instancia: acciones de componente; restablecer solo con cambios", () => {
  const doc = starterDocument();
  const menu = buildMenu(doc, ["cta"], noParent, true);
  assert.equal(item(menu, "goToComponent")!.disabled, undefined);
  assert.equal(item(menu, "detach")!.disabled, undefined);
  assert.equal(item(menu, "resetInstance")!.disabled, undefined, "cta trae overrides");
  assert.equal(item(menu, "makeComponent"), undefined);
  const plain = buildMenu(doc, ["stat-1"], noParent, true);
  assert.match(item(plain, "resetInstance")!.disabled!, /no tiene cambios/);
});

test("ocultar y bloquear cambian de texto según la selección", () => {
  const doc = applyOps(starterDocument(), [{ op: "update", id: "cta", props: { locked: true, visible: false } }]).doc;
  const menu = buildMenu(doc, ["cta"], noParent, true);
  assert.equal(item(menu, "toggleLock")!.label, "Desbloquear");
  assert.equal(item(menu, "toggleVisible")!.label, "Mostrar");
});

test("hijo de instancia: solo mirar; contenedor según parentOf", () => {
  const menu = buildMenu(starterDocument(), ["cta/btn-label"], () => "cta", true);
  assert.ok(item(menu, "copy")!.disabled);
  assert.ok(item(menu, "delete")!.disabled);
  assert.equal(item(menu, "selectParent")!.disabled, undefined);
  assert.equal(item(menu, "zoomSelection")!.disabled, undefined);
});
