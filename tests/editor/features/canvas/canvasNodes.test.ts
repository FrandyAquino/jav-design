import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { collectIds, locate } from "../../../../src/core/model/tree.ts";
import { applyOps } from "../../../../src/core/operations/ops.ts";
import { altDuplicateOps, pick, pickForDrag } from "../../../../src/editor/features/canvas/canvasNodes.ts";
import { withCopyAliases } from "../../../../src/editor/state/selectCopies.ts";

test("un frame raíz seleccionado se arrastra entero; un clic aún puede elegir su hijo", () => {
  const doc = blankDocument("Selección");
  doc.pages[0]!.children = [{ id: "frame", type: "frame", children: [{ id: "child", type: "rect" }] }];
  assert.equal(pick(doc, ["frame", "child"], ["frame"], false), "child");
  assert.deepEqual(pickForDrag(doc, ["frame", "child"], ["frame"], false, false), { id: "frame", clickTarget: "child" });
  assert.deepEqual(pickForDrag(doc, ["frame"], ["frame"], false, false), { id: "frame" });
  assert.deepEqual(pickForDrag(doc, ["frame", "child"], [], false, false), { id: "child" });
  assert.deepEqual(pickForDrag(doc, ["frame", "child"], ["frame"], true, false), { id: "frame", clickTarget: "child" });
  assert.deepEqual(pickForDrag(doc, ["frame", "child"], ["frame"], true, true), { id: "child" });
  assert.deepEqual(pickForDrag(doc, ["frame", "child"], ["frame"], false, true), { id: "child" });
});

test("el clic normal llega a la capa más profunda; una instancia se elige entera y el segundo clic entra en ella", () => {
  const doc = blankDocument("Selección");
  doc.pages[0]!.children = [{ id: "page", type: "frame", children: [
    { id: "card", type: "frame", children: [{ id: "title", type: "text", text: "Hola" }, { id: "btn", type: "instance", ref: "button" }] },
  ] }];
  // Sin selección, un clic llega de una vez al texto anidado (antes, ⌘clic).
  assert.equal(pick(doc, ["page", "card", "title"], [], true), "title");
  // La instancia es una pieza: primero entera, y con ella elegida el clic entra en su hijo.
  assert.equal(pick(doc, ["page", "card", "btn", "btn/label"], [], true), "btn");
  assert.equal(pick(doc, ["page", "card", "btn", "btn/label"], ["btn"], true), "btn/label");
  assert.equal(pick(doc, ["page", "card", "btn", "btn/label"], ["btn/icon"], true), "btn/label");
  // Con ⌘ sigue bajando un nivel por clic.
  assert.equal(pick(doc, ["page", "card", "title"], [], false), "card");
});

test("modelo de Figma (clic normal, sin ⌘): hijo directo del frame raíz, hermanas de la selección, el frame por su fondo", () => {
  const doc = blankDocument("Figma");
  doc.pages[0]!.children = [
    { id: "page", type: "frame", children: [
      { id: "hero", type: "frame", children: [{ id: "title", type: "text", text: "Hola" }, { id: "cta", type: "frame", children: [{ id: "cta-label", type: "text", text: "Ir" }] }] },
      { id: "footer", type: "frame", children: [{ id: "copy", type: "text", text: "©" }] },
    ] },
    { id: "other", type: "frame", children: [{ id: "o1", type: "rect" }] },
  ];
  // Nada elegido: el clic sobre el texto anidado elige el hijo de primer nivel del frame raíz.
  assert.equal(pick(doc, ["page", "hero", "cta", "cta-label"], [], false), "hero");
  // El fondo vacío del frame raíz (la ruta solo es el frame) lo elige a él.
  assert.equal(pick(doc, ["page"], [], false), "page");
  // Con «hero» elegido, un clic dentro lo conserva (doble clic entra).
  assert.equal(pick(doc, ["page", "hero", "title"], ["hero"], false), "hero");
  // Con «title» elegido, su hermana «cta» bajo el puntero se elige al mismo nivel.
  assert.equal(pick(doc, ["page", "hero", "cta", "cta-label"], ["title"], false), "cta");
  // Una hermana del frame raíz elegido... no: otro frame raíz vuelve a su primer nivel.
  assert.equal(pick(doc, ["other", "o1"], ["title"], false), "o1");
  // ⌘ (profundo) va a la más profunda.
  assert.equal(pick(doc, ["page", "hero", "cta", "cta-label"], [], true), "cta-label");
  // Con el frame raíz elegido, arrastrar lo mueve entero y un clic sin moverse elige el hijo.
  assert.deepEqual(pickForDrag(doc, ["page", "footer", "copy"], ["page"], false, false), { id: "page", clickTarget: "footer" });
});

test("⌥ al soltar: una copia en el destino; el original no se mueve; se saltan internos de instancia", () => {
  const doc = blankDocument("Alt");
  doc.pages[0]!.children = [{ id: "a", type: "rect", x: 0, y: 0 }, { id: "b", type: "rect", x: 10, y: 10 }];
  const plan = altDuplicateOps(doc, { a: { x: 40, y: 5 }, "inst/x": { x: 1 }, gone: { x: 3 } });
  assert.deepEqual(plan.originals, ["a"]);
  assert.deepEqual(plan.ops, [{ op: "duplicate", id: "a", props: { x: 40, y: 5 } }]);
  const { doc: after, bindings } = applyOps(doc, withCopyAliases(plan.ops));
  const copy = bindings["copia-0"]!;
  assert.ok(copy && copy !== "a");
  assert.equal(locate(after, copy)?.node.x, 40);
  assert.equal(locate(after, "a")?.node.x, 0);
});

test("dos personas duplican la misma capa: cada lote conoce el id de su copia", () => {
  const doc = blankDocument("Copias");
  doc.pages[0]!.children = [{ id: "a", type: "rect", name: "A", width: 10, height: 10 }];
  const ops = withCopyAliases([{ op: "duplicate", id: "a" }]);
  const theirs = applyOps(doc, ops);
  const mine = applyOps(theirs.doc, ops);
  assert.notEqual(mine.bindings["copia-0"], theirs.bindings["copia-0"]);
  assert.ok(locate(mine.doc, mine.bindings["copia-0"]!));
});

test("con un frame raíz elegido, un clic en el contenido de otro elige la capa, no el frame", () => {
  const doc = blankDocument("Raíces");
  doc.pages[0]!.children = [{ id: "card", type: "frame", children: [{ id: "rojo", type: "rect" }] }, { id: "lista", type: "frame", children: [] }];
  assert.equal(pick(doc, ["card", "rojo"], ["lista"], false), "rojo");
});

test("un clic sobre una capa de una selección múltiple la deja sola; con Mayús, no", () => {
  const doc = blankDocument("Varias");
  doc.pages[0]!.children = [{ id: "card", type: "frame", children: [{ id: "a", type: "rect" }, { id: "b", type: "rect" }] }];
  assert.deepEqual(pickForDrag(doc, ["card", "a"], ["a", "b"], false, false), { id: "a", clickTarget: "a" });
  assert.deepEqual(pickForDrag(doc, ["card", "a"], ["a", "b"], false, true), { id: "a" });
});
