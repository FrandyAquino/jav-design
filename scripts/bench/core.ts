/** Benchmarks de `src/core` (puro, sin servidor ni navegador).
 * node --expose-gc --import tsx scripts/bench/core.ts [--only <texto>] [--out <archivo.json>] [--iterations N]
 */
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { cloneDocumentData } from "../../src/core/model/clone.ts";
import { validateDocument } from "../../src/core/model/schema.ts";
import { collectIds, locate } from "../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../src/core/model/types.ts";
import { applyOps, type Op } from "../../src/core/operations/ops.ts";
import { applyDocumentDelta, createDocumentDelta } from "../../src/core/operations/documentDelta.ts";
import { createRevertRecord, planRevert, recordCommit } from "../../src/core/operations/revert.ts";
import { svgToNode } from "../../src/core/operations/svgImport.ts";
import { booleanNode } from "../../src/core/operations/boolean.ts";
import { exportHtml } from "../../src/core/export/exportHtml.ts";
import { exportReact } from "../../src/core/export/exportReact.ts";
import { modesAt, defaultModes } from "../../src/core/render/theme.ts";
import { expandInstance, resolveVariable } from "../../src/core/render/resolve.ts";
import { nodeStyle, parentLayoutOf } from "../../src/core/render/style.ts";
import { bench, environment, printTable, type BenchResult } from "./stats.ts";
import { makeDoc, makeSvg } from "./fixtures.ts";

const arg = (flag: string) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const only = arg("--only");
const out = arg("--out");
const iterations = Number(arg("--iterations") ?? 1000);
const results: BenchResult[] = [];

async function run<T>(name: string, fn: (input: T) => unknown, opts: { setup?: () => T; warmup?: number } = {}) {
  if (only && !name.includes(only)) return;
  const r = await bench(name, fn, { iterations, warmup: opts.warmup ?? 100, setup: opts.setup });
  results.push(r);
  console.error(`· ${name}: p50 ${r.p50} · p99 ${r.p99} · max ${r.max} ms`);
}

/** Recorre el documento con layout de padre y modos, como un render completo del canvas. */
function renderPass(doc: JavDocument) {
  let n = 0;
  const visit = (nodes: readonly JavNode[] | undefined, parent: JavNode | null) => {
    for (const node of nodes ?? []) {
      const modes = defaultModes(doc);
      const real = node.type === "instance" ? expandInstance(doc, node) ?? node : node;
      nodeStyle(doc, real, parentLayoutOf(parent), modes);
      n++;
      visit(real.children, real);
    }
  };
  for (const page of doc.pages) visit(page.children, null);
  return n;
}

const sizes = [{ label: "1k", cards: 100 }, { label: "10k", cards: 1000 }, { label: "50k", cards: 5000 }];

for (const { label, cards } of sizes) {
  const doc = makeDoc(cards);
  const lastCard = `c${cards - 1}`;
  let tick = 0;
  await run(`applyOps update×1 · ${label}`, () => applyOps(doc, [{ op: "update", id: `${lastCard}-title`, props: { text: `t${tick++}` } }]));
  const many: Op[] = Array.from({ length: 40 }, (_, i) => ({ op: "update", id: `c${(i * 7) % cards}-cover`, props: { height: 80 + (i % 5) } }));
  await run(`applyOps update×40 · ${label}`, () => applyOps(doc, many));
  const insert: Op = {
    op: "insert", parent: null, node: {
      id: "bench-new", type: "frame", layout: "vertical", children: Array.from({ length: 20 }, (_, i) => ({ id: `bench-new-${i}`, type: "text", text: `n${i}` })),
    },
  };
  await run(`applyOps insert frame+20 · ${label}`, () => applyOps(doc, [insert]));
  await run(`applyOps override instancia · ${label}`, () => applyOps(doc, [{ op: "update", id: `${lastCard}-cta/btn-label`, props: { text: `o${tick++}` } }]));
  await run(`cloneDocumentData · ${label}`, () => cloneDocumentData(doc));
  await run(`collectIds · ${label}`, () => collectIds(doc));
  await run(`locate (último nodo) · ${label}`, () => locate(doc, `${lastCard}-dark-text`));
  await run(`modesAt (nodo profundo) · ${label}`, () => modesAt(doc, `${lastCard}-dark-text`));
  await run(`JSON.stringify doc · ${label}`, () => JSON.stringify(doc));
  if (label !== "50k") {
    const raw = JSON.stringify(doc);
    await run(`validateDocument (carga) · ${label}`, () => validateDocument(JSON.parse(raw)), { warmup: 20 });
    await run(`render pass nodeStyle · ${label}`, () => renderPass(doc), { warmup: 20 });
  }
  const next = applyOps(doc, [{ op: "update", id: `${lastCard}-title`, props: { text: "cambio" } }]).doc;
  await run(`createDocumentDelta (1 cambio) · ${label}`, () => createDocumentDelta(doc, next));
  const delta = createDocumentDelta(doc, next);
  await run(`applyDocumentDelta (1 cambio) · ${label}`, () => applyDocumentDelta(doc, delta));
  await run(`recordCommit (1 cambio) · ${label}`, () => recordCommit(createRevertRecord(), doc, next));
  const rec = recordCommit(createRevertRecord(), doc, next);
  await run(`planRevert (1 cambio) · ${label}`, () => planRevert(rec, next));
  if (label === "1k") {
    await run(`exportHtml documento · ${label}`, () => exportHtml(doc), { warmup: 20 });
  }
}

{
  const doc = makeDoc(100);
  await run("resolveVariable alias×6 + modo", () => resolveVariable(doc, "bench.alias.0", { modo: "oscuro" }));
  const inst = locate(doc, "c50-cta")!.node;
  await run("expandInstance botón con override", () => expandInstance(doc, inst));
  await run("exportReact una tarjeta", () => exportReact(doc, "c50-card"), { warmup: 20 });
  await run("booleanNode union (elipse+estrella)", () => booleanNode(doc, ["c10-dot", "c10-star"], "union"), { warmup: 20 });
  for (const paths of [100, 900]) {
    const svg = makeSvg(paths);
    await run(`svgToNode ${paths} trazados (${Math.round(svg.length / 1024)} KiB)`, () => svgToNode(svg), { warmup: 20 });
  }
}

printTable(results);
if (out) await writeFile(resolve(out), JSON.stringify({ suite: "core", env: environment(), results }, null, 2) + "\n");
