import assert from "node:assert/strict";
import { test } from "node:test";
import { homeKitSource, inspectHomeSystem, parseHomeSystem, planHomeSystem } from "../../../src/core/library/homeSystemPlan.ts";
import { libraryUnits, MAX_SYNC_NODES } from "../../../src/core/library/shared.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { validateDocument } from "../../../src/core/model/schema.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

const NOW = "2026-12-16T18:00:00Z";
const instance = (id: string, ref: string): JavNode => ({ id, type: "instance", ref });
const component = (id: string, children: JavNode[] = []): JavNode => ({ id, name: id, type: "frame", reusable: true, children });
const project = (...roots: JavNode[]): JavDocument => {
  const doc = blankDocument("Proyecto fuente");
  doc.pages[0].children = roots;
  return doc;
};

test("conserva una dependencia transitiva válida de una categoría no elegida y excluye solo unidades rotas", () => {
  const doc = project(
    component("good", [instance("i-good", "kept")]),
    component("broken", [instance("i-broken", "broken-dependency")]),
    component("free"),
  );
  doc.pages.push({
    id: "extras", name: "Átomos", children: [
      component("kept"),
      component("broken-dependency", [instance("i-unknown", "missing-component")]),
      component("unrelated"),
    ],
  });
  const before = JSON.stringify(doc);
  const inv = inspectHomeSystem(parseHomeSystem(before, "Reserva"));
  assert.deepEqual(inv.groups.map(g => [g.name, g.count]), [["Página 1", 3], ["Átomos", 3]]);
  const selection = [inv.groups[0].id];
  assert.deepEqual(planHomeSystem(inv, "Sistema", selection, undefined, NOW), {
    kind: "missing", affected: 1, groupId: selection[0], missing: ["missing-component"], canUseArc: false,
  });
  const plan = planHomeSystem(inv, "Sistema", selection, "skip", NOW);
  assert.equal(plan.kind, "ready");
  assert.deepEqual(libraryUnits(plan.doc).map(unit => unit.id), ["good", "free", "kept"]);
  assert.equal(plan.linked, 1);
  assert.equal(locate(plan.doc, "i-good")?.node.ref, "kept");
  assert.equal(JSON.stringify(doc), before);
});

test("usa Arc por id exacto e importa kits con sus categorías y requisitos reales", () => {
  const arc = homeKitSource("arc");
  const first = libraryUnits(arc.primary)[0];
  const doc = project(component("with-arc", [instance("needs-arc", first.id)]));
  const inv = inspectHomeSystem(doc);
  const ids = inv.groups.map(g => g.id);
  const missing = planHomeSystem(inv, "Sistema", ids, undefined, NOW);
  assert.deepEqual(missing, { kind: "missing", affected: 1, groupId: ids[0], missing: [first.id], canUseArc: true });
  const plan = planHomeSystem(inv, "Sistema", ids, "arc", NOW);
  assert.equal(plan.kind, "ready");
  assert.ok(locate(plan.doc, first.id)?.node.reusable);
  assert.ok(Object.keys(plan.doc.variables).some(key => key.startsWith("arc.")));
  const catalog = inspectHomeSystem(arc.primary);
  assert.equal(catalog.groups.length, 9);
  const blocks = catalog.groups.find(group => group.name === "Bloques")!;
  const builtIn = planHomeSystem(catalog, "Bloques", [blocks.id], undefined, NOW);
  assert.equal(builtIn.kind, "ready");
  assert.ok(builtIn.linked > 0);
  assert.equal(builtIn.units, libraryUnits(builtIn.doc).length);
});

test("la excepción del catálogo no se concede a una unidad ajena con el mismo id que una de Arc", () => {
  const fake = project(component("arc-button", Array.from({length: MAX_SYNC_NODES}, (_, i) => ({id: "layer-" + i, type: "rect"}))));
  const inventory = inspectHomeSystem(fake);
  assert.throws(() => planHomeSystem(inventory, "Arc", inventory.groups.map(group => group.id), undefined, NOW), /5000 capas/);
});

