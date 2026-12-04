import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { finishDecode, planDecode } from "../../../src/core/web/snapshot/snapshotDecode.ts";
import { webLayerName } from "../../../src/core/web/webImport.ts";
import { simplifyWebTree, WEB_NAMED_TAGS } from "../../../src/core/web/webSimplify.ts";
import { parseWebTree, WEB_LIMITS, type WebBox, type WebFlex, type WebNode, type WebStyle, type WebTree } from "../../../src/core/web/webTree.ts";

// Spec 066 · F3-T1: aplanar envoltorios sin efecto. La geometría absoluta de cada hoja no cambia, nada que pinte,
// recorte, gire, nombre una capa o coloque por flex desaparece, y la pila es explícita.

type Box = Extract<WebNode, { k: "box" }>;

const B = (x: number, y: number, w: number, h: number): WebBox => ({ x, y, w, h });
const box = (b: WebBox, children: WebNode[], extra: Partial<Box> = {}, style: WebStyle = {}): Box => ({ k: "box", tag: "div", box: b, style, children, ...extra });
const FONT = { families: ["Inter"], size: 14, weight: 400, italic: false, lineHeight: null, letterSpacing: 0, color: "#111111", align: "left", transform: "none", decoration: "none" } as const;
const text = (b: WebBox, t = "hola"): WebNode => ({ k: "text", tag: "span", box: b, text: t, font: { ...FONT, families: [...FONT.families] }, mixed: false });
const ROW: WebFlex = { dir: "row", wrap: false, align: "flex-start", justify: "flex-start", gap: [0, 0], pad: [0, 0, 0, 0] };

function tree(root: WebNode): WebTree {
  return {
    v: 2,
    viewport: { w: 1000, h: 800 },
    page: { w: 1000, h: 800, measuredH: 800, bg: "#ffffff" },
    root,
    images: [],
    svgs: [],
    counts: { pseudo: 0, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: false, depth: false, height: false, text: false } },
  };
}

function* walk(n: WebNode): Generator<WebNode> {
  const stack: WebNode[] = [n];
  while (stack.length > 0) {
    const x = stack.pop()!;
    yield x;
    if (x.k === "box") for (let i = x.children.length - 1; i >= 0; i--) stack.push(x.children[i]!);
  }
}
const count = (n: WebNode) => [...walk(n)].length;
/** Hojas en orden de documento con su caja absoluta (y su contenido): lo que se ve. */
const leaves = (n: WebNode) => [...walk(n)].filter((x) => x.k !== "box").map((x) => JSON.stringify({ ...x, abs: undefined }));
const boxesOf = (n: WebNode) => [...walk(n)].filter((x): x is Box => x.k === "box");

test("WEB_NAMED_TAGS coincide con las etiquetas que webLayerName nombra", () => {
  for (const tag of WEB_NAMED_TAGS) assert.ok(webLayerName(tag) !== undefined, tag);
  const common = ["div", "span", "p", "td", "tr", "table", "label", "dialog", "x-tarjeta", "body", "html", "small", "b", "i", "figure", "li", "nav", "header", "a", "img", "button"];
  for (const tag of common) assert.equal(WEB_NAMED_TAGS.has(tag), webLayerName(tag) !== undefined, tag);
});

test("una cadena de envoltorios sin efecto se aplana y la hoja conserva su caja absoluta", () => {
  const leaf = text(B(40, 50, 100, 20));
  const input = tree(box(B(0, 0, 1000, 800), [box(B(10, 10, 500, 500), [box(B(20, 20, 300, 300), [box(B(30, 30, 200, 100), [leaf])])])], { tag: "body" }));
  const before = JSON.stringify(input);
  const { tree: out, flattened } = simplifyWebTree(input);
  assert.equal(flattened, 3);
  assert.equal(JSON.stringify(input), before, "la entrada no se muta");
  const root = out.root as Box;
  assert.equal(root.children.length, 1);
  assert.deepEqual(root.children[0], leaf);
  assert.deepEqual(leaves(out.root), leaves(input.root));
  // Sigue siendo un árbol válido.
  assert.equal(count(parseWebTree(JSON.stringify(out)).root), 2);
});

test("la raíz nunca se aplana aunque sea un envoltorio", () => {
  const input = tree(box(B(0, 0, 1000, 800), [text(B(0, 0, 10, 10))]));
  const { tree: out, flattened } = simplifyWebTree(input);
  assert.equal(flattened, 0);
  assert.equal(out.root.k, "box");
});

