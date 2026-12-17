import assert from "node:assert/strict";
import { test } from "node:test";
import { KITS } from "../../../../src/core/library/kits.ts";
import { blankDocument, starterDocument } from "../../../../src/core/library/starter.ts";
import { walk } from "../../../../src/core/model/tree.ts";
import { ARC_OPTIONS, TEMPLATES, templateSize } from "../../../../src/editor/features/documents/documentTemplates.ts";

test("Nuevo documento conserva todas las opciones de Arc sin importar el catálogo en el formulario", () => {
  const kits = Object.values(KITS).filter(kit => kit.id === "arc" || kit.id.startsWith("arc-"));
  assert.deepEqual(ARC_OPTIONS, kits.map(({ id, name }) => ({ id, name })));
  for (const kit of kits) assert.equal(templateSize("arc", kit.id), `${kit.demo.width} × ${kit.demo.height ?? "auto"}`);
});

test("las dimensiones y los componentes publicados corresponden a las plantillas reales", () => {
  const starter = starterDocument();
  const roots = starter.pages[0]!.children;
  const demo = roots.find(node => node.id === KITS.jav!.demo.id)!;
  let count = 0;
  walk(roots, node => { if (node.reusable) count++; });
  assert.equal(templateSize("starter", "arc"), `${demo.width} × ${demo.height}`);
  assert.equal(TEMPLATES[0].detail, `${count} componentes + dashboard de ejemplo`);
  const login = KITS.shadcn!.demo;
  assert.equal(templateSize("shadcn", "arc"), `${login.width} × ${login.height}`);
  assert.equal(templateSize("blank", "arc"), "Lienzo libre");
  assert.deepEqual(blankDocument("Nuevo").pages[0]?.children, []);
});
