import assert from "node:assert/strict";
import { test } from "node:test";
import { diffImages } from "../../../scripts/web-capture/pixelDiff.ts";
import type { RgbaImage } from "../../../scripts/web-capture/png.ts";
import {
  BudgetsError,
  checkBudgets,
  compareTargets,
  compareWithV1,
  exitCodeFor,
  formatFailures,
  incompleteReasons,
  parseBudgets,
  parseBudgetsJson,
  scoresFromDiff,
  renderExtractorOf,
  servedByPlannedV1,
  type Budgets,
  type FixtureReport,
  type WebCaptureReport,
} from "../../../scripts/web-capture/report.ts";

function fixture(over: Partial<FixtureReport> = {}): FixtureReport {
  const extractor = over.extractor ?? "v1";
  return {
    fixture: "dialogo",
    extractor: "v1",
    score: 92,
    regions: [
      { name: "titulo", box: { x: 0, y: 0, width: 10, height: 10 }, pixels: 100, different: 5, score: 95, empty: false },
      { name: "botones", box: { x: 0, y: 10, width: 10, height: 10 }, pixels: 100, different: 20, score: 80, empty: false },
    ],
    worstRegions: ["botones", "titulo"],
    hotspots: [],
    target: [],
    stagesMs: { load: 120, parse: 30, convert: 12 },
    totalMs: 400,
    sizes: { reference: { width: 1280, height: 800 }, render: { width: 1280, height: 800 } },
    nodes: 140,
    jsErrors: [],
    fallback: null,
    // Por defecto el render salió del mismo extractor que el runner.
    renderExtractor: extractor,
    errors: [],
    files: { diff: "dialogo/diff.png" },
    ...over,
  };
}

function report(...fixtures: FixtureReport[]): WebCaptureReport {
  return { version: 1, createdAt: "2026-12-03T00:00:00.000Z", tolerance: 16, fixtures };
}

const budgets = (fixtures: Budgets["fixtures"], defaults?: Budgets["defaults"]): Budgets => parseBudgets({ version: 1, fixtures, ...(defaults ? { defaults } : {}) });

test("presupuestos que pasan: lista vacía", () => {
  const b = budgets({ dialogo: { minScore: 90, minRegionScore: { titulo: 90 }, maxTotalMs: 500, maxNodes: 200, maxStageMs: { parse: 50 } } });
  assert.deepEqual(checkBudgets(report(fixture()), b), []);
});

test("presupuestos que fallan dan un mensaje legible por métrica", () => {
  const b = budgets({ dialogo: { minScore: 95, minRegionScore: 85, maxTotalMs: 300, maxNodes: 100, maxStageMs: { parse: 10, snapshot: 5 } } });
  const failures = checkBudgets(report(fixture()), b);
  assert.deepEqual(failures.map((f) => f.check).sort(), ["nodes", "region:botones", "score", "stage:parse", "stage:snapshot", "totalMs"].sort());
  const text = formatFailures(failures);
  assert.match(text, /dialogo: puntuación 92 por debajo del mínimo 95/);
  assert.match(text, /región «botones» con 80 por debajo de 85/);
  assert.match(text, /falta la etapa «snapshot»/);
  assert.match(text, /140 nodos por encima de 100/);
});

test("defaults se aplican y el fixture los sustituye campo a campo", () => {
  const b = budgets({ dialogo: { minScore: 50 } }, { minScore: 99, maxNodes: 100 });
  const checks = checkBudgets(report(fixture(), fixture({ fixture: "grid" })), b).map((f) => `${f.fixture}:${f.check}`);
  assert.deepEqual(checks.sort(), ["dialogo:nodes", "grid:nodes", "grid:score"]);
});

test("corrida incompleta falla siempre: sin regiones, sin referencia, error de JS, región vacía", () => {
  const b = budgets({}, { minScore: 0 });
  const cases: FixtureReport[] = [
    fixture({ fixture: "a", regions: [] }),
    fixture({ fixture: "b", score: null }),
    fixture({ fixture: "c", jsErrors: ["TypeError: x is undefined"] }),
    fixture({ fixture: "d", regions: [{ name: "r", box: { x: 0, y: 0, width: 0, height: 0 }, pixels: 0, different: 0, score: 0, empty: true }] }),
    fixture({ fixture: "e", errors: ["captura de referencia fallida"] }),
  ];
  const failures = checkBudgets(report(...cases), b);
  for (const name of ["a", "b", "c", "d", "e"]) {
    assert.ok(failures.some((f) => f.fixture === name && f.check === "incomplete"), name);
  }
  assert.equal(incompleteReasons(fixture()).length, 0);
  assert.equal(checkBudgets(report(), b)[0].check, "incomplete");
});

