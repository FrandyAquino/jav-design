// Medida del escalado (spec 066 · F3-T8): paridad de componentizar, criterios de aplanado del check y banderas de carga
// del hilo sin aplanar. Puro (sin navegador ni red): usa la grabación de `tabla` de la fase 1.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { JavNode } from "../../../src/core/model/types.ts";
import { finishDecode, planDecode } from "../../../src/core/web/snapshot/snapshotDecode.ts";
import { webImportOp } from "../../../src/core/web/webImport.ts";
import { parseWebTree, WEB_LIMITS, type WebTree } from "../../../src/core/web/webTree.ts";
import { compareTrees, componentParity } from "../../../scripts/web-capture/componentParity.ts";
import { loaderExecArgv } from "../../../scripts/web-capture/runner.ts";
import { compareSimplify, MAX_SCORE_LOSS, parityFailures, type SimplifySide } from "../../../scripts/web-capture/scaleReport.ts";

const SNAPSHOTS = join(import.meta.dirname, "../../fixtures/web-capture/snapshots");

function recorded(name: string): WebTree {
  const r = JSON.parse(readFileSync(join(SNAPSHOTS, `${name}.json`), "utf8")) as { snapshot: unknown; helper: unknown; meta: { viewport: { w: number; h: number } } };
  return parseWebTree(finishDecode(planDecode(r.snapshot, { viewport: r.meta.viewport, maxPageHeight: WEB_LIMITS.maxPageHeight }), JSON.stringify(r.helper ?? null)));
}

const OPTIONS = { name: "Paridad", images: new Map() };

test("componentParity: tabla grabada agrupa filas y lo que se pinta no cambia (solo < 1 px por la firma redondeada)", () => {
  const tree = recorded("tabla");
  const plain = webImportOp(tree, OPTIONS, null);
  const grouped = webImportOp(tree, OPTIONS, null, { componentize: true });
  assert.ok(grouped.components.components > 0 && grouped.components.instances > 0, "hay repeticiones agrupadas");
  const parity = componentParity(plain.op, grouped.op);
  assert.equal(parity.instances, grouped.components.instances, "se expanden todas las instancias");
  assert.equal(parity.mismatches, 0, `distintos: ${parity.firstPaths.join(", ")}`);
  assert.ok(parity.maxSubpixel < 1);
  assert.ok(parity.checked > 1000);
});

test("componentParity: una propiedad pintada distinta en el componente se detecta en cada instancia", () => {
  const tree = recorded("tabla");
  const plain = webImportOp(tree, OPTIONS, null);
  const grouped = webImportOp(tree, OPTIONS, null, { componentize: true });
  // Sabotaje: el primer componente principal cambia de relleno; sus instancias lo heredan y ya no se ven igual.
  const op = structuredClone(grouped.op) as { node: JavNode };
  const stack: JavNode[] = [op.node];
  let main: JavNode | null = null;
  while (stack.length && !main) {
    const n = stack.pop()!;
    if (n.reusable) main = n;
    else stack.push(...(n.children ?? []));
  }
  assert.ok(main, "hay un componente principal");
  main.fill = "#ff00ff";
  const parity = componentParity(plain.op, op as unknown as typeof grouped.op);
  assert.ok(parity.mismatches > 1, `${parity.mismatches}`);
});

test("compareTrees: < 1 px cuenta como subpíxel; 1 px, otra propiedad u otros hijos, como discrepancia", () => {
  const leaf = (x: number, extra: Partial<JavNode> = {}): JavNode => ({ id: "a", type: "text", x, y: 0, text: "t", ...extra }) as JavNode;
  const frame = (kids: JavNode[]): JavNode => ({ id: "f", type: "frame", x: 0, y: 0, width: 10, height: 10, children: kids }) as JavNode;
  assert.deepEqual(compareTrees(frame([leaf(3.33)]), frame([leaf(3.19)])), { checked: 2, mismatches: 0, subpixel: 1, maxSubpixel: 0.14, firstPaths: [] });
  assert.equal(compareTrees(frame([leaf(3)]), frame([leaf(4)])).mismatches, 1);
  assert.equal(compareTrees(frame([leaf(3)]), frame([leaf(3, { color: "#000000" } as Partial<JavNode>)])).mismatches, 1);
  assert.equal(compareTrees(frame([leaf(3)]), frame([leaf(3), leaf(5)])).mismatches, 1);
  // Lo que no se pinta (id, name, reusable) no cuenta.
  assert.equal(compareTrees(frame([leaf(3)]), frame([leaf(3, { id: "otro", name: "Repetición 1", reusable: true } as Partial<JavNode>)])).mismatches, 0);
});

const side = (fixture: string, score: number | null, nodes: number, treeNodes: number | null, regions: [string, number][] = []): SimplifySide => ({
  fixture,
  score,
  nodes,
  treeNodes,
  regions: regions.map(([name, s]) => ({ name, score: s })),
});

test("compareSimplify: pérdida > 0,5 puntos es umbral; sin puntuación o sin corrida sin aplanar, integridad", () => {
  const on = [side("a", 98.0, 100, 178, [["x", 97]]), side("b", 97.4, 50, 60), side("c", null, 10, 10), side("d", 90, 10, 10)];
  const off = [side("a", 98.2, 100, 311, [["x", 97.5]]), side("b", 98.0, 50, 61), side("c", 95, 10, 10)];
  const { rows, failures } = compareSimplify(on, off, "v2");
  assert.equal(MAX_SCORE_LOSS, 0.5);
  const a = rows.find((r) => r.fixture === "a")!;
  assert.equal(a.scoreDelta, -0.2);
  assert.equal(a.treeReductionPct, 42.765);
  assert.equal(a.nodesReductionPct, 0);
  assert.deepEqual(a.worstRegion, { name: "x", delta: -0.5 });
  assert.deepEqual(
    failures.map((f) => [f.fixture, f.kind]),
    [["b", "threshold"], ["c", "integrity"], ["d", "integrity"]],
  );
});

test("parityFailures: discrepancias = umbral, sin paridad = integridad, subpíxel no suspende", () => {
  const f = parityFailures(
    [
      { fixture: "ok", parity: { mismatches: 0, checked: 10, subpixel: 3, maxSubpixel: 0.6 } },
      { fixture: "mal", parity: { mismatches: 2, checked: 10, subpixel: 0, maxSubpixel: 0 } },
      { fixture: "sin", parity: null },
    ],
    "v2",
  );
  assert.deepEqual(f.map((x) => [x.fixture, x.kind]), [["mal", "threshold"], ["sin", "integrity"]]);
});

test("loaderExecArgv: solo banderas de carga de módulos (las de `node --test` no valen en un hilo)", () => {
  assert.deepEqual(
    loaderExecArgv(["--test-concurrency=0", "--require", "/x/preflight.cjs", "--import", "file:///x/loader.mjs", "--stack-trace-limit=10", "--import=file:///y.mjs", "--test-isolation=process"]),
    ["--require", "/x/preflight.cjs", "--import", "file:///x/loader.mjs", "--import=file:///y.mjs"],
  );
});
