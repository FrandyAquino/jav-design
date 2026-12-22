import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { pick, pickForDrag } from "../../../../src/editor/features/canvas/canvasNodes.ts";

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
