import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { cssColorToHex, parseWebTree, WEB_LIMITS, WebTreeError, type WebNode, type WebTree } from "../../../src/core/web/webTree.ts";

const FIXTURES = join(import.meta.dirname, "../../fixtures/web");
const fixture = (name: string) => readFileSync(join(FIXTURES, name), "utf8");

const FONT = { families: ["Inter"], size: 16, weight: 400, italic: false, lineHeight: null, letterSpacing: 0, color: "rgb(0, 0, 0)", align: "left", transform: "none", decoration: "none" };
const text = (y: number, t = "Hola") => ({ k: "text", tag: "p", box: { x: 0, y, w: 100, h: 20 }, text: t, font: FONT, mixed: false });
const boxNode = (children: unknown[] = [], style: unknown = { bg: "rgb(1, 2, 3)" }) => ({ k: "box", tag: "div", box: { x: 0, y: 0, w: 100, h: 100 }, style, children });
const treeOf = (children: unknown[], extra: Record<string, unknown> = {}) => ({
  v: 1,
  viewport: { w: 1440, h: 900 },
  page: { w: 1440, h: 1000, measuredH: 1000, bg: "rgb(255, 255, 255)" },
  root: { k: "box", tag: "body", box: { x: 0, y: 0, w: 1440, h: 1000 }, style: {}, children },
  images: [],
  svgs: [],
  counts: { pseudo: 0, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: false, depth: false, height: false, text: false } },
  ...extra,
});
const kidsOf = (tree: WebTree): WebNode[] => (tree.root.k === "box" ? tree.root.children : []);
const errorCode = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof WebTreeError, `se esperaba WebTreeError: ${(e as Error).message}`);
    return e.code;
  }
  assert.fail("no lanzó");
};
function* walk(n: WebNode): Generator<WebNode> {
  yield n;
  if (n.k === "box") for (const c of n.children) yield* walk(c);
}

