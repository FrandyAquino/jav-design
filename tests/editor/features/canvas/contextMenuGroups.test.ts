import assert from "node:assert/strict";
import { test } from "node:test";
import { groupMenu, type MenuEntry } from "../../../../src/editor/features/canvas/contextMenuGroups.ts";
import { buildMenu, type MenuItem } from "../../../../src/editor/features/canvas/contextMenuModel.ts";
import { starterDocument } from "../../../../src/core/library/starter.ts";

const labels = (sections: MenuEntry[][]) => sections.map((s) => s.map((e) => (e.kind === "submenu" ? `${e.label} ▸` : e.label)));

test("el menú de una capa agrupa familias en submenús sin perder ninguna acción", () => {
  const doc = starterDocument();
  const frame = doc.pages[0]!.children.find((n) => n.type === "frame")!;
  const flat = buildMenu(doc, [frame.id], () => null, true);
  const grouped = groupMenu(flat);
  // Ninguna acción se pierde ni se duplica, y conservan su orden dentro de cada submenú.
  const actions = (items: MenuItem[]) => items.map((i) => i.action);
  const expanded = grouped.flat().flatMap((e) => (e.kind === "submenu" ? actions(e.items) : [e.action]));
  assert.deepEqual([...expanded].sort(), actions(flat.flat()).sort());
  const top = grouped.flat().length;
  assert.ok(top <= flat.flat().length - 10, `debe haber bastantes menos filas: ${top} de ${flat.flat().length}`);
  const names = labels(grouped).flat();
  for (const sub of ["Seleccionar ▸", "Agrupar y envolver ▸", "Voltear y girar ▸", "Orden ▸", "Copiar y exportar ▸", "Agente ▸"]) assert.ok(names.includes(sub), `falta ${sub}: ${names.join(" | ")}`);
  for (const plain of ["Copiar", "Pegar", "Duplicar", "Renombrar", "Borrar"]) assert.ok(names.includes(plain));
  const order = grouped.flat().find((e) => e.kind === "submenu" && e.id === "order") as Extract<MenuEntry, { kind: "submenu" }>;
  assert.deepEqual(actions(order.items), ["front", "forward", "backward", "back"]);
});

test("una familia con una sola opción se queda plana y un submenú sin opciones posibles se desactiva", () => {
  const solo: MenuItem[][] = [[{ action: "askAgent", label: "Preguntar al agente" }, { action: "zoomSelection", label: "Zoom" }]];
  assert.deepEqual(labels(groupMenu(solo)), [["Preguntar al agente", "Zoom"]]);
  const blocked: MenuItem[][] = [[
    { action: "flipH", label: "Voltear en horizontal", disabled: "Bloqueadas" },
    { action: "flipV", label: "Voltear en vertical", disabled: "Bloqueadas" },
  ]];
  const [entry] = groupMenu(blocked)[0]!;
  assert.equal(entry!.kind, "submenu");
  assert.equal(entry!.kind === "submenu" && entry.disabled, "Bloqueadas");
  const partly = groupMenu([[{ action: "flipH", label: "H", disabled: "x" }, { action: "flipV", label: "V" }]])[0]![0]!;
  assert.equal(partly.kind === "submenu" && partly.disabled, undefined);
});

test("el lienzo vacío no cambia", () => {
  const doc = starterDocument();
  const flat = buildMenu(doc, [], () => null, true);
  assert.deepEqual(labels(groupMenu(flat)), flat.map((s) => s.map((i) => i.label)));
});
