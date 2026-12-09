import assert from "node:assert/strict";
import { test } from "node:test";
import { parseWebTree, WEB_SECRET_MASK, WebTreeError, type WebNode, type WebTree } from "../../../src/core/web/webTree.ts";

// Spec 066 · D3: casos v2 (los de v1 siguen en webTree.test.ts, sin tocar).

const CANARIO = "CANARIO-066-secreto";
const FONT = { families: ["Inter"], size: 16, weight: 400, italic: false, lineHeight: null, letterSpacing: 0, color: "rgb(0, 0, 0)", align: "left", transform: "none", decoration: "none" };
const text = (extra: Record<string, unknown> = {}) => ({ k: "text", tag: "p", box: { x: 10, y: 10, w: 100, h: 20 }, text: "Hola", font: FONT, mixed: false, ...extra });
const field = (extra: Record<string, unknown> = {}) => ({
  k: "field", tag: "input", box: { x: 0, y: 40, w: 200, h: 32 }, style: {}, text: "", font: FONT, placeholder: false, ...extra,
});
const raw = (children: unknown[], v: unknown = 2, extra: Record<string, unknown> = {}) => ({
  v,
  viewport: { w: 1440, h: 900 },
  page: { w: 1440, h: 1000, measuredH: 1000, bg: "rgb(255, 255, 255)" },
  root: { k: "box", tag: "body", box: { x: 0, y: 0, w: 1440, h: 1000 }, style: {}, children },
  images: [],
  svgs: [],
  counts: { pseudo: 0, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: false, depth: false, height: false, text: false } },
  ...extra,
});
const kids = (tree: WebTree): WebNode[] => (tree.root.k === "box" ? tree.root.children : []);
const one = (node: unknown): { node: WebNode | undefined; tree: WebTree } => {
  const tree = parseWebTree(raw([node]));
  return { node: kids(tree)[0], tree };
};
const fieldOf = (n: WebNode | undefined) => {
  assert.equal(n?.k, "field");
  return n as Extract<WebNode, { k: "field" }>;
};

test("v2: se acepta y conserva la versión; otras versiones siguen siendo inválidas", () => {
  assert.equal(parseWebTree(raw([text()])).v, 2);
  assert.equal(parseWebTree(JSON.stringify(raw([text()]))).v, 2);
  for (const v of [3, "2", 2.5, null, true]) {
    assert.throws(() => parseWebTree(raw([text()], v)), (e) => e instanceof WebTreeError && e.code === "invalid", String(v));
  }
});

test("v2 · el mosaico y la interpolación del degradado se validan antes de convertir", () => {
  const paint = {
    type: "radial", size: [0.7, 0.7], tile: [5, 5], colorSpace: "oklab",
    stops: [{ color: "#0a0a0a1c", position: 0.2 }, { color: "#00000000", position: 0.23 }],
  };
  const style = (input: unknown) => {
    const { node } = one({
      k: "box", tag: "article", box: { x: 0, y: 0, w: 288, h: 176 },
      style: { bg: "#ffffff", backgrounds: [input] }, children: [],
    });
    assert.ok(node?.k === "box");
    return node.style;
  };
  assert.deepEqual(style(paint).backgrounds, [paint]);
  for (const input of [
    { ...paint, tile: [0, 5] }, { ...paint, tile: [5, 1e9] }, { ...paint, tile: [5, Infinity] },
    { ...paint, colorSpace: "oklab) url(https://example.invalid/" },
  ]) {
    const rejected = style(input);
    assert.equal(rejected.backgrounds, undefined);
    assert.deepEqual(rejected.issues, ["background"]);
    assert.equal(rejected.bg, "#ffffff");
  }
});

test("v2 · rot: se normaliza a (−180, 180] y lo despreciable se descarta", () => {
  assert.equal(one(text({ rot: 12 })).node?.rot, 12);
  assert.equal(one(text({ rot: -30 })).node?.rot, -30);
  assert.equal(one(text({ rot: 190 })).node?.rot, -170);
  assert.equal(one(text({ rot: -180 })).node?.rot, 180);
  assert.equal(one(text({ rot: 12.3456 })).node?.rot, 12.35);
  for (const tiny of [0, 0.004, -0.004, 360, -360]) {
    const { node } = one(text({ rot: tiny }));
    assert.ok(node, String(tiny));
    assert.equal(Object.hasOwn(node, "rot"), false, String(tiny));
  }
  // También en cajas, imágenes, SVG, placeholders y campos.
  const tree = parseWebTree(
    raw(
      [
        { k: "box", tag: "div", box: { x: 0, y: 0, w: 10, h: 10 }, style: { bg: "rgb(1,2,3)" }, children: [], rot: 45 },
        { k: "placeholder", tag: "canvas", box: { x: 0, y: 0, w: 10, h: 10 }, rot: 45 },
        { k: "svg", box: { x: 0, y: 0, w: 10, h: 10 }, svg: 0, rot: 45 },
        field({ rot: 45 }),
      ],
      2,
      { svgs: ['<svg xmlns="http://www.w3.org/2000/svg"></svg>'] },
    ),
  );
  assert.deepEqual(kids(tree).map((n) => n.rot), [45, 45, 45, 45]);
});