test("repara por archivo adicional, manteniendo sus referencias y rechazando colisiones reales", () => {
  const missingInstance = instance("foreign", "external");
  missingInstance.overrides = { "external-child": { ref: "swap-target" } };
  const source = project(component("main-component", [missingInstance]));
  const inv = inspectHomeSystem(source);
  const ids = inv.groups.map(g => g.id);
  const partial = project(component("external", [instance("external-child", "basic")]), component("basic"));
  const missing = planHomeSystem(inv, "Sistema", ids, "file", NOW, partial);
  assert.equal(missing.kind, "missing");
  assert.deepEqual(missing.missing, ["swap-target"]);

  partial.pages[0].children.push(component("swap-target"));
  const result = planHomeSystem(inv, "Sistema", ids, "file", NOW, partial);
  assert.equal(result.kind, "ready");
  assert.equal(result.linked, 3);
  assert.equal(locate(result.doc, "foreign")?.node.overrides?.["external-child"].ref, "swap-target");
  assert.equal(locate(result.doc, "external-child")?.node.ref, "basic");
  assert.equal(validateDocument(result.doc), result.doc);
  partial.pages[0].children[2].children = [{ id: "foreign", type: "rect" }];
  assert.throws(() => planHomeSystem(inv, "Sistema", ids, "file", NOW, partial), /dos unidades/);
});

test("los textos de propiedades no son ids y el valor de intercambio sí es dependencia", () => {
  const button = component("button");
  button.componentProps = [
    { id: "text_value", name: "Texto", type: "text", default: "Texto" },
    { id: "swap_value", name: "Intercambio", type: "swap", default: "icon" },
  ];
  const useButton = instance("use-button", button.id);
  useButton.propValues = { text_value: "id-de-texto", swap_value: "different-icon" };
  const inv = inspectHomeSystem(project(component("layout", [useButton]), button, component("icon")));
  const out = planHomeSystem(inv, "Sistema", inv.groups.map(g => g.id), undefined, NOW);
  assert.equal(out.kind, "missing");
  assert.deepEqual(out.missing, ["different-icon"]);
});

test("una dependencia de una página enlazada se materializa sin arrastrar vínculos al proyecto de origen", () => {
  const doc = project(component("local", [instance("link", "labcd_atom")]));
  const dep = component("labcd_atom");
  dep.locked = true;
  dep.libraryRef = { lib: "lib-1234567890", id: "atom", hash: "0000000000000000" };
  doc.pages.push({ id: "hidden", name: "Librería", library: dep.libraryRef.lib, children: [dep] });
  const inv = inspectHomeSystem(doc);
  const out = planHomeSystem(inv, "Sistema", inv.groups.map(g => g.id), undefined, NOW);
  assert.equal(out.kind, "ready");
  assert.equal(out.linked, 1);
  assert.equal(locate(out.doc, "link")?.node.ref, "labcd_atom");
  assert.ok(locate(out.doc, "labcd_atom")?.node.reusable);
  assert.equal(locate(out.doc, "labcd_atom")?.node.libraryRef, undefined);
  assert.equal(locate(out.doc, "labcd_atom")?.node.locked, undefined);
  assert.equal(out.doc.libraries, undefined);
  assert.equal(dep.locked, true);
});

test("los v1 conservan el ref roto y los documentos con ids duplicados o demasiado anidados fallan", () => {
  const legacy = JSON.stringify({ format: "jav", version: 1, children: [component("root", [instance("needs", "lost")])] });
  const inv = inspectHomeSystem(parseHomeSystem(legacy, "Sistema anterior"));
  const out = planHomeSystem(inv, "Sistema", inv.groups.map(g => g.id), undefined, NOW);
  assert.equal(out.kind, "missing");
  assert.deepEqual(out.missing, ["lost"]);
  assert.throws(() => inspectHomeSystem(project(component("duplicate"), component("duplicate"))), /repetido/);
  assert.throws(() => parseHomeSystem("[".repeat(161) + "]".repeat(161), "X"), /anidado/);
  const oversized = inspectHomeSystem(project(component("large", [instance("too-long", "a".repeat(129))])));
  assert.throws(() => planHomeSystem(oversized, "Sistema", oversized.groups.map(g => g.id), undefined, NOW), /tamaño/);
});

test("no se ofrece Arc si la copia de dependencias repetiría un id del proyecto", () => {
  const arc = homeKitSource("arc").primary;
  const first = libraryUnits(arc)[0];
  const collision = locate(arc,first.id)!.node.children![0].id;
  const source = project(component("mine",[instance(collision,first.id)]));
  const inventory = inspectHomeSystem(source);
  const reply = planHomeSystem(inventory,"Conflicto",inventory.groups.map(group => group.id),undefined,NOW);
  assert.equal(reply.kind,"missing");
  assert.equal(reply.canUseArc,false);
});
