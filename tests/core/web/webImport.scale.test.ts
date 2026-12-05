import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { NodeInput } from "../../../src/core/model/schema.ts";
import { walk } from "../../../src/core/model/tree.ts";
import { MAX_CREATED_IMPORT_LANE } from "../../../src/core/operations/limits.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { capturePageName, MAX_WEB_CREATED, MAX_WEB_CREATED_LANE, MAX_WEB_WARNINGS, WEB_WARNINGS, webImportOp, webTreeToNode } from "../../../src/core/web/webImport.ts";
import { parseWebTree, WEB_LIMITS, WEB_LIMITS_LANE, type WebTree } from "../../../src/core/web/webTree.ts";

// Spec 066 · D7, F3-T5: `webImportOp` con `componentize` y `lane`, avisos nuevos del catálogo. Sin opciones, lo de
// siempre (los casos de siempre siguen en webImport.test.ts y webImport.v2.test.ts, sin tocar).

const CANARIO = "CANARIO-066-fila";
const FONT = { families: ["Inter"], size: 14, weight: 400, italic: false, lineHeight: null, letterSpacing: 0, color: "rgb(17, 17, 17)", align: "left", transform: "none", decoration: "none" };
const opts = { name: "localhost · Escritorio 1440", images: new Map() };

/** `n` filas iguales (caja con fondo + texto distinto) bajo la raíz. */
function rows(n: number, limits: typeof WEB_LIMITS | typeof WEB_LIMITS_LANE = WEB_LIMITS, label = CANARIO): WebTree {
  const children = Array.from({ length: n }, (_, i) => ({
    k: "box",
    tag: "div",
    box: { x: 0, y: (i * 24) % 15_000, w: 600, h: 22 },
    style: { bg: "rgb(245, 245, 245)" },
    children: [{ k: "text", tag: "div", box: { x: 8, y: ((i * 24) % 15_000) + 2, w: 300, h: 18 }, text: `${label} ${i}`, font: FONT, mixed: false }],
  }));
  return parseWebTree(
    {
      v: 2,
      viewport: { w: 1440, h: 900 },
      page: { w: 1440, h: 15_000, measuredH: 15_000, bg: "rgb(255, 255, 255)" },
      root: { k: "box", tag: "body", box: { x: 0, y: 0, w: 1440, h: 15_000 }, style: {}, children },
      images: [],
      svgs: [],
      counts: { pseudo: 0, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: false, depth: false, height: false, text: false } },
    },
    { limits },
  );
}

function all(node: NodeInput): NodeInput[] {
  const out: NodeInput[] = [];
  const stack = [node];
  while (stack.length > 0) {
    const n = stack.pop()!;
    out.push(n);
    if (n.children) stack.push(...n.children);
  }
  return out;
}

test("webImportOp sin opciones de escalado = hoy: el mismo op que webTreeToNode, sin componentes", () => {
  const tree = rows(20);
  const plain = webTreeToNode(tree, opts);
  for (const out of [webImportOp(tree, opts, null), webImportOp(tree, opts, null, {}), webImportOp(tree, opts, null, { componentize: false })]) {
    assert.deepEqual(out.op, { op: "insert", parent: null, node: plain.node, as: "web" });
    assert.deepEqual(out.warnings, plain.warnings);
    assert.deepEqual(out.stats, plain.stats);
    assert.deepEqual(out.components, { components: 0, instances: 0 });
  }
});

test("componentize: 600 filas → 1 componente + 599 instancias con overrides de texto, aviso y applyOps", () => {
  const out = webImportOp(rows(600), opts, null, { componentize: true });
  assert.deepEqual(out.components, { components: 1, instances: 599 });
  assert.ok(out.warnings.includes(WEB_WARNINGS.components(600)));
  assert.equal(WEB_WARNINGS.components(600), "600 repeticiones se agruparon como componentes.");
  const node = (out.op as { node?: NodeInput }).node;
  assert.ok(node);
  const list = all(node);
  assert.equal(list.filter((n) => n.reusable === true).length, 1);
  const instances = list.filter((n) => n.type === "instance");
  assert.equal(instances.length, 599);
  assert.ok(instances.every((n) => n.ref === "web-c1" && n.overrides && Object.values(n.overrides).every((o) => Object.keys(o).every((k) => k === "text"))));
  // Canario: el texto de las filas está en los textos y overrides, nunca en nombres ni avisos.
  assert.ok(list.every((n) => !String(n.name ?? "").includes(CANARIO)));
  assert.ok(out.warnings.every((w) => !w.includes(CANARIO)));
  // `stats` cuenta la conversión (antes de agrupar).
  assert.equal(out.stats.nodes, webTreeToNode(rows(600), opts).stats.nodes);
  const { doc } = applyOps(blankDocument("Prueba"), [out.op]);
  let count = 0;
  for (const page of doc.pages) walk(page.children, (n) => void (n.type === "instance" && count++));
  assert.equal(count, 599);
});