test("sin presupuesto, presupuesto sin fixture y duplicados fallan", () => {
  const b = budgets({ dialogo: { minScore: 0 }, grid: { minScore: 0 } });
  const failures = checkBudgets(report(fixture(), fixture(), fixture({ fixture: "pseudo" })), b);
  const checks = failures.map((f) => `${f.fixture}:${f.check}`).sort();
  assert.deepEqual(checks, ["dialogo:duplicate", "grid:missing", "pseudo:budget"]);
  assert.ok(!checkBudgets(report(fixture()), b, { requireAllBudgeted: false }).some((f) => f.check === "missing"));
});

test("regiones objetivo: mejora frente a la línea base", () => {
  const current = fixture().regions;
  const base = [{ ...current[0], score: 90 }, { ...current[1], score: 85 }];
  const targets = compareTargets(current, ["titulo", "botones", "nada"], base);
  assert.deepEqual(targets, [
    { region: "titulo", score: 95, baseline: 90, improved: true },
    { region: "botones", score: 80, baseline: 85, improved: false },
    { region: "nada", score: null, baseline: null, improved: null },
  ]);
  assert.equal(compareTargets(current, ["titulo"], base, 10)[0].improved, false);
  assert.equal(compareTargets(current, ["titulo"], undefined)[0].improved, null);
  const b = budgets({ dialogo: { requireTargetsImproved: true } });
  const failures = checkBudgets(report(fixture({ target: targets })), b);
  assert.deepEqual(failures.map((f) => [f.check, f.kind]), [["target:botones", "threshold"], ["target:nada", "integrity"]]);
});

test("M6: una región objetivo sin medida a un lado es integridad, también con umbrales informativos", () => {
  const b = budgets({}, { requireTargetsImproved: true });
  for (const t of [
    { region: "titulo", score: 95, baseline: null, improved: null },
    { region: "titulo", score: null, baseline: 90, improved: null },
  ]) {
    const failures = checkBudgets(report(fixture({ extractor: "v2", target: [t] })), b);
    assert.deepEqual(failures.map((f) => [f.check, f.kind]), [["target:titulo", "integrity"]]);
    assert.equal(exitCodeFor(failures, true), 1, "la falta de medida nunca es informativa");
  }
  // Sin mejora (con las dos medidas) sigue siendo umbral: informativo con la bandera.
  const worse = checkBudgets(report(fixture({ extractor: "v2", target: [{ region: "titulo", score: 90, baseline: 95, improved: false }] })), b);
  assert.deepEqual(worse.map((f) => f.kind), ["threshold"]);
  assert.equal(exitCodeFor(worse, true), 0);
});

test("M6: auto con preferV1 (servido por v1) cuenta como igual a v1, ni umbral ni integridad", () => {
  const planned = fixture({ fixture: "tabla", extractor: "v1", fallback: "preferV1", target: [{ region: "titulo", score: 95, baseline: 95, improved: false }] });
  assert.equal(servedByPlannedV1(planned), true);
  assert.equal(servedByPlannedV1({ extractor: "v2", fallback: "preferV1", renderExtractor: "v2" }), false);
  assert.equal(servedByPlannedV1({ extractor: "v1", fallback: "snapshotFailed", renderExtractor: "v1" }), false);
  assert.deepEqual(checkBudgets(report(planned), budgets({}, { requireTargetsImproved: true })), []);
  // Igual con la puntuación de v1 algo distinta en la otra pasada de v1 de la corrida.
  assert.deepEqual(compareWithV1([{ ...planned, vsV1: { score: 88.9, v1: 88.95, source: "corrida" } }], true), []);
  // Y sin comparación propia (p. ej. el v1 de la corrida no puntuó la tabla) tampoco es una medida que falte.
  assert.deepEqual(compareWithV1([planned], true), []);
});

