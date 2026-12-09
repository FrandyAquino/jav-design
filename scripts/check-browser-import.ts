/**
 * Calificación M6 en macOS arm64 con Electron de desarrollo y Chrome local.
 * node --import tsx scripts/check-browser-import.ts [--out carpeta-vacía] [--skip-build]
 * Cada proceso usa los fixtures, perfiles, puertos y presupuestos de su propio arnés.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { environment } from "./bench/stats.ts";
import { hashTree, sourceIdentity } from "./desktopBuild.ts";
import { buildCaptureApp, verifiedCaptureBuild } from "./desktop-capture/buildEvidence.ts";
import { LIVE_ITERATIONS, VISUAL_REPETITIONS, benchmarkReleaseFailures, liveReleaseFailures, nativeReleaseFailures, object, repeatedVisualEvidence } from "./desktop-capture/releaseReport.ts";
import { FIXTURE_ROOT } from "./web-capture/fixtureServer.ts";

const ROOT = resolve(import.meta.dirname, "..");
const { values } = parseArgs({ options: { out: { type: "string" }, "skip-build": { type: "boolean" }, help: { type: "boolean" } } });
if (values.help) {
  console.log("node --import tsx scripts/check-browser-import.ts [--out carpeta-vacía] [--skip-build]");
  process.exit(0);
}

const base = resolve(values.out ?? join(ROOT, ".factory", "browser-import"));
await mkdir(base, { recursive: true });
const out = values.out ? base : await mkdtemp(join(base, "m6-"));
if ((await readdir(out)).length) throw new Error(`La carpeta de calificación debe estar vacía: ${out}`);

interface Run {
  name: string;
  command: string[];
  report: string[];
  state: "pending" | "running" | "pass" | "fail";
  failures: string[];
  observations?: unknown[];
  partialEvidence?: string;
  log?: string;
  exit?: number | null;
  signal?: string | null;
  wallMs?: number;
}

let interrupted: NodeJS.Signals | undefined;
let runningChild: ChildProcess | undefined;
const interrupt = (signal: NodeJS.Signals) => {
  interrupted ??= signal;
  runningChild?.kill("SIGTERM");
};
process.on("SIGINT", interrupt);
process.on("SIGTERM", interrupt);

const nativeCases = [
  { name: "native", args: [], scenarios: [1, 4, 8] },
  { name: "inspector", args: ["--inspector"], scenarios: [1, 2, 3, 7] },
  { name: "navigation", args: ["--navigation"], scenarios: [7, 8] },
  { name: "full-page", args: ["--full-page"], scenarios: [4, 8] },
  { name: "card", args: ["--fidelity"], scenarios: [5, 6] },
  { name: "page", args: ["--fidelity-page"], scenarios: [4, 5, 6, 8] },
];

function makeRun(name: string, script: string, args: string[], report = [join(name, "report.json")]): Run {
  return { name, command: [process.execPath, "--import", "tsx", script, ...args], report, state: "pending", failures: [] };
}

const nativeRuns = nativeCases.flatMap(({ name, args }) => Array.from({ length: name === "card" || name === "page" ? VISUAL_REPETITIONS : 1 }, (_, i) => {
  const id = name === "card" || name === "page" ? `${name}-${i + 1}` : name;
  return { kind: name, run: makeRun(id, "scripts/check-desktop-capture.ts", ["--skip-build", "--release-evidence", ...args, "--out", join(out, id)]) };
}));
const webModes = ["v1", "v2", "auto"];
const web = makeRun("web", "scripts/check-web-capture.ts", ["--extractor", webModes.join(), "--informational-node-budgets", "--port", "0", "--out", join(out, "web")],
  webModes.map(mode => `web/${mode}/report.json`));
const live = makeRun("live", "scripts/check-live-capture.ts", ["--iterations", String(LIVE_ITERATIONS), "--out", join(out, "live")]);
const benchRuns = [
  { name: "benchmark-warm", rows: [100, 2000, 10000], iterations: 20, warmup: 1 },
  { name: "benchmark-cold", rows: [2000, 10000], iterations: 1, warmup: 0 },
].map(({ name, rows, iterations, warmup }) => ({
  rows, iterations, warmup,
  run: makeRun(name, "scripts/bench/web-capture.ts", ["--fixture", "tabla", "--extractor", "v1,v2,auto", "--rows", rows.join(),
    "--iterations", String(iterations), "--warmup", String(warmup), "--out", join(out, name + ".json")], [name + ".json"]),
}));
const shotStates = ["capture-embedded", "capture-embedded-narrow", "capture-inspection-keys", "capture-load-error", "capture-page-partial", "capture-ghost"];
const shots = makeRun("shots", "scripts/ui-shots.ts", ["--blank-docs", "--no-build", "--states", shotStates.join(), "--out", join(out, "shots")]);
const runs = [web, live, ...benchRuns.map(item => item.run), shots, ...nativeRuns.map(item => item.run)];

const report = {
  schema: 1,
  status: "running",
  qualified: false,
  qualification: {
    scope: "automated-browser-import-harness",
    portable: "pending",
    native: "pending",
    release: "separate-verification",
    externalEvidence: ["typecheck", "npm test", "human-review-of-panel-captures"],
  },
  createdAt: new Date().toISOString(),
  environment: environment(),
  provenance: {
    source: sourceIdentity(ROOT),
    fixturesSha256: hashTree(FIXTURE_ROOT),
    build: null as ReturnType<typeof verifiedCaptureBuild> | null,
  },
  runs,
  scenarios: [
    "Promoción del botón y ruta reversible hasta la figura",
    "Supresión de activación, navegación y teclado",
    "Scroll interno, zoom y geometría de la selección",
    "Página completa desde scroll intermedio y cobertura parcial",
    "Capas editables, pintura y recursos del componente",
    "Revisión editada y archivo abierto sin conexión",
    "Invalidación, cancelación, reintento y deshacer",
    "Dispositivos, carga tardía y contenido limitado",
  ].map((description, i) => ({ scenario: i + 1, description,
    evidence: nativeRuns.filter(({ kind }) => nativeCases.some(c => c.name === kind && c.scenarios.includes(i + 1)))
      .map(({ run }) => run.report[0]),
  })),
  scope: {
    qualifiedPlatform: "darwin-arm64",
    nativeRuntime: "Electron de node_modules con servidor de desarrollo y dist identificado",
    visualScopes: ["tarjeta del catálogo", "página finita del catálogo"],
    deviceChecks: "Desktop/móvil (cobertura parcial), tablet (zoom). La serie de píxeles acredita los anchos CSS registrados en el catálogo.",
    limits: [
      "Windows, Linux, otros DPR/anchos y la app empaquetada requieren calificación en sus propios entornos.",
      "Los iframes se comprueban como hosts opacos y los lienzos incompatibles como marcadores locales.",
      "En feeds sin final, filas virtuales y paneles ambiguos se comprueba la cobertura declarada y la restauración de estado.",
      "El HTML es una representación estática. No se acredita reconstrucción responsive ni ejecución de la aplicación original.",
      "La medida portátil registra latencias internas y primera toma; no mide el tiempo hasta el píxel visible del resaltado.",
      "Typecheck, npm test y la revisión visual humana de las capturas se registran fuera de este informe.",
      "Los máximos históricos de capas URL se informan aparte. La integridad, la fidelidad y los demás límites mantienen su puerta de calificación.",
    ],
  },
  visual: {} as Record<string, ReturnType<typeof repeatedVisualEvidence>>,
  failures: [] as string[],
};
const reportPath = join(out, "report.json");
async function writeReport() {
  const temp = reportPath + ".tmp";
  await writeFile(temp, JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
  await rename(temp, reportPath);
}

async function execute(run: Run, validate: (reports: Record<string, unknown>[]) => string[], timeout = 300_000, expectedExit = 0) {
  if (interrupted) return [];
  run.state = "running";
  run.log = run.name + ".log";
  await writeReport();
  if (interrupted) { run.state = "pending"; return []; }
  console.log(`▶ ${run.name} · ${join(out, run.log)}`);
  const [bin, ...args] = run.command;
  const start = performance.now();
  const log = createWriteStream(join(out, run.log), { mode: 0o600 });
  try {
    const child = spawn(bin!, args, { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
    runningChild = child;
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    const stop = () => child.kill("SIGTERM");
    let force: NodeJS.Timeout | undefined;
    const timer = setTimeout(() => {
      run.failures.push(`Tiempo agotado (${timeout} ms)`);
      stop();
      force = setTimeout(() => child.kill("SIGKILL"), 20_000);
    }, timeout);
    try {
      const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
        child.once("error", reject);
        child.once("close", (code, signal) => resolve({ code, signal }));
        log.once("error", reject);
      });
      run.exit = result.code;
      run.signal = result.signal;
      if (result.code !== expectedExit) run.failures.push(`Salida ${result.code ?? result.signal}, esperada ${expectedExit}`);
    } finally {
      clearTimeout(timer);
      clearTimeout(force);
      runningChild = undefined;
    }
    const evidence = await Promise.allSettled(run.report.map(async file => {
      const parsed = object(JSON.parse(await readFile(join(out, file), "utf8")));
      if (!Object.keys(parsed).length) throw new Error(`Informe inválido: ${file}`);
      return parsed;
    }));
    const parsed = evidence.flatMap((entry, i) => {
      if (entry.status === "fulfilled") return [entry.value];
      run.failures.push(`Sin informe utilizable ${run.report[i]}: ${String(entry.reason)}`);
      return [];
    });
    if (parsed.length === run.report.length) run.failures.push(...validate(parsed));
    else if (run.name.startsWith("card-") || run.name.startsWith("page-")) {
      const file = join(run.name, "round-trip-progress.json");
      try {
        const partial = object(JSON.parse(await readFile(join(out, file), "utf8")));
        run.partialEvidence = file;
        run.failures.push(`Última etapa nativa: ${String(partial.currentStage)}`);
      } catch { /* El proceso no llegó a escribir el primer checkpoint. */ }
    }
    return parsed;
  } catch (error) {
    run.failures.push(String(error));
    return [];
  } finally {
    log.end();
    run.wallMs = Math.round(performance.now() - start);
    run.state = run.failures.length ? "fail" : "pass";
    console.log(`${run.state === "pass" ? "✓" : "✗"} ${run.name} ${run.failures.join(" · ")}`);
    await writeReport();
  }
}