test("componentize: 7 repeticiones no agrupan y no avisan; `taken` evita ids del documento", () => {
  const few = webImportOp(rows(7), opts, null, { componentize: true });
  assert.deepEqual(few.components, { components: 0, instances: 0 });
  assert.ok(!few.warnings.some((w) => w.includes("repetici")));
  assert.deepEqual(few.op, webImportOp(rows(7), opts, null).op);
  const taken = webImportOp(rows(8), opts, null, { componentize: true, taken: new Set(["web-c1", "web-c2-1"]) });
  const node = (taken.op as { node?: NodeInput }).node;
  assert.ok(node && all(node).some((n) => n.id === "web-c3"));
});

test("aviso de componentes con la lista llena: sustituye al último y nunca pasa de MAX_WEB_WARNINGS", () => {
  const base = rows(600);
  // Ocho avisos de serie (como el caso de webImport.test.ts) + componentes.
  base.counts.pseudo = 3;
  base.counts.cut.height = true;
  base.page.measuredH = 20_000;
  const noisy = webImportOp(base, { ...opts, blocked: 4 }, null, { componentize: true });
  assert.ok(noisy.warnings.length <= MAX_WEB_WARNINGS);
  assert.equal(noisy.warnings.at(-1), WEB_WARNINGS.components(600));
});

test("lane: hasta MAX_WEB_CREATED_LANE nodos y el aviso de corte con el tope del carril; sin lane, lo de siempre", () => {
  assert.equal(MAX_WEB_CREATED_LANE, MAX_CREATED_IMPORT_LANE - 100);
  const tree = rows(1500, WEB_LIMITS_LANE); // 3001 nodos
  const normal = webImportOp(tree, opts, null);
  assert.ok(normal.stats.nodes <= MAX_WEB_CREATED);
  assert.ok(normal.warnings.includes(WEB_WARNINGS.nodes(normal.stats.nodes)));
  assert.match(WEB_WARNINGS.nodes(normal.stats.nodes), /máx\. 1 500/);
  const lane = webImportOp(tree, { ...opts, lane: true }, null);
  assert.ok(lane.stats.nodes > MAX_WEB_CREATED);
  assert.ok(!lane.warnings.some((w) => w.includes("el resto de la página no entró")));
  // Pasa el tope del carril → aviso con 10 000. Texto corto: `maxTotalText` (100 000) es el mismo en el carril.
  const big = webImportOp(rows(5000, WEB_LIMITS_LANE, "F"), { ...opts, lane: true }, null);
  assert.ok(big.stats.nodes <= MAX_WEB_CREATED_LANE);
  assert.ok(big.warnings.includes(WEB_WARNINGS.nodes(big.stats.nodes, WEB_LIMITS_LANE.maxNodes)));
  assert.match(WEB_WARNINGS.nodes(big.stats.nodes, WEB_LIMITS_LANE.maxNodes), /máx\. 10 000/);
  // Con el carril, componentizar deja el lote dentro del tope del carril.
  const grouped = webImportOp(tree, { ...opts, lane: true }, null, { componentize: true });
  assert.deepEqual(grouped.components, { components: 1, instances: 1499 });
  applyOps(blankDocument("Prueba"), [grouped.op], { maxCreated: MAX_CREATED_IMPORT_LANE });
});

test("catálogo: page(host) con el nombre de la página nueva, de una línea y acotado", () => {
  assert.equal(WEB_WARNINGS.page("example.com"), "La captura no cabía en esta página: se creó «Captura · example.com».");
  assert.equal(capturePageName("example.com"), "Captura · example.com");
  const odd = capturePageName(`a\u0000b\nc‮${"x".repeat(500)}`);
  assert.ok(!/[\u0000-\u001f‮]/.test(odd));
  assert.ok(odd.length <= "Captura · ".length + 80);
  assert.equal(capturePageName(""), "Captura · web");
  assert.equal(WEB_WARNINGS.components(1), "1 repetición se agrupó como componente.");
  // Firma por defecto de `nodes` sin cambios.
  assert.equal(WEB_WARNINGS.nodes(1500), "Se importaron 1 500 capas; el resto de la página no entró (máx. 1 500).");
});
