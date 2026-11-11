import assert from "node:assert/strict";
import { test } from "node:test";
import { deckOps, DeckSchema } from "../../../src/core/library/decks.ts";
import { STYLES } from "../../../src/core/library/styles/index.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { collectIds } from "../../../src/core/model/tree.ts";

const slides = ["portada", "seccion", "contenido", "cierre"].map((template) => ({ template, title: "Una idea clara", body: "Contexto y siguiente paso", bullets: template === "contenido" ? ["Una evidencia", "Una decisión"] : [] }));
test("cuatro plantillas editables, todos los estilos y modos, sin tocar diseños ni variables", () => {
  for (const style of STYLES) for (const mode of ["claro", "oscuro"]) {
    const doc = starterDocument();
    const original = structuredClone(doc);
    const ops = deckOps({ style: style.id, mode, slides }, { page: doc.pages[0]!.id, x: 40, y: 80 });
    assert.deepEqual(ops, deckOps({ style: style.id, mode, slides }, { page: doc.pages[0]!.id, x: 40, y: 80 }));
    const r = applyOps(doc, ops);
    const roots = r.doc.pages[0]!.children.slice(-4);
    assert.equal(roots.length, 4);
    roots.forEach((n, i) => {
      assert.equal(n.width, 1280); assert.equal(n.height, 720);
      assert.equal(n.x, 40 + i * 1360); assert.equal(n.y, 80);
      assert.equal(n.fill, style.palette[mode as "claro"].bg);
      assert.ok(n.children?.some((c) => c.type === "text" && c.text === "Una idea clara"));
      assert.ok(n.children?.every((c) => c.type === "text" || c.type === "rect"));
    });
    assert.deepEqual(r.doc.variables, doc.variables);
    assert.deepEqual(r.doc.themes, doc.themes);
    assert.deepEqual(doc, original);
    assert.deepEqual(r.doc.pages[0]!.children.slice(0, -4), doc.pages[0]!.children);
    const again = applyOps(r.doc, ops);
    assert.equal(collectIds(again.doc).size - collectIds(r.doc).size, r.changed.length);
  }
});
test("estructura y límites rechazan entrada desconocida, excesiva o incompatible", () => {
  const valid = { style: "editorial", slides };
  assert.ok(DeckSchema.safeParse(valid).success);
  for (const input of [
    { ...valid, style: "constructor" }, { ...valid, mode: "auto" }, { ...valid, slides: [] },
    { ...valid, slides: Array(31).fill(slides[0]) },
    { ...valid, slides: [{ template: "otro", title: "Hola" }] },
    { ...valid, slides: [{ template: "portada", title: "x".repeat(81) }] },
    { ...valid, slides: [{ template: "contenido", title: " ", bullets: ["a"] }] },
    { ...valid, slides: [{ template: "contenido", title: "Hola", bullets: Array(5).fill("a") }] },
    { ...valid, slides: [{ template: "portada", title: "Hola", bullets: ["a"] }] },
    { ...valid, slides: [{ template: "contenido", title: "Hola", body: "x".repeat(241) }] },
    { ...valid, slides: [{ template: "portada", title: "Hola", html: "no" }] },
  ]) assert.equal(DeckSchema.safeParse(input).success, false, JSON.stringify(input));
  assert.throws(() => deckOps(valid, { page: "p", x: Infinity, y: 0 }));
});
