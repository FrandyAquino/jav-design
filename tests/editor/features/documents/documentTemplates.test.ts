import assert from "node:assert/strict";
import { test } from "node:test";
import { KITS } from "../../../../src/core/library/kits.ts";
import { blankDocument, starterDocument } from "../../../../src/core/library/starter.ts";
import { walk } from "../../../../src/core/model/tree.ts";
import { TEMPLATES, templateSize } from "../../../../src/editor/features/documents/documentTemplates.ts";

test("Nuevo documento ofrece Arc completo sin cargar los nodos del catálogo", () => {
  const arc = TEMPLATES.filter(item => item.id === "arc");
  assert.equal(arc.length, 1);
  assert.equal(arc[0]!.detail, "398 componentes y 9 ejemplos");
  const demo = KITS.arc!.demo;
  assert.equal(templateSize("arc"), `${demo.width} × ${demo.height}`);
});

test("las dimensiones y los componentes publicados corresponden a las plantillas reales", () => {
  const starter = starterDocument();
  const roots = starter.pages[0]!.children;
  const demo = roots.find(node => node.id === KITS.jav!.demo.id)!;
  let count = 0;
  walk(roots, node => { if (node.reusable) count++; });
  assert.equal(templateSize("starter"), `${demo.width} × ${demo.height}`);
  assert.equal(TEMPLATES[0].detail, `${count} componentes + dashboard de ejemplo`);
  const login = KITS.shadcn!.demo;
  assert.equal(templateSize("shadcn"), `${login.width} × ${login.height}`);
  assert.equal(templateSize("blank"), "Lienzo libre");
  assert.deepEqual(blankDocument("Nuevo").pages[0]?.children, []);
});