console.log(`Informe de calificación: ${reportPath}`);
await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n", { flag: "wx", mode: 0o600 });
try {
  report.provenance.build = values["skip-build"] ? verifiedCaptureBuild(ROOT) : buildCaptureApp(ROOT);
  const buildId = report.provenance.build.manifest.buildId;
  const fixtureManifest = object(JSON.parse(await readFile(join(FIXTURE_ROOT, "manifest.json"), "utf8")));
  const expectedFixtures = Object.entries(fixtureManifest).filter(([, entry]) => object(entry).liveOnly !== true).map(([name]) => name).sort().join();
  await execute(web, reports => reports.flatMap((evidence, i) => {
    const cases = Array.isArray(evidence.fixtures) ? evidence.fixtures.map(object) : [];
    const validation = object(evidence.validation);
    const mode = webModes[i];
    const nodes = Array.isArray(validation.informational) ? validation.informational.map(object) : [];
    web.observations ??= [];
    web.observations.push(...nodes.map(finding => ({ mode, ...finding })));
    const required = Array.isArray(validation.required) ? validation.required.map(item => String(object(item).message)) : ["Falta validación del informe"];
    if (object(evidence.environment).extractor !== mode || cases.map(row => row.fixture).sort().join() !== expectedFixtures ||
        validation.informationalBudgets !== false || validation.informationalNodeBudgets !== true ||
        nodes.some(row => row.kind !== "threshold" || row.check !== "nodes") ||
        !cases.every(row => typeof row.score === "number" && Array.isArray(row.errors) && row.errors.length === 0)) {
      required.push(`Extracción ${mode} incompleta o con umbrales visuales informativos`);
    }
    return required;
  }));
  await execute(live, ([evidence]) => liveReleaseFailures(evidence!));
  for (const { run, rows, iterations, warmup } of benchRuns) {
    run.observations = [{ extractor: "v2", case: "tabla@10000", expected: "tooComplex", attempts: iterations + warmup }];
    // El banco sigue fallando cuando la extracción forzada rebasa el tope. Aquí se exige ese rechazo exacto y el resultado de auto.
    await execute(run, ([evidence]) => benchmarkReleaseFailures(evidence!, rows, iterations, warmup), 600_000, 1);
  }
  await execute(shots, ([evidence]) => {
    const states = Array.isArray(evidence?.states) ? evidence.states.map(object) : [];
    return Array.isArray(evidence?.errors) && !evidence.errors.length && Array.isArray(evidence.failures) && !evidence.failures.length &&
      states.map(state => state.state).sort().join() === [...shotStates].sort().join() ? [] : ["Faltan estados o fallaron las capturas del panel"];
  });

  if (interrupted) {
    report.failures.push(`Calificación interrumpida por ${interrupted}`);
  } else if (process.platform !== "darwin" || process.arch !== "arm64") {
    report.failures.push("Falta la calificación nativa en macOS arm64. Los resultados portátiles quedan en el informe.");
  } else {
    const visual: Record<string, Record<string, unknown>[]> = { card: [], page: [] };
    for (const { kind, run } of nativeRuns) {
      const results = await execute(run, ([evidence]) => nativeReleaseFailures(evidence!, buildId, kind, report.provenance.fixturesSha256));
      if (results[0] && visual[kind]) visual[kind].push(results[0]);
    }
    for (const [kind, results] of Object.entries(visual)) report.visual[kind] = repeatedVisualEvidence(results);
  }

  if (!interrupted) {
    const current = verifiedCaptureBuild(ROOT);
    if (current.source.sourceHash !== report.provenance.source.sourceHash || current.manifest.buildId !== buildId ||
        hashTree(FIXTURE_ROOT) !== report.provenance.fixturesSha256) {
      report.failures.push("Las fuentes, los fixtures o el build cambiaron durante la calificación.");
    }
  }
} catch (error) {
  report.failures.push(error instanceof Error ? error.stack ?? error.message : String(error));
}

report.failures.push(...runs.filter(run => run.state !== "pass").map(run => `${run.name}: ${run.state}`));
for (const [kind, series] of Object.entries(report.visual)) report.failures.push(...series.failures.map(f => `${kind}: ${f}`));
report.qualification.portable = [web, live, ...benchRuns.map(item => item.run), shots].every(run => run.state === "pass") ? "pass" : "incomplete-or-failed";
report.qualification.native = nativeRuns.every(({ run }) => run.state === "pass") && Object.values(report.visual).every(series => !series.failures.length)
  ? "pass" : "incomplete-or-failed";
report.qualified = report.failures.length === 0 && !interrupted;
report.status = interrupted ? "interrupted" : report.qualified ? "pass" : "fail";
await writeReport();
console.log(`${report.qualified ? "Calificación aprobada" : "Calificación incompleta o fallida"} · ${reportPath}`);
process.exitCode = interrupted === "SIGINT" ? 130 : interrupted === "SIGTERM" ? 143 : report.qualified ? 0 : 1;