test("v2 · rot hostil: NaN, Infinity, 1e308, fuera de rango o no numérico descartan el nodo y cuentan", () => {
  for (const rot of [Number.NaN, Number.POSITIVE_INFINITY, 1e308, -1e308, 361, -720, "12", null, [12], { deg: 12 }]) {
    const { node, tree } = one(text({ rot }));
    assert.equal(node, undefined, String(rot));
    assert.equal(tree.counts.invalid, 1, String(rot));
  }
  // Una caja con rot inválido se lleva su subárbol (como cualquier forma inválida).
  const tree = parseWebTree(raw([{ k: "box", tag: "div", box: { x: 0, y: 0, w: 10, h: 10 }, style: {}, children: [text()], rot: 1e308 }]));
  assert.equal(kids(tree).length, 0);
});

test("v1: rot, control, checked y secret ni se leen (resultado de siempre)", () => {
  const tree = parseWebTree(raw([text({ rot: 12 }), field({ control: "checkbox", checked: true, secret: true, text: "visible" }), text({ rot: Number.NaN })], 1));
  assert.equal(tree.v, 1);
  const list = kids(tree);
  assert.equal(list.length, 3);
  assert.equal(Object.hasOwn(list[0]!, "rot"), false);
  const f = fieldOf(list[1]);
  assert.equal(f.text, "visible");
  for (const key of ["control", "checked", "secret"]) assert.equal(Object.hasOwn(f, key), false, key);
  assert.equal(tree.counts.invalid, 0);
});

test("v2 · control y checked: lista blanca, solo en input y booleano", () => {
  const box = fieldOf(one(field({ control: "checkbox", checked: true })).node);
  assert.equal(box.control, "checkbox");
  assert.equal(box.checked, true);
  const radio = fieldOf(one(field({ control: "radio", checked: false })).node);
  assert.equal(radio.control, "radio");
  assert.equal(Object.hasOwn(radio, "checked"), false, "checked: false no se guarda");
  assert.equal(Object.hasOwn(fieldOf(one(field({ control: "radio" })).node), "checked"), false);

  const bad: Record<string, unknown>[] = [
    { control: "switch" },
    { control: "CHECKBOX" },
    { control: "__proto__" },
    { control: ["checkbox"] },
    { control: "checkbox", checked: "true" },
    { control: "checkbox", checked: 1 },
    { checked: true }, // checked sin control
    { tag: "textarea", control: "checkbox" },
    { tag: "button", control: "radio" },
  ];
  for (const extra of bad) {
    const { node, tree } = one(field(extra));
    assert.equal(node, undefined, JSON.stringify(extra));
    assert.equal(tree.counts.invalid, 1, JSON.stringify(extra));
  }
  // `control` fuera de un campo es una clave desconocida: no se lee.
  const t = one(text({ control: "checkbox", checked: true })).node!;
  assert.equal(Object.hasOwn(t, "control"), false);
});

test("v2 · accent, pad y arrow: forma estricta y solo donde tienen sentido", () => {
  const box = fieldOf(one(field({ control: "checkbox", checked: true, accent: "rgb(47, 111, 222)" })).node);
  assert.equal(box.accent, "#2f6fde");
  const area = fieldOf(one(field({ tag: "textarea", pad: [10, 12, 10, 12] })).node);
  assert.deepEqual(area.pad, [10, 12, 10, 12]);
  const select = fieldOf(one(field({ tag: "select", text: "Uno", pad: [1, 2, 3, 4], arrow: true })).node);
  assert.equal(select.arrow, true);
  assert.deepEqual(select.pad, [1, 2, 3, 4]);
  const bad: Record<string, unknown>[] = [
    { accent: "#2f6fde" }, // acento sin casilla
    { control: "checkbox", accent: "rgba(0, 0, 0, 0)" }, // invisible
    { control: "checkbox", accent: "rgba(47, 111, 222, 0.5)" }, // no opaco
    { control: "checkbox", accent: "url(javascript:alert(1))" },
    { control: "radio", accent: 0x2f6fde },
    { control: "checkbox", pad: [1, 1, 1, 1] }, // una casilla no tiene padding
    { pad: [1, 2, 3] },
    { pad: [1, 2, 3, -4] },
    { pad: [1, 2, 3, Number.NaN] },
    { pad: "10px" },
    { arrow: true }, // flecha fuera de un select
    { tag: "select", arrow: 1 },
    { tag: "select", arrow: false },
  ];
  for (const extra of bad) {
    const { node, tree } = one(field(extra));
    assert.equal(node, undefined, JSON.stringify(extra));
    assert.equal(tree.counts.invalid, 1, JSON.stringify(extra));
  }
  // En v1 ni se leen.
  const v1 = parseWebTree(raw([field({ tag: "select", pad: [1, 2, 3, 4], arrow: true }), field({ control: "checkbox", accent: "rgb(1, 2, 3)" })], 1));
  for (const f of kids(v1)) for (const key of ["pad", "arrow", "accent", "control"]) assert.equal(Object.hasOwn(f, key), false, key);
  // Fuera de un campo, claves desconocidas.
  const t = one(text({ pad: [1, 2, 3, 4], arrow: true, accent: "#fff" })).node!;
  for (const key of ["pad", "arrow", "accent"]) assert.equal(Object.hasOwn(t, key), false, key);
});

