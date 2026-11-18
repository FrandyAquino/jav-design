import assert from "node:assert/strict";
import { test } from "node:test";
import { validateShareHtml } from "../../../src/core/export/shareHtml.ts";
import { siteDocument, siteFrame } from "../../../src/core/export/site.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";

test("sitio: las comparaciones responsive no permiten etiquetas, imports ni URLs hostiles", () => {
  const page = (css: string) => siteDocument("<script>privado</script>", `<style>${css}</style><div>Hola</div>`, []);
  assert.deepEqual(validateShareHtml(page("@media (width < 768px){.jav-r-a{font-size:12px}}"), { responsive: true }), { remote: 0, problems: [] });
  for (const css of ["</style><script>alert(1)</script><style>", "@import 'https://example.com/a.css';", "a{background:expression(alert(1))}", "@media (width < 666px){}", "a{background:u\\72l(https://example.com/a)}"]) {
    assert.ok(validateShareHtml(page(css), { responsive: true }).problems.length, css);
  }
  assert.equal(validateShareHtml(page('a{background:url("https://example.com/x")}'), { responsive: true }).remote, 1);
  assert.ok(validateShareHtml(page("@media (width < 768px){}")).problems.length, "el contrato de snapshots no cambia");
});

test("sitio: notas, páginas de librería, capas ocultas e hijos no son destinos", () => {
  const doc = blankDocument("Web");
  doc.pages[0]!.children = [{ id: "frame", type: "frame", children: [{ id: "child", type: "frame" }] }];
  assert.equal(siteFrame(doc, "frame").id, "frame");
  assert.throws(() => siteFrame(doc, "child"), /frame raíz/);
  doc.pages[0]!.children[0]!.note = true;
  assert.throws(() => siteFrame(doc, "frame"), /frame raíz/);
  delete doc.pages[0]!.children[0]!.note;
  doc.pages[0]!.children[0]!.visible = false;
  assert.throws(() => siteFrame(doc, "frame"), /frame raíz/);
  delete doc.pages[0]!.children[0]!.visible;
  doc.pages[0]!.library = "lib-fixture";
  assert.throws(() => siteFrame(doc, "frame"), /frame raíz/);
});
