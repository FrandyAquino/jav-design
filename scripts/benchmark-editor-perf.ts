/** Comparación acotada de selectores del chat y navegación de capas; no abre el editor ni documentos reales. */
import assert from "node:assert/strict";
import { blankDocument } from "../src/core/library/starter.ts";
import { findResolved } from "../src/core/render/resolve.ts";
import { layerName } from "../src/editor/lib/doc.ts";
import { createLayerNameSelector } from "../src/editor/features/agent/layerNameSelector.ts";
import { neighborFocus, tabbableRowId } from "../src/editor/features/layers/layerTreeModel.ts";

const visible = Array.from({ length: 20_000 }, (_, i) => `node-${i}`);
const selection = Array.from({ length: 1000 }, (_, i) => `other-${i}`);
const other = Array.from({ length: 10_000 }, (_, i) => `unrelated-${i}`);
const doc = blankDocument("Benchmark de paneles");
doc.pages[0]!.children = Array.from({ length: 10_000 }, (_, i) => ({ id: `n${i}`, type: "rect", name: `Capa ${i}` }));
const ids = Array.from({ length: 50 }, (_, i) => `n${9950 + i}`);
const selectors = ids.map(createLayerNameSelector);
selectors.forEach(select => select({ doc }));

// Referencias del algoritmo anterior; misma carga y mismo proceso que el candidato.
const legacyTabbable = () => visible.find(id => selection.includes(id)) ?? visible[0] ?? null;
const legacyNeighbor = () => {
  const i = visible.indexOf(visible[0]!);
  const candidates = [...visible.slice(i + 1), ...visible.slice(0, i).reverse()];
  return candidates.find(id => other.includes(id)) ?? null;
};
const legacyChat = () => {
  let last: string | null = null;
  for (let update = 0; update < 20; update++) for (const id of ids) {
    const node = findResolved(doc, id);
    last = node ? layerName(node) : null;
  }
  return last;
};
const cachedChat = () => {
  let last: string | null = null;
  for (let update = 0; update < 20; update++) for (const select of selectors) last = select({ doc });
  return last;
};
function paired(before: () => unknown, after: () => unknown) {
  assert.deepEqual(after(), before());
  const baselineMs: number[] = [], candidateMs: number[] = [];
  const sample = (fn: () => unknown, values: number[]) => { const started = performance.now(); fn(); values.push(performance.now() - started); };
  for (let i = 0; i < 9; i++) {
    if (i % 2) { sample(after, candidateMs); sample(before, baselineMs); }
    else { sample(before, baselineMs); sample(after, candidateMs); }
  }
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
  return { baselineMs, candidateMs, baselineMedianMs: median(baselineMs), candidateMedianMs: median(candidateMs) };
}
console.log(JSON.stringify({
  workload: { visibleRows: visible.length, offPageSelection: selection.length, replacementRows: other.length, chatDocumentNodes: 10_000, chatChips: 50, unrelatedStoreUpdates: 20, samples: 9 },
  scope: "Funciones puras; selectores calientes tras primera lectura. No mide paint ni FPS. Sin holdout.",
  tabbable: paired(legacyTabbable, () => tabbableRowId(visible, null, selection)),
  neighbor: paired(legacyNeighbor, () => neighborFocus(visible, other, visible[0]!)),
  chat: paired(legacyChat, cachedChat),
}, null, 2));
