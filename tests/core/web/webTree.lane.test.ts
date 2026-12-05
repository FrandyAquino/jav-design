import assert from "node:assert/strict";
import { test } from "node:test";
import { parseWebTree, WEB_LIMITS, WEB_LIMITS_LANE, WebTreeError, webTreeCutByNodes, type WebNode, type WebTree } from "../../../src/core/web/webTree.ts";

// Spec 066 · D7, F3-T5: topes del carril de importación en `parseWebTree` y detección del corte por `maxNodes`.

const FONT = { families: ["Inter"], size: 16, weight: 400, italic: false, lineHeight: null, letterSpacing: 0, color: "rgb(0, 0, 0)", align: "left", transform: "none", decoration: "none" };

/** Árbol crudo (dato hostil, como llega de la extracción) con `n` textos bajo la raíz. */
function rawTree(n: number, extra: { cutNodes?: boolean; pad?: number } = {}) {
  const children = Array.from({ length: n }, (_, i) => ({ k: "text", tag: "p", box: { x: 0, y: i % 15_000, w: 100, h: 20 }, text: `Fila ${i}`, font: FONT, mixed: false }));
  return {
    v: 2,
    viewport: { w: 1280, h: 800 },
    page: { w: 1280, h: 15_000, measuredH: 15_000, bg: "rgb(255, 255, 255)" },
    root: { k: "box", tag: "body", box: { x: 0, y: 0, w: 1280, h: 15_000 }, style: {}, children },
    images: [],
    svgs: [],
    // Relleno ignorado por el validador: solo para pasar del tamaño de cadena.
    ...(extra.pad ? { pad: "x".repeat(extra.pad) } : {}),
    counts: { pseudo: 0, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: extra.cutNodes === true, depth: false, height: false, text: false } },
  };
}

const kids = (t: WebTree): WebNode[] => (t.root.k === "box" ? t.root.children : []);

test("WEB_LIMITS_LANE: solo cambian nodos, recorridos y tamaño del JSON; WEB_LIMITS no cambia", () => {
  assert.equal(WEB_LIMITS_LANE.maxNodes, 10_000);
  assert.equal(WEB_LIMITS_LANE.maxVisited, 30_000);
  assert.equal(WEB_LIMITS_LANE.maxJsonChars, 16 * 1024 * 1024);
  for (const k of Object.keys(WEB_LIMITS) as (keyof typeof WEB_LIMITS)[]) {
    if (k === "maxNodes" || k === "maxVisited" || k === "maxJsonChars") continue;
    assert.equal(WEB_LIMITS_LANE[k], WEB_LIMITS[k], k);
  }
  assert.deepEqual(
    { maxNodes: WEB_LIMITS.maxNodes, maxVisited: WEB_LIMITS.maxVisited, maxJsonChars: WEB_LIMITS.maxJsonChars },
    { maxNodes: 1500, maxVisited: 6000, maxJsonChars: 4_000_000 },
  );
});

test("sin opciones = topes de siempre: 2000 textos se cortan en 1500 y el corte por nodos se detecta", () => {
  const json = JSON.stringify(rawTree(2000));
  const a = parseWebTree(json);
  const b = parseWebTree(json, {});
  const c = parseWebTree(json, { limits: WEB_LIMITS });
  for (const t of [a, b, c]) {
    assert.equal(kids(t).length + 1, WEB_LIMITS.maxNodes);
    assert.equal(t.counts.cut.nodes, true);
    assert.equal(webTreeCutByNodes(t), true);
  }
  assert.equal(JSON.stringify(a), JSON.stringify(c), "pasar WEB_LIMITS es lo mismo que no pasar nada");
});

test("WEB_LIMITS_LANE solo cuando se pide: 2000 textos entran enteros y sin corte", () => {
  const t = parseWebTree(JSON.stringify(rawTree(2000)), { limits: WEB_LIMITS_LANE });
  assert.equal(kids(t).length, 2000);
  assert.equal(t.counts.cut.nodes, false);
  assert.equal(webTreeCutByNodes(t), false);
});

test("carril: más de 10 000 nodos se corta en 10 000 y se detecta (la página nueva de F3-T6)", () => {
  const t = parseWebTree(JSON.stringify(rawTree(12_000)), { limits: WEB_LIMITS_LANE });
  assert.equal(kids(t).length + 1, WEB_LIMITS_LANE.maxNodes);
  assert.equal(t.counts.cut.nodes, true);
  assert.equal(webTreeCutByNodes(t), true);
  // Justo en el tope: no hay corte.
  const exact = parseWebTree(JSON.stringify(rawTree(WEB_LIMITS_LANE.maxNodes - 1)), { limits: WEB_LIMITS_LANE });
  assert.equal(webTreeCutByNodes(exact), false);
});

test("corte declarado por la extracción (`cut.nodes`) también cuenta; un árbol que no viene del validador, no", () => {
  const t = parseWebTree(rawTree(10, { cutNodes: true }), { limits: WEB_LIMITS_LANE });
  assert.equal(kids(t).length, 10);
  assert.equal(webTreeCutByNodes(t), true);
  const fresh = parseWebTree(rawTree(10));
  assert.equal(webTreeCutByNodes(fresh), false);
  // Copia con la forma correcta: no se puede falsificar la marca.
  assert.equal(webTreeCutByNodes(JSON.parse(JSON.stringify(t)) as WebTree), false);
});

test("tamaño de la cadena: > 4 MB solo entra con el carril; > 16 MiB nunca", () => {
  const five = JSON.stringify(rawTree(5, { pad: 5_000_000 }));
  assert.throws(() => parseWebTree(five), (e: unknown) => e instanceof WebTreeError && e.code === "tooBig");
  assert.equal(kids(parseWebTree(five, { limits: WEB_LIMITS_LANE })).length, 5);
  const huge = JSON.stringify(rawTree(5, { pad: WEB_LIMITS_LANE.maxJsonChars }));
  assert.throws(() => parseWebTree(huge, { limits: WEB_LIMITS_LANE }), (e: unknown) => e instanceof WebTreeError && e.code === "tooBig");
});

test("solo el objeto WEB_LIMITS_LANE activa el carril: una copia con topes más altos se trata como WEB_LIMITS", () => {
  const forged = { ...WEB_LIMITS_LANE, maxNodes: 1_000_000 } as unknown as typeof WEB_LIMITS_LANE;
  const t = parseWebTree(JSON.stringify(rawTree(2000)), { limits: forged });
  assert.equal(kids(t).length + 1, WEB_LIMITS.maxNodes);
});

test("corte por maxVisited (elementos inválidos que no llegan a nodos) también cuenta como «no cabía»", () => {
  for (const limits of [WEB_LIMITS, WEB_LIMITS_LANE]) {
    const raw = rawTree(5);
    const bogus = Array.from({ length: limits.maxVisited + 10 }, () => ({ k: "nada" }));
    raw.root.children = [...raw.root.children, ...(bogus as unknown as typeof raw.root.children)];
    const t = parseWebTree(raw, { limits });
    assert.equal(kids(t).length, 5, "los inválidos no son nodos");
    assert.ok(kids(t).length + 1 < limits.maxNodes, "no se llegó a maxNodes");
    assert.equal(t.counts.cut.nodes, true);
    assert.equal(webTreeCutByNodes(t), true);
  }
});