test("#7: preferV1 en el runner no excusa un render de v2 (92 frente a 94): umbral frente a v1 e integridad por desacuerdo", () => {
  // Dos importaciones independientes: el runner cayó a v1 por tamaño y la del editor (la que pinta render.png) usó v2.
  const split = fixture({ fixture: "tabla", extractor: "v1", fallback: "preferV1", renderExtractor: "v2", score: 92 });
  assert.equal(servedByPlannedV1(split), false);
  const vs = compareWithV1([{ ...split, vsV1: { score: 92, v1: 94, source: "corrida" } }], true);
  assert.deepEqual(vs.map((f) => [f.check, f.kind]), [["vsV1", "threshold"]]);
  assert.ok(incompleteReasons(split).some((r) => r.includes("el render lo produjo v2 y el runner usó v1")));
  const failures = checkBudgets(report(split), budgets({}, { requireTargetsImproved: true }));
  assert.ok(failures.some((f) => f.kind === "integrity" && f.check === "incomplete"), JSON.stringify(failures));
  assert.equal(exitCodeFor([...failures, ...vs], true), 1);
  // Al revés (runner v2, render v1 por preferV1) tampoco se aprueba.
  const reversed = fixture({ fixture: "tabla", extractor: "v2", fallback: null, renderExtractor: "v1" });
  assert.ok(checkBudgets(report(reversed), budgets({}, {})).some((f) => f.kind === "integrity"));
});

test("#7: renderExtractorOf deduce el extractor del render del modo y del código de reserva del servidor", () => {
  assert.equal(renderExtractorOf("v1", null), "v1");
  assert.equal(renderExtractorOf("auto", null), "v2");
  assert.equal(renderExtractorOf("auto", "preferV1"), "v1");
  assert.equal(renderExtractorOf("auto", "snapshotFailed"), "v1");
  assert.equal(renderExtractorOf("v2", null), "v2");
});

test("M6: compareWithV1 frente al v1 de la misma corrida: umbral si empeora, integridad si falta la medida", () => {
  const base = { fixture: "formulario", extractor: "v2" as const, fallback: null, renderExtractor: "v2" as const };
  const better = { region: "datos", score: 96, baseline: 95, improved: true };
  assert.deepEqual(compareWithV1([{ ...base, target: [better], vsV1: { score: 96, v1: 95, source: "corrida" } }], true), []);

  const worse = compareWithV1([{ ...base, target: [{ ...better, score: 94, improved: false }], vsV1: { score: 94, v1: 95, source: "corrida" } }], true);
  assert.deepEqual(worse.map((f) => [f.check, f.kind]), [["vsV1", "threshold"], ["vsV1:datos", "threshold"]]);
  assert.equal(exitCodeFor(worse, true), 0);

  const missing: Parameters<typeof compareWithV1>[0] = [
    { ...base, target: [], vsV1: { score: 96, v1: 95, source: "baseline.v1" } }, // el v1 de la corrida no puntuó
    { ...base, target: [], vsV1: { score: 96, v1: null, source: "corrida" } },
    { ...base, target: [], vsV1: { score: null, v1: 95, source: "corrida" } },
    { ...base, target: [] }, // sin comparación
    { ...base, target: [{ ...better, baseline: null, improved: null }], vsV1: { score: 96, v1: 95, source: "corrida" } },
  ];
  for (const r of missing) {
    const failures = compareWithV1([r], true);
    assert.ok(failures.length > 0 && failures.every((f) => f.kind === "integrity"), JSON.stringify(failures));
    assert.equal(exitCodeFor(failures, true), 1);
  }
  // Sin v1 en la corrida (otra máquina u otro Chrome en la línea base): solo se informa.
  assert.deepEqual(compareWithV1(missing, false), []);
});

test("scoresFromDiff traslada puntuaciones de diffImages sin la máscara", () => {
  const white: RgbaImage = { width: 4, height: 4, data: new Uint8Array(64).fill(255) };
  const diff = diffImages(white, white, { regions: [{ name: "todo", box: { x: 0, y: 0, width: 4, height: 4 } }] });
  const scores = scoresFromDiff(diff);
  assert.equal(scores.score, 100);
  assert.equal(scores.regions[0].name, "todo");
  assert.equal("mask" in scores, false);
  assert.doesNotThrow(() => JSON.stringify(report(fixture(scores))));
});

