import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { transformSync } from "esbuild";
import { exportReact } from "../../../src/core/export/exportReact.ts";
import type { JavDocument, JavNode, Overflow } from "../../../src/core/model/types.ts";

/** Spec 017 · D10 (T7): desbordamiento y scroll en el export React + Tailwind v4. */

function docWith(children: JavNode[]): JavDocument {
  const now = "2026-10-30T00:00:00.000Z";
  return {
    format: "jav",
    version: 2,
    name: "Scroll",
    variables: {},
    pages: [{ id: "p1", name: "Página", children }],
    meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now },
  } as JavDocument;
}

/** Clases del elemento con `data-name="name"`. */
function classesOf(tsx: string, name: string): string[] {
  const m = tsx.match(new RegExp(`className="([^"]*)"[^>]*data-name="${name}"`));
  assert.ok(m, `no aparece ${name} en\n${tsx}`);
  return m[1].split(" ");
}

const OVERFLOW_CLASS = /^(overflow-|\[scrollbar-width)/;
const overflowClasses = (classes: string[]) => classes.filter((c) => OVERFLOW_CLASS.test(c));

const list = (extra: Partial<JavNode>): JavNode => ({
  id: "list",
  type: "frame",
  name: "Lista",
  x: 0,
  y: 0,
  width: 390,
  height: 300,
  layout: "vertical",
  ...extra,
  children: [
    { id: "row-1", type: "rect", width: "fill", height: 200, fill: "#eeeeee" },
    { id: "row-2", type: "rect", width: "fill", height: 200, fill: "#dddddd" },
  ],
});

const EXPECTED: Record<Overflow, string[]> = {
  visible: [],
  hidden: ["overflow-hidden"],
  "scroll-y": ["overflow-x-hidden", "overflow-y-auto", "[scrollbar-width:thin]"],
  "scroll-x": ["overflow-x-auto", "overflow-y-hidden", "[scrollbar-width:thin]"],
  scroll: ["overflow-auto", "[scrollbar-width:thin]"],
};

test("016 · clases por modo de overflow (auto, no scroll, y barra fina)", () => {
  for (const [mode, expected] of Object.entries(EXPECTED) as [Overflow, string[]][]) {
    const out = exportReact(docWith([list({ overflow: mode })]), "list");
    assert.deepEqual(overflowClasses(classesOf(out.tsx, "Lista")), expected, mode);
    transformSync(out.tsx, { loader: "tsx" });
  }
});

test("016 · clip: true sigue saliendo como overflow-hidden; sin nada, sin clases", () => {
  const clipped = exportReact(docWith([list({ clip: true })]), "list");
  assert.deepEqual(overflowClasses(classesOf(clipped.tsx, "Lista")), ["overflow-hidden"]);
  const plain = exportReact(docWith([list({})]), "list");
  assert.deepEqual(overflowClasses(classesOf(plain.tsx, "Lista")), []);
});

test("016 · overflow manda sobre clip", () => {
  const out = exportReact(docWith([list({ clip: true, overflow: "scroll-y" })]), "list");
  assert.deepEqual(overflowClasses(classesOf(out.tsx, "Lista")), EXPECTED["scroll-y"]);
  const visible = exportReact(docWith([list({ clip: true, overflow: "visible" })]), "list");
  assert.deepEqual(overflowClasses(classesOf(visible.tsx, "Lista")), []);
});

test("016 · un texto con modo de scroll solo recorta (overflowOf lo rebaja a hidden)", () => {
  const doc = docWith([
    { id: "screen", type: "frame", name: "Pantalla", width: 200, height: 100, children: [{ id: "t", type: "text", text: "Hola", overflow: "scroll-y" }] },
  ]);
  const out = exportReact(doc, "screen");
  const text = [...out.tsx.matchAll(/className="([^"]*)"[^>]*>Hola</g)].map((m) => m[1].split(" "))[0];
  assert.ok(text, out.tsx);
  assert.deepEqual(overflowClasses(text), ["overflow-hidden"]);
});

const card = (): JavNode => ({
  id: "card",
  type: "frame",
  name: "Card",
  reusable: true,
  x: 6000,
  y: 0,
  width: 200,
  height: 120,
  layout: "vertical",
  children: [{ id: "card-title", type: "text", text: "Título" }],
});

test("016 · instancia sin overflow propio: llamada simple; con overflow: se expande con sus clases", () => {
  const simple = exportReact(
    docWith([card(), { id: "scene", type: "frame", name: "Escena", width: 400, height: 300, children: [{ id: "i1", type: "instance", ref: "card", x: 0, y: 0 }] }]),
    "scene",
  );
  assert.match(simple.tsx, /<Card className="[^"]*" \/>/);

  const scrolled = exportReact(
    docWith([
      card(),
      { id: "scene", type: "frame", name: "Escena", width: 400, height: 300, children: [{ id: "i1", type: "instance", ref: "card", x: 0, y: 0, overflow: "scroll-y" }] },
    ]),
    "scene",
  );
  assert.doesNotMatch(scrolled.tsx, /<Card /, "una instancia con overflow propio no puede ser llamada simple");
  assert.deepEqual(overflowClasses(classesOf(scrolled.tsx, "Card")), EXPECTED["scroll-y"]);
  transformSync(scrolled.tsx, { loader: "tsx" });
});

test("016 · el componente con scroll en su raíz lo conserva en la llamada simple", () => {
  const doc = docWith([
    { ...card(), overflow: "scroll" },
    { id: "scene", type: "frame", name: "Escena", width: 400, height: 300, children: [{ id: "i1", type: "instance", ref: "card", x: 0, y: 0 }] },
  ]);
  const out = exportReact(doc, "scene");
  assert.match(out.tsx, /<Card className="[^"]*" \/>/);
  const root = out.tsx.match(/<div className=\{`([^`$]*) \$\{className\}`\}/)?.[1].split(" ");
  assert.ok(root, out.tsx);
  assert.deepEqual(overflowClasses(root), EXPECTED.scroll);
});

test("016 · legacy-exports.json intacta: documentos sin overflow salen byte a byte igual", () => {
  const legacy = JSON.parse(readFileSync(new URL("../../fixtures/render/legacy-styles.json", import.meta.url), "utf8")).legacy as JavDocument;
  const { expected } = JSON.parse(readFileSync(new URL("../../fixtures/export/legacy-exports.json", import.meta.url), "utf8")) as {
    expected: Record<string, string>;
  };
  for (const p of legacy.pages) {
    for (const n of p.children) {
      const out = exportReact(legacy, n.id);
      assert.equal(out.tsx, expected[`tsx:${n.id}`], n.id);
      assert.equal(out.css, expected[`css:${n.id}`], n.id);
    }
  }
});