test("v2 · secret: solo la máscara, el placeholder o nada; lo demás se enmascara y cuenta", () => {
  const masked = one(field({ secret: true, text: WEB_SECRET_MASK }));
  assert.equal(fieldOf(masked.node).text, WEB_SECRET_MASK);
  assert.equal(fieldOf(masked.node).secret, true);
  assert.equal(masked.tree.counts.invalid, 0);

  const empty = one(field({ secret: true, text: "" }));
  assert.equal(fieldOf(empty.node).text, "");
  assert.equal(empty.tree.counts.invalid, 0);

  const hint = one(field({ secret: true, text: "Contraseña", placeholder: true }));
  assert.equal(fieldOf(hint.node).text, "Contraseña");
  assert.equal(fieldOf(hint.node).placeholder, true);
  assert.equal(hint.tree.counts.invalid, 0);

  for (const leaked of [CANARIO, ` ${WEB_SECRET_MASK}`, "••••", `${WEB_SECRET_MASK}${CANARIO}`]) {
    const { node, tree } = one(field({ secret: true, text: leaked }));
    assert.equal(fieldOf(node).text, WEB_SECRET_MASK, leaked);
    assert.equal(fieldOf(node).secret, true);
    assert.equal(tree.counts.invalid, 1);
    assert.ok(!JSON.stringify(tree).includes(CANARIO), "el canario no sale del validador");
  }
});

test("v2 · secret hostil: cualquier valor presente que no sea false enmascara; el texto no cobra el tope", () => {
  for (const secret of ["yes", 1, {}, [], null, "false"]) {
    const { node } = one(field({ secret, text: CANARIO }));
    assert.equal(fieldOf(node).text, WEB_SECRET_MASK, JSON.stringify(secret));
    assert.equal(fieldOf(node).secret, true);
  }
  const plain = one(field({ secret: false, text: "visible" }));
  assert.equal(fieldOf(plain.node).text, "visible");
  assert.equal(Object.hasOwn(plain.node!, "secret"), false);
  // Un valor enorme no gasta el presupuesto de texto (se sustituye antes de medirlo).
  const tree = parseWebTree(raw([field({ secret: true, text: CANARIO.repeat(10_000) }), text({ text: "Después" })]));
  assert.equal(fieldOf(kids(tree)[0]).text, WEB_SECRET_MASK);
  assert.equal(tree.counts.cut.text, false);
  assert.equal(kids(tree)[1]?.k, "text");
});

test("v2 · claves __proto__/constructor no se leen ni contaminan prototipos", () => {
  const json = JSON.stringify(raw([text(), field()]))
    .replace('"mixed":false', '"mixed":false,"__proto__":{"rot":45,"polluted":true}')
    .replace('"placeholder":false', '"placeholder":false,"__proto__":{"secret":false,"control":"checkbox","checked":true},"constructor":{"prototype":{"polluted":true}}');
  const tree = parseWebTree(json);
  const [t, f] = kids(tree);
  assert.ok(t && f);
  assert.equal(Object.hasOwn(t, "rot"), false);
  assert.equal(t.rot, undefined);
  for (const key of ["control", "checked", "secret"]) assert.equal(Object.hasOwn(f, key), false, key);
  for (const key of ["rot", "control", "checked", "secret"]) assert.equal(key in f, false, `${key} heredado`);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(({} as Record<string, unknown>).rot, undefined);
});

test("v2 · pseudo-elementos como nodos normales y counts.pseudo como ignorados", () => {
  const tree = parseWebTree(
    raw([text({ tag: "before", text: "★" }), { k: "box", tag: "after", box: { x: 0, y: 0, w: 8, h: 8 }, style: { bg: "rgb(1,2,3)" }, children: [] }, text({ tag: "marker", text: "•" })], 2, {
      counts: { pseudo: 3, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: false, depth: false, height: false, text: false } },
    }),
  );
  assert.deepEqual(kids(tree).map((n) => ("tag" in n ? n.tag : "")), ["before", "after", "marker"]);
  assert.equal(tree.counts.pseudo, 3);
});