test("no se aplana lo que pinta, recorta, gira, nombra una capa, coloca por flex o tiene ≠ 1 hijo", () => {
  const kid = () => text(B(10, 10, 50, 20));
  const W = B(0, 0, 200, 100);
  const cases: [string, Box][] = [
    ["fondo", box(W, [kid()], {}, { bg: "#ff0000" })],
    ["imagen de fondo", box(W, [kid()], {}, { bgImage: 0 })],
    ["degradado", box(W, [kid()], {}, { gradientStops: ["#000000"] })],
    ["borde", box(W, [kid()], {}, { border: { w: [0, 0, 1, 0], c: ["#000000", "#000000", "#000000", "#000000"], style: "solid" } })],
    ["sombra", box(W, [kid()], {}, { shadows: [{ x: 0, y: 1, blur: 2, spread: 0, color: "#000000", inset: false }] })],
    ["opacidad", box(W, [kid()], {}, { opacity: 0.5 })],
    ["desenfoque", box(W, [kid()], {}, { blur: 4 })],
    ["desenfoque de fondo", box(W, [kid()], {}, { backdropBlur: 4 })],
    ["recorte", box(W, [kid()], {}, { clipsContent: true })],
    ["transformado", box(W, [kid()], {}, { transformed: true })],
    ["girado", box(W, [kid()], { rot: 12 })],
    ["botón", box(W, [kid()], { tag: "button" })],
    ["elemento de lista", box(W, [kid()], { tag: "li" })],
    ["sección", box(W, [kid()], { tag: "section" })],
    ["flex inferible", box(W, [text(B(0, 0, 50, 20))], { flex: ROW })],
    ["dos hijos", box(W, [kid(), text(B(100, 10, 50, 20))])],
    ["sin hijos", box(W, [])],
  ];
  for (const [name, wrapper] of cases) {
    const input = tree(box(B(0, 0, 1000, 800), [wrapper], { tag: "body" }));
    const { tree: out, flattened } = simplifyWebTree(input);
    assert.equal(flattened, 0, name);
    assert.deepEqual(out, input, name);
  }
});

test("un radio sin fondo, borde ni recorte no pinta: se aplana", () => {
  const leaf = text(B(10, 10, 50, 20));
  const { flattened, tree: out } = simplifyWebTree(tree(box(B(0, 0, 1000, 800), [box(B(0, 0, 200, 100), [leaf], {}, { radius: [8, 8, 8, 8] })])));
  assert.equal(flattened, 1);
  assert.deepEqual((out.root as Box).children, [leaf]);
});

test("un flex que no se puede inferir (row-reverse) no coloca nada: se aplana", () => {
  const leaf = text(B(10, 10, 50, 20));
  const wrapper = box(B(0, 0, 200, 100), [leaf], { flex: { ...ROW, dir: "row-reverse" } });
  const { flattened } = simplifyWebTree(tree(box(B(0, 0, 1000, 800), [wrapper])));
  assert.equal(flattened, 1);
});

test("hijo en flujo de un flex: no se aplana (el auto layout del padre depende de su caja)", () => {
  const parent = box(B(0, 0, 400, 100), [box(B(0, 0, 200, 100), [text(B(10, 10, 50, 20))]), text(B(200, 0, 100, 20))], { flex: ROW });
  const { flattened } = simplifyWebTree(tree(box(B(0, 0, 1000, 800), [parent])));
  assert.equal(flattened, 0);
});

test("envoltorio `abs` de un flex: se aplana y el hijo hereda `abs`", () => {
  const leaf = text(B(300, 50, 50, 20));
  const parent = box(B(0, 0, 400, 100), [text(B(0, 0, 100, 20)), box(B(300, 50, 80, 40), [leaf], { abs: true })], { flex: ROW });
  const { tree: out, flattened } = simplifyWebTree(tree(box(B(0, 0, 1000, 800), [parent])));
  assert.equal(flattened, 1);
  const kids = ((out.root as Box).children[0] as Box).children;
  assert.deepEqual(kids[1], { ...leaf, abs: true });
  assert.equal(leaf.abs, undefined, "la hoja original no se muta");
});

test("fuera de un flex, `abs` del hijo sobra y se quita", () => {
  const leaf: WebNode = { ...text(B(10, 10, 50, 20)), abs: true };
  const wrapper = box(B(0, 0, 200, 100), [leaf], { flex: { ...ROW, dir: "column-reverse" } });
  const { tree: out } = simplifyWebTree(tree(box(B(0, 0, 1000, 800), [wrapper])));
  const lifted = (out.root as Box).children[0]!;
  assert.equal(lifted.abs, undefined);
  assert.equal(Object.hasOwn(lifted, "abs"), false);
});

