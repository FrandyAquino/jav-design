import assert from "node:assert/strict";
import { test } from "node:test";
import { applyOps } from "../../../../src/core/operations/ops.ts";
import type { JavDocument, JavNode } from "../../../../src/core/model/types.ts";
import { altPatch, semanticOptions, semanticPatch, semanticsState } from "../../../../src/editor/features/inspector/semanticsModel.ts";

function docWith(children: JavNode[]): JavDocument {
  const now = "2026-12-29T00:00:00.000Z";
  return { format: "jav", version: 2, name: "S", variables: {}, pages: [{ id: "p1", name: "P", children }], meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now } } as JavDocument;
}
const base = () => docWith([
  { id: "card", type: "frame", reusable: true, width: 200, height: 100, children: [{ id: "t", type: "text", text: "Hola", semantic: "h2" }] },
  { id: "t2", type: "text", text: "Otro", semantic: "h3" },
  { id: "img", type: "image", width: 10, height: 10, alt: "" },
  { id: "ico", type: "icon", icon: "star" },
  { id: "inst", type: "instance", ref: "card", x: 300 },
]);

test("selección múltiple: intersección de opciones y Mixto cuando difieren", () => {
  const s = semanticsState(base(), ["t", "t2"]);
  assert.equal(s.semantic, null);
  assert.ok(s.options.includes("h1") && !s.options.includes("nav"));
  const mixed = semanticsState(base(), ["card", "img"]);
  assert.deepEqual(mixed.options, [], "imagen no admite etiquetas: no se ofrece el selector");
  assert.equal(mixed.alt, true);
  assert.equal(mixed.altMode, null);
});

test("tipos sin soporte se cuentan y no reciben cambios", () => {
  const s = semanticsState(base(), ["t", "ico"]);
  assert.deepEqual(s.ids, ["t"]);
  assert.equal(s.unsupported, 1);
  assert.equal(semanticsState(base(), ["ico"]).ids.length, 0);
});

test("instancia: el interno muestra el valor heredado y el override escribe solo en la instancia", () => {
  let doc = base();
  assert.equal(semanticsState(doc, ["inst/t"]).semantic, "h2");
  doc = applyOps(doc, [{ op: "update", id: "inst/t", props: semanticPatch("h4") }]).doc;
  assert.equal(semanticsState(doc, ["inst/t"]).semantic, "h4");
  assert.equal(semanticsState(doc, ["t"]).semantic, "h2");
  doc = applyOps(doc, [{ op: "update", id: "inst/t", props: semanticPatch("none") }]).doc;
  assert.equal(semanticsState(doc, ["inst/t"]).semantic, "h2", "quitar el override vuelve al valor del componente");
  assert.equal(semanticsState(doc, ["inst/t"]).inInstance, true);
  assert.equal(semanticsState(doc, ["t"]).inInstance, false);
});

test("patches: quitar es null, decorativa es vacío, descrita limpia y rechaza vacía", () => {
  assert.deepEqual(semanticPatch("none"), { semantic: null });
  assert.deepEqual(altPatch("unset", ""), { alt: null });
  assert.deepEqual(altPatch("decorative", "x"), { alt: "" });
  assert.deepEqual(altPatch("described", "  Un\n perro\u0007 "), { alt: "Un perro" });
  assert.equal(altPatch("described", "   "), null);
  assert.equal(altPatch("described", "a".repeat(400))!.alt!.length, 256);
});

test("un valor actual que el tipo no ofrece se muestra igual, sin opciones de botón", () => {
  const doc = docWith([{ id: "t", type: "text", text: "x", semantic: "nav" }]);
  const opts = semanticOptions(semanticsState(doc, ["t"])).map((o) => o.value);
  assert.ok(opts.includes("nav"));
  assert.ok(!opts.some((v) => /button|^a$/.test(v)));
});

import { variantsFixture } from "../../../../scripts/check-react-export.ts";
import { locate } from "../../../../src/core/model/tree.ts";

test("avisos con instancias expandidas: el texto del componente da nombre al enlace; uno vacío u oculto avisa", () => {
  const named = variantsFixture();
  const screen = locate(named, "screen")!.node;
  screen.href = "#fuera";
  screen.children = [{ id: "s-tag", type: "instance", ref: "tag" }];
  assert.doesNotMatch(semanticsState(named, ["screen"]).issues.join(), /nombre accesible|No se pudo/);
  const hidden = variantsFixture();
  const s2 = locate(hidden, "screen")!.node;
  s2.href = "#fuera";
  s2.children = [{ id: "s-tag", type: "instance", ref: "tag", overrides: { "tag-text": { visible: false } } }];
  assert.match(semanticsState(hidden, ["screen"]).issues.join(), /no tendrá nombre accesible/);
});

test("lista con una instancia cuyo componente es un li: sin aviso de lista", () => {
  const doc = variantsFixture();
  locate(doc, "tag")!.node.semantic = "li";
  const screen = locate(doc, "screen")!.node;
  screen.semantic = "ul";
  screen.children = [{ id: "s-tag", type: "instance", ref: "tag" }];
  assert.deepEqual(semanticsState(doc, ["screen"]).issues, []);
});