test("parseBudgets rechaza JSON no confiable", () => {
  const bad: unknown[] = [
    null,
    [],
    "x",
    { fixtures: {} },
    { version: 2, fixtures: { a: {} } },
    { version: 1 },
    { version: 1, fixtures: {} },
    { version: 1, fixtures: { a: { minScore: 101 } } },
    { version: 1, fixtures: { a: { minScore: "90" } } },
    { version: 1, fixtures: { a: { minscore: 90 } } },
    { version: 1, fixtures: { a: { maxNodes: 1.5 } } },
    { version: 1, fixtures: { a: { maxTotalMs: -1 } } },
    { version: 1, fixtures: { a: { maxStageMs: {} } } },
    { version: 1, fixtures: { a: { minRegionScore: { "../x": 1 } } } },
    { version: 1, fixtures: { a: { requireTargetsImproved: "sí" } } },
    { version: 1, fixtures: { "mal nombre": {} } },
    { version: 1, fixtures: { a: {} }, extra: true },
  ];
  for (const value of bad) assert.throws(() => parseBudgets(value), BudgetsError, JSON.stringify(value));
  assert.throws(() => parseBudgetsJson('{"version":1,"fixtures":{"__proto__":{"minScore":1}}}'), /nombre inválido/);
  assert.throws(() => parseBudgetsJson('{"version":1,"fixtures":{"a":{"maxStageMs":{"constructor":1}}}}'), /nombre inválido/);
  assert.throws(() => parseBudgetsJson("{no json"), /JSON inválido/);
  assert.equal(({} as Record<string, unknown>).minScore, undefined, "el prototipo sigue limpio");
});

test("parseBudgetsJson acepta un archivo válido con $comment", () => {
  const b = parseBudgetsJson(JSON.stringify({
    version: 1,
    $comment: "CI = local × 2 en ms y −2 puntos",
    defaults: { minScore: 60 },
    fixtures: { "tabla.2000": { maxTotalMs: 2500, maxNodes: 30000, minRegionScore: { cabecera: 70 } } },
  }));
  assert.equal(b.fixtures["tabla.2000"].maxNodes, 30000);
  assert.equal(b.defaults?.minScore, 60);
});

test("cada fallo lleva su clase: integridad (corrida que no vale) o umbral (número medido)", () => {
  const b = budgets({ dialogo: { minScore: 95, minRegionScore: 85, maxTotalMs: 300, maxNodes: 100, maxStageMs: { parse: 10, snapshot: 5 }, requireTargetsImproved: true } });
  const fx = fixture({ target: [{ region: "titulo", score: 90, baseline: 95, improved: false }] });
  const kinds = Object.fromEntries(checkBudgets(report(fx), b).map((f) => [f.check, f.kind]));
  assert.deepEqual(kinds, {
    score: "threshold",
    "region:botones": "threshold",
    totalMs: "threshold",
    nodes: "threshold",
    "stage:parse": "threshold",
    // Una etapa que el presupuesto pide y no existe es integridad: el umbral no se puede ni comprobar.
    "stage:snapshot": "integrity",
    "target:titulo": "threshold",
  });
});

test("importación fallida, canario filtrado, render ausente o reserva inesperada son integridad", () => {
  const b = budgets({}, { minScore: 0 });
  const cases: FixtureReport[] = [
    fixture({ errors: ["runner: la página no cargó"] }),
    fixture({ errors: ["la respuesta de web:imported contiene 1 canario(s)"] }),
    fixture({ score: null, errors: ["render: tiempo agotado"] }),
    fixture({ errors: ["reserva a v1 en el runner: snapshotFailed"] }),
    fixture({ jsErrors: ["editor: TypeError"] }),
  ];
  for (const fx of cases) {
    const failures = checkBudgets(report(fx), b);
    assert.ok(failures.length > 0);
    assert.ok(failures.every((f) => f.kind === "integrity"), JSON.stringify(failures));
    // Ni con umbrales informativos sale con 0.
    assert.equal(exitCodeFor(failures, true), 1);
  }
});

test("exitCodeFor: los umbrales solo son informativos con la bandera; la integridad nunca", () => {
  const threshold = { kind: "threshold" as const };
  const integrity = { kind: "integrity" as const };
  assert.equal(exitCodeFor([], false), 0);
  assert.equal(exitCodeFor([], true), 0);
  assert.equal(exitCodeFor([threshold], false), 1);
  assert.equal(exitCodeFor([threshold], true), 0);
  assert.equal(exitCodeFor([threshold, integrity], true), 1);
  assert.equal(exitCodeFor([integrity], false), 1);
});

test("un fixture con presupuesto que falta en el informe y uno sin presupuesto son integridad", () => {
  const failures = checkBudgets(report(fixture({ fixture: "otro" })), budgets({ dialogo: { minScore: 1 } }));
  assert.deepEqual(failures.map((f) => [f.check, f.kind]).sort(), [["budget", "integrity"], ["missing", "integrity"]]);
});
