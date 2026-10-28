import assert from "node:assert/strict";
import { test } from "node:test";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { findResolved } from "../../../src/core/render/resolve.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { locate, walk } from "../../../src/core/model/tree.ts";

test("el documento inicial no repite ids", () => {
  const seen = new Map<string, number>();
  walk(starterDocument().pages[0].children, (n) => {
    seen.set(n.id, (seen.get(n.id) ?? 0) + 1);
  });
  assert.deepEqual([...seen].filter(([, n]) => n > 1), []);
});

test("insert con alias y anidado", () => {
  const { doc, bindings } = applyOps(starterDocument(), [
    { op: "insert", node: { type: "frame", name: "Pantalla", x: 2000, width: 390, height: 844, layout: "vertical" }, as: "screen" },
    { op: "insert", parent: "@screen", node: { type: "text", text: "Hola Jav", as: "title" } },
  ]);
  const screen = locate(doc, bindings.screen)!.node;
  assert.equal(screen.children?.length, 1);
  assert.equal(screen.children?.[0].id, bindings.title);
});

test("lote atómico: un error no deja cambios", () => {
  const original = starterDocument();
  assert.throws(
    () => applyOps(original, [{ op: "insert", node: { type: "rect" } }, { op: "delete", id: "no-existe" }]),
    /op\[1\]/,
  );
  assert.equal(original.pages[0].children.length, 2);
});

test("props inválidas dan error claro", () => {
  assert.throws(() => applyOps(starterDocument(), [{ op: "insert", node: { type: "text", colour: "red" } }]), /colour/);
  assert.throws(() => applyOps(starterDocument(), [{ op: "insert", node: { type: "rect", children: [] } }]), /solo los frames/);
});

test("update sobre hijo de instancia crea override", () => {
  const { doc } = applyOps(starterDocument(), [{ op: "update", id: "cta/btn-label", props: { text: "Publicar" } }]);
  assert.equal(findResolved(doc, "cta/btn-label")?.text, "Publicar");
  assert.equal(locate(doc, "cta")!.node.overrides?.["btn-label"]?.text, "Publicar");
});

test("duplicate, move y null borra props", () => {
  const { doc, bindings } = applyOps(starterDocument(), [
    { op: "duplicate", id: "stat-1", as: "copy", props: { width: null } },
    { op: "move", id: "@copy", parent: "recent", index: 0 },
  ]);
  const moved = locate(doc, bindings.copy)!;
  assert.equal(moved.parent?.id, "recent");
  assert.equal(moved.node.width, undefined);
  assert.throws(() => applyOps(doc, [{ op: "move", id: "main", parent: "stats" }]), /dentro de sí mismo/);
});

test("export HTML resuelve variables e instancias", () => {
  const html = exportHtml(starterDocument(), "jav-dashboard");
  assert.match(html, /Hola, Jav/);
  assert.match(html, /Componentes Jav/);
  assert.match(html, /#5B4BFF/);
  assert.doesNotMatch(html, /\$jav\./);
});

test("una instancia a un componente inexistente falla con el índice de la op", () => {
  assert.throws(
    () => applyOps(starterDocument(), [{ op: "insert", node: { type: "rect" } }, { op: "insert", node: { type: "instance", ref: "nope" } }]),
    /op\[1\]: componente "nope" no existe/,
  );
});