test("cssColorToHex: rgb, rgba, transparent, hex, oklch, color(srgb) y lo que no es color", () => {
  assert.equal(cssColorToHex("rgb(255, 0, 0)"), "#ff0000");
  assert.equal(cssColorToHex("rgba(0, 0, 0, 0.5)"), "#00000080");
  assert.equal(cssColorToHex("rgb(10 20 30 / 50%)"), "#0a141e80");
  assert.equal(cssColorToHex("transparent"), "#00000000");
  assert.equal(cssColorToHex("rgba(0, 0, 0, 0)"), "#00000000");
  assert.equal(cssColorToHex("#ABC"), "#aabbcc");
  assert.equal(cssColorToHex("color(srgb 1 0 0)"), "#ff0000");
  assert.equal(cssColorToHex("oklch(1 0 0)"), "#ffffff");
  assert.equal(cssColorToHex("oklch(0 0 0)"), "#000000");
  assert.match(cssColorToHex("oklch(0.628 0.2577 29.23)")!, /^#f[a-f0-9]00[0-9a-f]{2}$/); // ≈ rojo sRGB
  for (const bad of ["url(javascript:alert(1))", "linear-gradient(red, blue)", "var(--x)", "currentcolor", "expression(alert(1))", "", "rgb(", "a".repeat(200)]) {
    assert.equal(cssColorToHex(bad), null, bad);
  }
});

test("forma válida mínima: objetos sin prototipo, colores en hex, contadores", () => {
  const tree = parseWebTree(JSON.stringify(treeOf([text(10)])));
  assert.equal(Object.getPrototypeOf(tree), null);
  assert.equal(Object.getPrototypeOf(tree.root), Object.prototype); // los nodos son literales nuevos, no los de entrada
  assert.equal(Object.getPrototypeOf(tree.root.box), null);
  assert.equal(tree.page.bg, "#ffffff");
  const [t] = kidsOf(tree);
  assert.equal(t!.k, "text");
  assert.equal(t!.k === "text" && t!.font.color, "#000000");
  assert.equal(tree.counts.invalid, 0);
  // También acepta un valor ya parseado.
  assert.equal(kidsOf(parseWebTree(treeOf([text(10)]))).length, 1);
});

test("forma global inválida → WebTreeError (versión, tamaños, raíz, JSON roto)", () => {
  assert.equal(errorCode(() => parseWebTree("{")), "invalid");
  assert.equal(errorCode(() => parseWebTree(JSON.stringify({ ...treeOf([]), v: 2 }))), "invalid");
  assert.equal(errorCode(() => parseWebTree(JSON.stringify({ ...treeOf([]), viewport: { w: "1440", h: 900 } }))), "invalid");
  assert.equal(errorCode(() => parseWebTree(JSON.stringify({ ...treeOf([]), page: { w: 1, h: Infinity, measuredH: 1, bg: "" } }))), "invalid");
  assert.equal(errorCode(() => parseWebTree(JSON.stringify({ ...treeOf([]), root: { k: "box", tag: "script", box: { x: 0, y: 0, w: 1, h: 1 } } }))), "invalid");
  assert.equal(errorCode(() => parseWebTree(JSON.stringify({ ...treeOf([]), root: null }))), "invalid");
  assert.equal(errorCode(() => parseWebTree(null)), "invalid");
  assert.equal(errorCode(() => parseWebTree([])), "invalid");
});

test("JSON de 4 MB + 1 → tooBig sin parsear", () => {
  const big = " ".repeat(WEB_LIMITS.maxJsonChars + 1);
  assert.equal(errorCode(() => parseWebTree(big)), "tooBig");
});

test("__proto__ y constructor en cualquier nivel no contaminan prototipos ni llegan al árbol", () => {
  const tree = parseWebTree(fixture("hostile.json"));
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(Object.hasOwn(tree, "__proto__"), false);
  assert.equal(Object.hasOwn(tree, "constructor"), false);
  assert.equal(Object.hasOwn(tree.viewport, "__proto__"), false);
  // El estilo con __proto__.bg no hereda el rojo.
  assert.equal(tree.root.k === "box" && tree.root.style.bg, undefined);
  // Payload armado a mano también (no solo desde JSON).
  const raw = treeOf([boxNode([text(1)])]);
  Object.defineProperty(raw.root, "__proto__", { value: { k: "text" }, enumerable: true });
  assert.equal(parseWebTree(raw).root.k, "box");
});

test("hostile.json: etiquetas, colores, índices, nodos inválidos y contadores saneados", () => {
  const tree = parseWebTree(fixture("hostile.json"));
  assert.equal(tree.page.bg, "#ffffff"); // url(javascript:…) → por defecto
  assert.deepEqual(tree.images, ["", "", "", ""]); // ningún esquema que no sea http(s) o data:image
  assert.deepEqual(tree.svgs, ["", ""]);
  const kids = kidsOf(tree);
  assert.deepEqual(kids.map((k) => k.k), ["box", "box", "image", "text"]);
  const [upper, scriptTag, image, p] = kids;
  assert.equal(upper!.k === "box" && upper!.tag, ""); // DIV en mayúsculas: sin nombre de catálogo
  assert.equal(upper!.k === "box" && upper!.style.bg, "#010203");
  assert.equal(scriptTag!.k === "box" && scriptTag!.tag, "");
  assert.equal(scriptTag!.k === "box" && scriptTag!.style.bg, undefined); // expression() fuera
  assert.equal(image!.k === "image" && image!.image, -1); // índice 99 → no disponible
  assert.ok(p!.k === "text");
  if (p!.k === "text") {
    assert.equal(p!.font.color, "#000000");
    assert.deepEqual(p!.font.families, ["Roboto", "xy"]);
    assert.equal(Object.hasOwn(p!, "href"), false);
  }
  // script (saltado), NaN, 1e9, svg 99, k desconocido, tamaño Infinity, cadena y null.
  assert.equal(tree.counts.invalid, 8);
  assert.equal(tree.counts.pseudo, 0);
  assert.equal(tree.counts.mixed, 0);
  assert.equal(tree.counts.transformed, 1_000_000); // acotado
  assert.equal(tree.counts.cut.nodes, false); // "yes" no es true
});

test("NaN, Infinity y 1e9 en cajas o números de estilo descartan el nodo", () => {
  const bad = [
    { ...text(0), box: { x: 0, y: 0, w: 1e9, h: 10 } },
    { ...text(0), box: { x: -1e6, y: 0, w: 10, h: 10 } },
    { ...text(0), box: { x: 0, y: 0, w: -1, h: 10 } },
    { ...text(0), font: { ...FONT, size: 1e9 } },
    { ...text(0), font: { ...FONT, letterSpacing: Number.NaN } },
  ];
  const tree = parseWebTree(treeOf(bad));
  assert.equal(kidsOf(tree).length, 0);
  assert.equal(tree.counts.invalid, 5);
  // Por JSON, NaN/Infinity llegan como null y se rechazan igual.
  assert.equal(kidsOf(parseWebTree(JSON.stringify(treeOf(bad)))).length, 0);
  // Sombras inválidas se quitan, el resto del estilo se queda.
  const shadowed = parseWebTree(treeOf([boxNode([], { bg: "rgb(0,0,0)", shadows: [{ x: Infinity, y: 0, blur: 1, spread: 0, color: "red", inset: false }, { x: 0, y: 1, blur: 2, spread: 0, color: "rgba(0,0,0,.2)", inset: false }] })]));
  const box = kidsOf(shadowed)[0]!;
  assert.equal(box.k === "box" && box.style.shadows?.length, 1);
});

test("49 niveles: se corta en 48 y se marca cut.depth (recorrido iterativo, sin recursión)", () => {
  let node: unknown = text(0);
  for (let i = 0; i < 48; i++) node = boxNode([node]); // raíz (1) + 48 cajas + texto = 50 niveles
  const tree = parseWebTree(treeOf([node]));
  let depth = 0;
  let cur: WebNode | undefined = tree.root;
  while (cur) {
    depth++;
    cur = cur.k === "box" ? cur.children[0] : undefined;
  }
  assert.equal(depth, WEB_LIMITS.maxDepth);
  assert.equal(tree.counts.cut.depth, true);
  // Una profundidad enorme no desborda la pila (cabe en 4 MB de JSON).
  let deep = "";
  for (let i = 0; i < 30_000; i++) deep += '{"k":"box","tag":"div","box":{"x":0,"y":0,"w":1,"h":1},"children":[';
  deep += "]}".repeat(30_000);
  const json = JSON.stringify(treeOf([])).replace('"children":[]', `"children":[${deep}]`);
  assert.ok(json.length < WEB_LIMITS.maxJsonChars);
  let parsed: WebTree | null = null;
  try {
    parsed = parseWebTree(json);
  } catch (e) {
    // JSON.parse de V8 puede rechazar el anidamiento extremo: entonces es «inválido», nunca un desbordamiento.
    assert.ok(e instanceof WebTreeError);
  }
  if (parsed) assert.equal(parsed.counts.cut.depth, true);
});

test("1501 nodos: se queda en 1500 en orden de documento y marca cut.nodes", () => {
  const many = Array.from({ length: 1600 }, (_, i) => text(i));
  const tree = parseWebTree(treeOf(many));
  const all = [...walk(tree.root)];
  assert.equal(all.length, WEB_LIMITS.maxNodes);
  assert.equal(tree.counts.cut.nodes, true);
  const ys = kidsOf(tree).map((n) => n.box.y);
  assert.deepEqual(ys, Array.from({ length: WEB_LIMITS.maxNodes - 1 }, (_, i) => i));
  // Antepasados antes que descendientes: una caja con 2000 hijos entra con los primeros.
  const nested = parseWebTree(treeOf([boxNode(many)]));
  assert.equal(nested.root.k === "box" && nested.root.children.length, 1);
});

test("texto de 3000 se corta con «…»; el total de texto tiene tope", () => {
  const tree = parseWebTree(treeOf([text(0, "a".repeat(3000))]));
  const t = kidsOf(tree)[0]!;
  assert.equal(t.k === "text" && t.text.length, WEB_LIMITS.maxText);
  assert.equal(t.k === "text" && t.text.endsWith("…"), true);
  assert.equal(tree.counts.cut.text, true);

  const lots = Array.from({ length: 80 }, (_, i) => text(i, "b".repeat(1990)));
  const capped = parseWebTree(treeOf(lots));
  const total = kidsOf(capped).reduce((s, n) => s + (n.k === "text" ? n.text.length : 0), 0);
  assert.ok(total <= WEB_LIMITS.maxTotalText, `total ${total}`);
  assert.equal(capped.counts.cut.text, true);
  // Controles fuera (salvo saltos de línea).
  const ctrl = parseWebTree(treeOf([text(0, "a\u0000b\u001b[31mc\r\nd\te")]));
  assert.equal(kidsOf(ctrl)[0]!.k === "text" && (kidsOf(ctrl)[0] as { text: string }).text, "ab[31mc\nd e");
});

test("índices de imagen y SVG fuera de rango; listas recortadas a sus topes", () => {
  const images = Array.from({ length: 50 }, (_, i) => `https://ejemplo.com/${i}.png`);
  const svgs = Array.from({ length: 50 }, () => "<svg></svg>");
  const tree = parseWebTree(
    treeOf(
      [
        { k: "image", tag: "img", box: { x: 0, y: 0, w: 10, h: 10 }, style: {}, image: 45, fit: "cover" },
        { k: "image", tag: "img", box: { x: 0, y: 0, w: 10, h: 10 }, style: {}, image: 1.5, fit: "cover" },
        { k: "image", tag: "img", box: { x: 0, y: 0, w: 10, h: 10 }, style: { bgImage: 99 }, image: 3, fit: "zoom" },
        { k: "svg", box: { x: 0, y: 0, w: 10, h: 10 }, svg: 39 },
        { k: "svg", box: { x: 0, y: 0, w: 10, h: 10 }, svg: 40 },
      ],
      { images, svgs },
    ),
  );
  assert.equal(tree.images.length, WEB_LIMITS.maxImages);
  assert.equal(tree.svgs.length, WEB_LIMITS.maxSvgs);
  const kids = kidsOf(tree);
  assert.deepEqual(kids.map((k) => (k.k === "image" ? k.image : k.k === "svg" ? k.svg : null)), [-1, -1, 3, 39]);
  const third = kids[2]!;
  assert.equal(third.k === "image" && third.fit, "cover");
  assert.equal(third.k === "image" && third.style.bgImage, undefined);
  // SVG demasiado largo → cadena vacía (el índice sigue siendo válido: la conversión pone un rectángulo gris).
  const long = parseWebTree(treeOf([], { svgs: ["<svg>" + " ".repeat(WEB_LIMITS.maxSvgChars) + "</svg>"] }));
  assert.deepEqual(long.svgs, [""]);
});

test("tag con mayúsculas o <script> pierde el nombre; script/style/template/noscript/head no entran", () => {
  const tags = ["H1", "<script>", "a".repeat(17), "script", "style", "template", "noscript", "head", "section"];
  const tree = parseWebTree(treeOf(tags.map((tag) => ({ ...boxNode(), tag }))));
  assert.deepEqual(kidsOf(tree).map((k) => (k.k === "box" ? k.tag : "?")), ["", "", "", "section"]);
});

test("invisibles: opacidad 0 y textos vacíos no entran", () => {
  const tree = parseWebTree(treeOf([boxNode([], { bg: "red", opacity: 0 }), text(0, "   \n "), boxNode([], { opacity: 0.5 })]));
  const kids = kidsOf(tree);
  assert.equal(kids.length, 1);
  assert.equal(kids[0]!.k === "box" && kids[0]!.style.opacity, 0.5);
});

test("tipos inesperados: campos y placeholders con etiquetas fuera de lista; colores transparentes fuera", () => {
  const tree = parseWebTree(
    treeOf([
      { k: "placeholder", tag: "script", box: { x: 0, y: 0, w: 1, h: 1 } },
      { k: "placeholder", tag: "iframe", box: { x: 0, y: 0, w: 1, h: 1 } },
      { k: "field", tag: "div", box: { x: 0, y: 0, w: 1, h: 1 }, style: {}, text: "", font: FONT, placeholder: false },
      { k: "field", tag: "input", box: { x: 0, y: 0, w: 1, h: 1 }, style: { bg: "transparent" }, text: 5, font: FONT, placeholder: "sí" },
      { k: "box", tag: "div", box: { x: 0, y: 0, w: 1, h: 1 }, style: "rojo", children: [] },
      { k: "box", tag: "div", box: [0, 0, 1, 1], style: {}, children: [] },
    ]),
  );
  assert.deepEqual(kidsOf(tree).map((k) => k.k), ["placeholder"]);
  const ok = parseWebTree(treeOf([{ k: "field", tag: "input", box: { x: 0, y: 0, w: 1, h: 1 }, style: { bg: "transparent" }, font: FONT, placeholder: "sí" }]));
  const f = kidsOf(ok)[0]!;
  assert.equal(f.k === "field" && f.text, "");
  assert.equal(f.k === "field" && f.placeholder, false);
  assert.equal(f.k === "field" && f.style.bg, undefined);
});

test("alto de página: se limita a 16 000 y marca cut.height", () => {
  const tree = parseWebTree(treeOf([], { page: { w: 1440, h: 40_000, measuredH: 40_000, bg: "rgb(0,0,0)" } }));
  assert.equal(tree.page.h, WEB_LIMITS.maxPageHeight);
  assert.equal(tree.page.measuredH, 40_000);
  assert.equal(tree.counts.cut.height, true);
  assert.equal(tree.page.bg, "#000000");
});

test("flex, abs y runs: se validan; formas inválidas se ignoran sin tirar el nodo", () => {
  const flex = { dir: "row", wrap: true, align: "center", justify: "space-between", gap: [4, 8], pad: [1, 2, 3, 4] };
  const tree = parseWebTree(
    treeOf([
      { ...boxNode([{ ...text(0), abs: true }]), flex },
      { ...boxNode(), flex: { ...flex, dir: "grid" } },
      { ...boxNode(), flex: { ...flex, align: "<script>", gap: [NaN, 1] } },
      { ...text(10), mixed: true, runs: [{ text: "a", font: FONT, box: { x: 0, y: 0, w: 5, h: 5 } }, { text: "  ", font: FONT, box: { x: 0, y: 0, w: 5, h: 5 } }] },
      { ...text(20), mixed: true, runs: [{ text: "a", font: FONT, box: { x: 0, y: 0, w: Infinity, h: 5 } }] },
      { ...text(30), mixed: true, runs: Array.from({ length: WEB_LIMITS.maxRuns + 1 }, () => ({ text: "a", font: FONT, box: { x: 0, y: 0, w: 5, h: 5 } })) },
    ]),
  );
  const [a, b, c, d, e, f] = kidsOf(tree) as [WebNode, WebNode, WebNode, WebNode, WebNode, WebNode];
  assert.ok(a.k === "box" && a.flex);
  assert.deepEqual({ ...a.flex }, flex);
  assert.equal(Object.getPrototypeOf(a.flex), null);
  assert.equal(a.k === "box" && a.children[0]!.abs, true);
  assert.ok(b.k === "box" && b.flex === undefined);
  assert.ok(c.k === "box" && c.flex === undefined);
  assert.ok(d.k === "text" && d.runs?.length === 1 && d.mixed === false); // el tramo en blanco no cuenta
  assert.ok(e.k === "text" && e.runs === undefined && e.mixed === true); // un tramo roto: un solo estilo
  assert.ok(f.k === "text" && f.runs === undefined && f.mixed === true);
});

test("texto con tramos: el tope total de texto se cobra una vez (los tramos), no dos", () => {
  const run = (t: string) => ({ text: t, font: FONT, box: { x: 0, y: 0, w: 5, h: 5 } });
  const half = "a".repeat(WEB_LIMITS.maxText / 2 - 1);
  // Bloques que, cobrados dos veces, agotarían el tope a mitad de página.
  const count = Math.ceil(WEB_LIMITS.maxTotalText / (half.length * 2)) + 2;
  const blocks = Array.from({ length: count }, (_, i) => ({ ...text(i * 30, `${half} ${half}`), mixed: true, runs: [run(half), run(half)] }));
  const tree = parseWebTree(treeOf(blocks));
  const kids = kidsOf(tree);
  const total = kids.reduce((n, k) => n + (k.k === "text" ? (k.runs ?? []).reduce((m, r) => m + r.text.length, 0) : 0), 0);
  assert.ok(total >= WEB_LIMITS.maxTotalText - WEB_LIMITS.maxText, `solo ${total} caracteres en tramos`);
});
