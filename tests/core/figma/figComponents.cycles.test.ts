import assert from "node:assert/strict";
import { test } from "node:test";
import { cyclicInstance } from "../../../src/core/figma/figComponents.ts";
import { figToDocument } from "../../../src/core/figma/figConvert.ts";
import { buildFigTree } from "../../../src/core/figma/figTree.ts";
import { toFigMessage, type KiwiValue } from "../../../src/core/figma/figTypes.ts";
import { componentCycles } from "../../../src/core/model/componentCycles.ts";
import { validateDocument } from "../../../src/core/model/schema.ts";
import { walk } from "../../../src/core/model/tree.ts";
import type { JavNode } from "../../../src/core/model/types.ts";
import { expandInstance } from "../../../src/core/render/resolve.ts";
import { FigBuilder, matrix, solid } from "../../helpers/figFixtures.ts";

const NOW = "2026-11-01T00:00:00.000Z";
const convert = (b: FigBuilder) => figToDocument(toFigMessage(b.message() as unknown as KiwiValue), { name: "x", images: { get: () => null }, now: NOW });
const all = (children: JavNode[]) => {
  const out: JavNode[] = [];
  walk(children, (n) => void out.push(n));
  return out;
};

test("Figma: un SYMBOL con instancias de sí mismo se separa sin ref cíclico y el documento es pequeño", () => {
  for (const K of [1, 5, 12]) {
    const b = new FigBuilder("c");
    const p = b.page("P");
    const S = b.add(p, "SYMBOL", { name: "S", size: { x: 10, y: 10 }, fillPaints: [solid(1, 0, 0)] });
    for (let i = 0; i < K; i++) b.add(S, "INSTANCE", { size: { x: 10, y: 10 }, symbolData: { symbolID: S, symbolOverrides: [] } });
    const res = convert(b);
    const doc = validateDocument(JSON.parse(JSON.stringify(res.doc)));
    assert.deepEqual(componentCycles(doc.pages), []);
    assert.equal(all(doc.pages[0]!.children).filter((n) => n.type === "instance").length, 0);
    assert.ok(res.stats.nodes <= 1 + K * (1 + K), `K=${K}: ${res.stats.nodes} nodos`);
  }
});

test("Figma: S ↔ T mutuos se separan; una instancia normal de S fuera de los componentes sigue siendo real", () => {
  const b = new FigBuilder("c");
  const p = b.page("P");
  const S = b.add(p, "SYMBOL", { name: "S", size: { x: 10, y: 10 }, transform: matrix(0, 0) });
  const T = b.add(p, "SYMBOL", { name: "T", size: { x: 10, y: 10 }, transform: matrix(50, 0) });
  b.add(S, "INSTANCE", { size: { x: 10, y: 10 }, symbolData: { symbolID: T, symbolOverrides: [] } });
  b.add(T, "INSTANCE", { size: { x: 10, y: 10 }, symbolData: { symbolID: S, symbolOverrides: [] } });
  const R = b.add(p, "SYMBOL", { name: "R", size: { x: 10, y: 10 }, transform: matrix(100, 0) });
  b.add(R, "RECTANGLE", { size: { x: 5, y: 5 }, fillPaints: [solid(0, 0, 1)] });
  b.add(p, "INSTANCE", { size: { x: 10, y: 10 }, transform: matrix(200, 0), symbolData: { symbolID: R, symbolOverrides: [] } });

  const tree = buildFigTree(toFigMessage(b.message() as unknown as KiwiValue));
  const node = (g: { sessionID: number; localID: number }) => tree.byKey.get(`${g.sessionID}:${g.localID}`)!;
  const insts = [...tree.byKey.values()].filter((n) => n.type === "INSTANCE");
  assert.equal(cyclicInstance(tree, insts[0]!, node(T)), true);
  assert.equal(cyclicInstance(tree, insts[1]!, node(S)), true);
  assert.equal(cyclicInstance(tree, insts[2]!, node(R)), false);

  const res = convert(b);
  const doc = validateDocument(JSON.parse(JSON.stringify(res.doc)));
  assert.deepEqual(componentCycles(doc.pages), []);
  const real = all(doc.pages[0]!.children).filter((n) => n.type === "instance");
  assert.equal(real.length, 1);
  const expanded = expandInstance(doc, real[0]!)!;
  assert.equal(expanded.children!.length, 1);
});

test("Figma: cadena de 1500 instancias con overrides encadenados no desborda la pila (tope de cascada)", () => {
  const N = 1500;
  const b = new FigBuilder("chain");
  const p = b.page("P");
  const S = [], I = [], R = [];
  for (let k = 0; k < N; k++) {
    S.push(b.id());
    I.push(b.id());
    R.push(b.id());
  }
  for (let k = 0; k < N; k++) {
    b.add(p, "SYMBOL", { guid: S[k], name: `S${k}`, size: { x: 10, y: 10 }, transform: matrix(0, 0) });
    b.add(S[k]!, "RECTANGLE", { guid: R[k], size: { x: 5, y: 5 }, fillPaints: [solid(1, 0, 0)] });
    if (k + 1 < N) {
      const ov = k + 2 < N ? [{ guidPath: { guids: [I[k + 2], R[k + 2]] }, visible: false }] : [];
      b.add(S[k]!, "INSTANCE", { guid: I[k + 1], size: { x: 10, y: 10 }, symbolData: { symbolID: S[k + 1], symbolOverrides: ov } });
    }
  }
  const t = Date.now();
  const res = convert(b);
  assert.ok(Date.now() - t < 10_000);
  validateDocument(JSON.parse(JSON.stringify(res.doc)));
});