test("profundidad de 10 000 sin desbordar la pila (envoltorios y cajas pintadas)", () => {
  const D = 10_000;
  let inner: WebNode = text(B(5, 5, 10, 10));
  for (let i = 0; i < D; i++) inner = box(B(0, 0, 100, 100), [inner]);
  const wrappers = simplifyWebTree(tree(box(B(0, 0, 1000, 800), [inner])));
  assert.equal(wrappers.flattened, D);
  assert.equal(count(wrappers.tree.root), 2);

  let painted: WebNode = text(B(5, 5, 10, 10));
  for (let i = 0; i < D; i++) painted = box(B(0, 0, 100, 100), [painted], {}, { bg: "#eeeeee" });
  const kept = simplifyWebTree(tree(box(B(0, 0, 1000, 800), [painted])));
  assert.equal(kept.flattened, 0);
  assert.equal(count(kept.tree.root), D + 2);
});

// ─── JSON grabados de la fase 1 ──────────────────────────────────────────────────────────────────────────────

const DIR = join(import.meta.dirname, "../../fixtures/web-capture/snapshots");
const FIXTURES = ["dialogo", "estado-vivo", "formulario", "fuente-propia", "grid", "popover", "pseudo", "shadow", "tabla", "transform"];

function decoded(name: string): WebTree {
  const r = JSON.parse(readFileSync(join(DIR, `${name}.json`), "utf8")) as { snapshot: unknown; meta: { viewport: { w: number; h: number } } };
  const planned = planDecode(r.snapshot, { viewport: r.meta.viewport, maxPageHeight: WEB_LIMITS.maxPageHeight });
  return parseWebTree(finishDecode(planned, null));
}

test("snapshots grabados: mismas hojas con las mismas cajas, nunca más nodos y árbol válido", () => {
  for (const name of FIXTURES) {
    const input = decoded(name);
    const before = JSON.stringify(input);
    const { tree: out, flattened } = simplifyWebTree(input);
    assert.equal(JSON.stringify(input), before, `${name}: entrada intacta`);
    assert.equal(count(out.root), count(input.root) - flattened, name);
    assert.deepEqual(leaves(out.root), leaves(input.root), `${name}: hojas`);
    // Lo que pinta sigue entero: cada caja con estilo propio sobrevive.
    const painted = (n: WebNode) => boxesOf(n).filter((b) => Object.keys(b.style).some((k) => k !== "radius")).map((b) => JSON.stringify({ ...b, children: b.children.length, abs: undefined }));
    assert.deepEqual(painted(out.root), painted(input.root), `${name}: cajas pintadas`);
    const again = parseWebTree(JSON.stringify(out));
    assert.equal(again.counts.invalid, 0, name);
  }
});

/**
 * Las páginas reales envuelven el contenido en `div` sin estilo; los fixtures grabados son HTML mínimo y casi no los
 * tienen (el aplanado quita 1 de 69 nodos en `estado-vivo` y 1 de 1463 en `tabla`). Se recrea esa sopa, **sintética**,
 * sobre los árboles grabados: cada hijo que no está en el flujo de un flex se envuelve en dos `div` sin efecto con su
 * misma caja. Esto acredita la lógica; el 30 % sobre páginas reales se mide en F3-T8 (§ Criterios › Fase 3).
 */
function wrapSoup(input: WebTree): WebTree {
  const copy = JSON.parse(JSON.stringify(input)) as WebTree;
  for (const b of boxesOf(copy.root)) {
    b.children = b.children.map((c) => (b.flex && !c.abs ? c : box(c.box, [box(c.box, [c])], c.abs ? { abs: true } : {})));
  }
  return copy;
}

test("snapshots grabados con envoltorios sintéticos: ≥ 30 % menos nodos en estado-vivo y tabla, mismas hojas", () => {
  for (const name of ["estado-vivo", "tabla"]) {
    const original = decoded(name);
    const soup = wrapSoup(original);
    const { tree: out, flattened } = simplifyWebTree(soup);
    const reduction = flattened / count(soup.root);
    assert.ok(reduction >= 0.3, `${name}: ${(reduction * 100).toFixed(1)} %`);
    assert.deepEqual(leaves(out.root), leaves(original.root), name);
    assert.ok(count(out.root) <= count(original.root), name);
  }
});
