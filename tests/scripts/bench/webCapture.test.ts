// Banco de importar web (spec 066 · F2-T14): los fixtures `liveOnly` no entran en el banco headless. F3-T8: escalado.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ArgError, BENCH_ONLY_FIXTURES, compareSimplify, parseArgs, planCases, scaleVariants, type CaseReport } from "../../../scripts/bench/web-capture.ts";
import { FIXTURE_ROOT } from "../../../scripts/web-capture/fixtureServer.ts";
import { parseFixtureManifest } from "../../../scripts/web-capture/runner.ts";

const manifest = parseFixtureManifest(JSON.parse(readFileSync(join(FIXTURE_ROOT, "manifest.json"), "utf8")));

test("planCases por defecto: sin fixtures liveOnly (sesion-imagen) y con los demás", () => {
  const live = manifest.filter((f) => f.liveOnly).map((f) => f.name);
  assert.ok(live.includes("sesion-imagen"), "el manifiesto ya no tiene sesion-imagen: revisa la prueba");
  const cases = planCases(manifest, { fixtures: null, rows: null });
  assert.equal(cases.some((c) => c.fixture.liveOnly || live.includes(c.fixture.name)), false);
  assert.ok(cases.some((c) => c.fixture.name === "tabla"));
});

test("planCases: pedir un liveOnly por nombre es un error de argumentos", () => {
  assert.throws(() => planCases(manifest, { fixtures: ["sesion-imagen"], rows: null }), (e: unknown) => e instanceof ArgError && /en vivo/.test(e.message));
});

// Escalado (spec 066 · F3-T8): `--simplify`/`--componentize`, v1 sin variante sin aplanar y el fixture `envoltorios`.
test("parseArgs: --simplify on,off y --componentize on (por defecto on y off)", () => {
  const def = parseArgs([]);
  assert.deepEqual([def.simplify, def.componentize], [[true], [false]]);
  const a = parseArgs(["--simplify", "on,off", "--componentize=on"]);
  assert.deepEqual([a.simplify, a.componentize], [[true, false], [true]]);
  assert.throws(() => parseArgs(["--simplify", "si"]), ArgError);
  assert.throws(() => parseArgs(["--simplify", "on,on"]), ArgError);
});

test("scaleVariants: v1 nunca aplana (una sola variante); v2/auto, todas las combinaciones", () => {
  const args = { simplify: [true, false], componentize: [false, true] };
  assert.deepEqual(scaleVariants("v1", args), [{ simplify: true, componentize: false }, { simplify: true, componentize: true }]);
  assert.equal(scaleVariants("v2", args).length, 4);
});

test("planCases: `envoltorios` solo por nombre, con regiones para el check", () => {
  assert.equal(planCases(manifest, { fixtures: null, rows: null }).some((c) => c.label === "envoltorios"), false);
  const [c] = planCases(manifest, { fixtures: ["envoltorios"], rows: null });
  assert.equal(c?.fixture.file, "bench/envoltorios.html");
  assert.deepEqual(c?.fixture.regions, ["cabecera", "tarjetas", "lista"]);
  assert.ok(BENCH_ONLY_FIXTURES.some((f) => f.name === "envoltorios" && f.canary));
});

test("compareSimplify: cada caso con aplanado frente al mismo sin aplanar (mismo extractor y componentize)", () => {
  const s = (p50: number) => ({ n: 3, p50 }) as unknown as CaseReport["totalMs"];
  const report = (simplify: boolean, componentize: boolean, tree: number, doc: number) =>
    ({ case: "envoltorios", extractor: "v2", simplify, componentize, totalMs: s(1000), sizes: { nodesCreated: s(doc) }, scale: { treeNodes: s(tree) } }) as unknown as CaseReport;
  const rows = compareSimplify([report(true, false, 178, 162), report(false, false, 311, 162), report(true, true, 178, 129)]);
  assert.equal(rows.length, 1, "sin pareja sin aplanar no hay fila");
  assert.deepEqual([rows[0]!.treeNodesOff, rows[0]!.treeNodesOn, rows[0]!.treeReductionPct, rows[0]!.docReductionPct], [311, 178, 42.765, 0]);
});
