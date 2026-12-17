import { type WebImportStep } from "../../../src/core/editorProtocol.ts";
import assert from "node:assert/strict";
import { appendFileSync, writeFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { SNAPSHOT_STYLES } from "../../../src/core/web/snapshot/snapshotTypes.ts";
import { isValidatedWebTree, parseWebTree, WEB_SECRET_MASK, type WebNode } from "../../../src/core/web/webTree.ts";
import { type ExtractorMode, V2_FALLBACK_REASONS, type V2FallbackReason } from "../../../src/server/web/captureSource.ts";
import { createDecoderPool, DecoderError, type DecoderPool, type SnapshotDecoderJob } from "../../../src/server/web/decoderPool.ts";
import { V2_AUTO_MAX_ELEMENTS } from "../../../src/server/web/extractV2.ts";
import { extractorModeOf, type ImporterLimits, type WebExtractReport, createWebImporter } from "../../../src/server/web/importer.ts";
import { createNetPolicy } from "../../../src/server/web/netPolicy.ts";
import { WEB_IMPORT_TIMEOUT_MS, WebImportError } from "../../../src/server/web/types.ts";
import { type FakeScenario, alive, readFakeLog, writeFakeChrome } from "./fakeChrome.ts";

// Spec 066 · F1-T9: extractor v2 dentro del importador por URL, con el Chrome falso respondiendo a
// `captureSnapshot` con los snapshots grabados (Chrome 158) y el hilo de decodificación real (o uno falso para
// los fallos que no se pueden provocar desde fuera). Sin red real: la página la sirve un servidor local.

const SNAPSHOTS = join(import.meta.dirname, "../../fixtures/web-capture/snapshots");
const FORMULARIO = join(SNAPSHOTS, "formulario.json");
/** Árbol v1 de 025 (fixture): `JAV_WEB_EXTRACTOR=v1` lo devuelve tal cual, byte a byte. */
const BASIC_V1 = readFileSync(join(import.meta.dirname, "../../fixtures/web/basic.json"), "utf8");
const V1_TREE = JSON.stringify({
  v: 1,
  viewport: { w: 1440, h: 900 },
  page: { w: 1440, h: 900, measuredH: 900, bg: "rgb(255, 255, 255)" },
  root: { k: "box", tag: "body", box: { x: 0, y: 0, w: 1440, h: 900 }, style: {}, children: [] },
  images: [],
  svgs: [],
  counts: { pseudo: 0, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: false, depth: false, height: false, text: false } },
});

const dir = mkdtempSync(join(tmpdir(), "jav-importer-v2-"));
let server: Server;
let base = "";
before(async () => {
  server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<h1>hola</h1>");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

const FAST: Partial<ImporterLimits> = { idleMs: 20, settleMs: 300, selectorMs: 200, selectorPollMs: 20 };
let n = 0;

/** Pool que apunta los trabajos que arranca (para comprobar que el hilo muere siempre). */
function spyPool(inner: DecoderPool): DecoderPool & { jobs: SnapshotDecoderJob[] } {
  const jobs: SnapshotDecoderJob[] = [];
  return {
    jobs,
    start(signal) {
      const job = inner.start(signal);
      jobs.push(job);
      return job;
    },
  };
}

/** Trabajo falso para los fallos del hilo que no se provocan desde fuera (memoria) o un árbol inválido. */
function fakePool(behavior: { plan?: () => Promise<{ svg: number[]; topLayer: number[] }>; tree?: () => Promise<string> }): DecoderPool & { jobs: SnapshotDecoderJob[] } {
  const jobs: SnapshotDecoderJob[] = [];
  return {
    jobs,
    start() {
      let closed = false;
      const job: SnapshotDecoderJob = {
        ready: Promise.resolve(true),
        startupMs: 1,
        get closed() {
          return closed;
        },
        plan: () => (behavior.plan ? behavior.plan() : Promise.resolve({ svg: [], topLayer: [] })),
        tree: () => (behavior.tree ? behavior.tree() : Promise.reject(new DecoderError("treeInvalid"))),
        close: async () => {
          closed = true;
        },
      };
      jobs.push(job);
      return job;
    },
  };
}

interface SetupExtra {
  extractor?: ExtractorMode;
  pool?: DecoderPool & { jobs: SnapshotDecoderJob[] };
  limits?: Partial<ImporterLimits>;
}

function setup(scenario: Omit<FakeScenario, "log">, extra: SetupExtra = {}) {
  n += 1;
  const log = join(dir, `fake-${n}.log`);
  const tmpRoot = mkdtempSync(join(dir, `root-${n}-`));
  const path = writeFakeChrome(dir, { log, tree: V1_TREE, ...scenario }, `fake-${n}.mjs`);
  const pool = extra.pool ?? spyPool(createDecoderPool());
  const lines: string[] = [];
  const reports: WebExtractReport[] = [];
  const importer = createWebImporter({
    policy: createNetPolicy({ javPorts: () => [], allowPrivate: false, selfAddresses: () => [] }),
    findChrome: () => path,
    tmpRoot,
    limits: { ...FAST, ...extra.limits },
    ...(extra.extractor ? { extractor: extra.extractor } : {}),
    decoderPool: pool,
    log: (line) => lines.push(line),
    onReport: (r) => reports.push(r),
  });
  const started = () => readFakeLog(log).find((e) => e.start)?.start;
  const commands = () => readFakeLog(log).filter((e) => e.method);
  const count = (method: string, pred: (p: Record<string, unknown>) => boolean = () => true) => commands().filter((c) => c.method === method && pred(c.params ?? {})).length;
  return { importer, tmpRoot, started, commands, count, pool, lines, reports };
}

function assertCleaned(ctx: ReturnType<typeof setup>): void {
  assert.deepEqual(readdirSync(ctx.tmpRoot), [], "quedó un perfil jav-web-*");
  const start = ctx.started();
  if (start) {
    assert.equal(existsSync(start.env.HOME!), false);
    assert.equal(alive(start.pid), false, "Chrome sigue vivo");
  }
  assert.ok(ctx.pool.jobs.every((j) => j.closed), "el hilo del decodificador sigue vivo");
}

async function waitFor(fn: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn() && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
}

const code = (c: string) => (e: unknown) => e instanceof WebImportError && e.code === c;

function* walk(node: WebNode): Generator<WebNode> {
  const stack: WebNode[] = [node];
  while (stack.length > 0) {
    const x = stack.pop()!;
    yield x;
    if (x.k === "box") for (const c of x.children) stack.push(c);
  }
}

const isExtract = (p: Record<string, unknown>) => p.extract === true;
const isCount = (p: Record<string, unknown>) => p.count === true;

// ── Camino v2 ────────────────────────────────────────────────────────────────────────────────────

test("auto (por defecto): v2 con el snapshot grabado, mismo contrato WebCapture, pasos de 025 y sin v1", async () => {
  const ctx = setup({ snapshotFile: FORMULARIO, elements: 120 });
  const steps: WebImportStep[] = [];
  const t0 = Date.now();
  const cap = await ctx.importer.capture({ url: `${base}/`, device: "mobile" }, { onStep: (s) => steps.push(s) });
  assert.ok(Date.now() - t0 < WEB_IMPORT_TIMEOUT_MS);
  assert.deepEqual(steps, ["launch", "load", "settle", "extract", "images"]);
  assert.deepEqual(Object.keys(cap).sort(), ["blocked", "images", "origin", "parsed", "tree"]);
  // El árbol ya validado viaja marcado: `webRpc` no repite `parseWebTree`.
  assert.ok(isValidatedWebTree(cap.parsed));
  assert.deepEqual(cap.parsed, parseWebTree(cap.tree));
  assert.equal(cap.origin, base);
  assert.equal(cap.blocked, 0);
  assert.ok(cap.images instanceof Map);
  const tree = parseWebTree(cap.tree);
  assert.equal(tree.v, 2);
  // Valores vivos de los campos y la contraseña enmascarada (C2): el canario no sale del snapshot.
  const fields = [...walk(tree.root)].filter((x) => x.k === "field");
  assert.ok(fields.some((f) => f.k === "field" && f.secret === true && f.text === WEB_SECRET_MASK));
  assert.doesNotMatch(cap.tree, /CANARIO-066-CLAVE|CANARIO-066-PIN/);

  assert.equal(ctx.count("Runtime.evaluate", isCount), 1);
  assert.equal(ctx.count("DOMSnapshot.captureSnapshot", (p) => p.styles === SNAPSHOT_STYLES.length), 1);
  assert.equal(ctx.count("Runtime.callFunctionOn", (p) => p.kind === "helper"), 1, "una sola llamada al ayudante");
  assert.equal(ctx.count("Runtime.evaluate", isExtract), 0, "v1 no se ejecutó");
  const [report] = ctx.reports;
  assert.equal(report?.extractor, "v2");
  assert.equal(report?.fallback, null);
  assert.equal(report?.rawFallback, 0, "el snapshot llegó por el transporte crudo");
  assert.equal(report?.elements, 120);
  assert.ok((report?.snapshotBytes ?? 0) > 1000);
  for (const s of ["probe", "snapshot", "plan", "helper", "tree", "parse"] as const) assert.equal(typeof report?.ms[s], "number", s);
  assert.deepEqual(ctx.lines, [], "sin reserva no se registra nada");
  assert.equal(ctx.importer.busy(), false);
  assertCleaned(ctx);
});

test("selector: describeNode → backendNodeId y la raíz es ese elemento", async () => {
  // Sección «datos» del snapshot grabado de `formulario` (backendNodeId 44).
  const ctx = setup({ snapshotFile: FORMULARIO, selectorBackendId: 44 });
  const cap = await ctx.importer.capture({ url: `${base}/`, device: "mobile", selector: "#datos" }, {});
  const tree = parseWebTree(cap.tree);
  assert.equal(tree.v, 2);
  assert.equal(tree.root.k, "box");
  assert.equal(tree.root.k === "box" ? tree.root.tag : "", "section");
  assert.equal(ctx.count("Runtime.callFunctionOn", (p) => p.kind === "selector"), 1);
  assert.equal(ctx.count("DOM.describeNode"), 1);
  assert.equal(ctx.reports[0]?.extractor, "v2");
  assertCleaned(ctx);
});

// ── Reserva a v1: una por motivo ─────────────────────────────────────────────────────────────────

type Case = { scenario: Omit<FakeScenario, "log">; extra?: SetupExtra; selector?: string };
const FALLBACKS: Record<V2FallbackReason, () => Case> = {
  // Sin tiempo para v2 y para la reserva dentro del reloj total: v2 ni se intenta.
  disabled: () => ({ scenario: { snapshotFile: FORMULARIO }, extra: { limits: { totalMs: 6000, extractMs: 4500 } } }),
  tooManyElements: () => ({ scenario: { snapshotFile: FORMULARIO, elements: 50_001 } }),
  // `auto` (el modo de estas pruebas) con más de `V2_AUTO_MAX_ELEMENTS`: v1 directo, sin snapshot (F1-T10).
  preferV1: () => ({ scenario: { snapshotFile: FORMULARIO, elements: V2_AUTO_MAX_ELEMENTS + 1 } }),
  cdpError: () => ({ scenario: { snapshotError: true } }),
  tooBig: () => ({ scenario: { snapshotFile: FORMULARIO, helperSize: 4_000_001 } }),
  contract: () => ({ scenario: { snapshotRaw: '{"documents":7,"strings":[]}' } }),
  workerUnavailable: () => ({
    scenario: { snapshotFile: FORMULARIO },
    extra: {
      pool: spyPool(
        createDecoderPool({
          spawn: () => {
            throw new Error("sin hilos");
          },
        }),
      ),
    },
  }),
  // El reloj real del hilo lo prueba `decoderPool.test.ts`; aquí, el error del pool (un hilo ya calentado por
  // `snapshotWarmup` puede decodificar `formulario` en menos de 1 ms y ganar la carrera a un reloj de 1 ms).
  workerTimeout: () => ({ scenario: { snapshotFile: FORMULARIO }, extra: { pool: fakePool({ plan: () => Promise.reject(new DecoderError("workerTimeout")) }) } }),
  workerMemory: () => ({ scenario: { snapshotFile: FORMULARIO }, extra: { pool: fakePool({ plan: () => Promise.reject(new DecoderError("workerMemory")) }) } }),
  // El hilo devuelve algo que no pasa `parseWebTree`: el importador lo comprueba antes de entregarlo.
  treeInvalid: () => ({ scenario: { snapshotFile: FORMULARIO }, extra: { pool: fakePool({ tree: () => Promise.resolve('{"v":2,"root":5}') }) } }),
  // El sondeo de v1 encuentra el selector, pero no se puede llevar a un nodo del snapshot.
  selectorMap: () => ({ scenario: { snapshotFile: FORMULARIO }, selector: "#datos" }),
};

for (const reason of V2_FALLBACK_REASONS) {
  test(`reserva «${reason}» → WebCapture de v1 válido en la misma pestaña, dentro del reloj`, async () => {
    const c = FALLBACKS[reason]();
    const ctx = setup(c.scenario, c.extra);
    const steps: WebImportStep[] = [];
    const t0 = Date.now();
    const cap = await ctx.importer.capture({ url: `${base}/`, device: "desktop", ...(c.selector ? { selector: c.selector } : {}) }, { onStep: (s) => steps.push(s) });
    assert.ok(Date.now() - t0 < WEB_IMPORT_TIMEOUT_MS);
    assert.deepEqual(steps, ["launch", "load", "settle", "extract", "images"]);
    assert.equal(cap.tree, V1_TREE, "el árbol es el de v1");
    assert.equal(parseWebTree(cap.tree).v, 1);
    assert.equal(ctx.count("Target.attachToTarget"), 1, "una sola pestaña");
    assert.equal(ctx.count("Runtime.evaluate", isExtract), 1);
    const [report] = ctx.reports;
    assert.equal(report?.extractor, "v1");
    assert.equal(report?.fallback, reason);
    assert.equal(typeof report?.ms.v1, "number");
    // Consola: una línea con solo el código del motivo.
    assert.deepEqual(ctx.lines, [`[importar web] extractor v2 → reserva v1: ${reason} (rawFallback=0)`]);
    if (reason === "tooManyElements" || reason === "preferV1" || reason === "disabled") assert.equal(ctx.count("DOMSnapshot.captureSnapshot"), 0, "no se pidió el snapshot");
    if (reason === "disabled") assert.equal(ctx.count("Runtime.evaluate", isCount), 0, "ni el sondeo");
    assertCleaned(ctx);
  });
}

// Simular que quedan 4 s al empezar la extracción. El coste de lanzar Chrome y el
// worker varía bajo carga y antes podía activar «disabled» sin ejercitar el bloqueo.
// Los temporizadores de v2, la interrupción de la pestaña y la reserva v1 son reales.
async function captureWithFourSecondsLeft(t: TestContext, ctx: ReturnType<typeof setup>) {
  const now = Date.now;
  const deadline = now() + WEB_IMPORT_TIMEOUT_MS;
  let extractionStart: number | undefined;
  const cap = await ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {
    onStep(step) {
      if (step !== "extract") return;
      extractionStart = performance.now();
      const offset = deadline - 4000 - now();
      t.mock.method(Date, "now", () => now() + offset);
    },
  });
  assert.ok(extractionStart !== undefined && performance.now() - extractionStart < 4000, "reserva dentro del tiempo restante");
  assert.equal(cap.tree, V1_TREE);
  assert.equal(ctx.reports[0]?.fallback, "cdpError");
  assert.equal(ctx.count("DOMSnapshot.captureSnapshot"), 1);
  assert.equal(ctx.count("Runtime.evaluate", isExtract), 1);
}

test("captureSnapshot colgado: el presupuesto de v2 (recortado por el reloj total) cae a v1 a tiempo", async t => {
  const ctx = setup({ snapshotFile: FORMULARIO, hangSnapshot: true }, { limits: { extractMs: 500 } });
  await captureWithFourSecondsLeft(t, ctx);
  assert.equal(ctx.count("Runtime.callFunctionOn", p => p.kind === "helper"), 0);
  assertCleaned(ctx);
});

test("ayudante colgado: el presupuesto de v2 lo corta en la pestaña (terminateExecution) y v1 no queda detrás", async t => {
  // El falso pone en cola toda evaluación mientras el ayudante sigue colgado, como una pestaña real: sin el corte,
  // la extracción v1 nunca respondería y la importación fallaría por tiempo.
  const ctx = setup({ snapshotFile: FORMULARIO, hangHelper: true }, { limits: { extractMs: 500 } });
  await captureWithFourSecondsLeft(t, ctx);
  assert.equal(ctx.count("Runtime.callFunctionOn", p => p.kind === "helper"), 1);
  assert.equal(ctx.count("Runtime.terminateExecution"), 1);
  const methods = ctx.commands().map((c) => c.method);
  assert.ok(methods.indexOf("Runtime.terminateExecution") < methods.lastIndexOf("Runtime.evaluate"), "el corte va antes que v1");
  assertCleaned(ctx);
});

test("árbol v2: un solo JSON.parse en el hilo principal (images/faces salen del de extractV2)", async () => {
  const ctx = setup({ snapshotFile: FORMULARIO });
  const seen: string[] = [];
  const parse = JSON.parse;
  JSON.parse = function (this: unknown, text: string, reviver?: (this: unknown, key: string, value: unknown) => unknown) {
    if (typeof text === "string" && text.length > 1000) seen.push(text);
    return parse.call(JSON, text, reviver);
  } as typeof JSON.parse;
  let cap;
  try {
    cap = await ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {});
  } finally {
    JSON.parse = parse;
  }
  assert.equal(parseWebTree(cap.tree).v, 2);
  assert.equal(seen.filter((t) => t === cap.tree).length, 1, "el árbol v2 se parsea una vez");
  assert.ok(cap.images instanceof Map);
  assertCleaned(ctx);
});

test("preferV1 usa la cuenta comparable con v1: muchos elementos fuera de lo que recorre v1 no lo disparan", async () => {
  const ctx = setup({ snapshotFile: FORMULARIO, elements: V2_AUTO_MAX_ELEMENTS * 3, comparable: V2_AUTO_MAX_ELEMENTS });
  const cap = await ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {});
  assert.equal(parseWebTree(cap.tree).v, 2);
  assert.equal(ctx.reports[0]?.extractor, "v2");
  assert.equal(ctx.reports[0]?.elements, V2_AUTO_MAX_ELEMENTS * 3, "el informe lleva la cuenta total");
  assertCleaned(ctx);

  const big = setup({ snapshotFile: FORMULARIO, elements: V2_AUTO_MAX_ELEMENTS + 10, comparable: V2_AUTO_MAX_ELEMENTS + 1 });
  await big.importer.capture({ url: `${base}/`, device: "desktop" }, {});
  assert.equal(big.reports[0]?.fallback, "preferV1");
  assertCleaned(big);
});

// ── Modos ────────────────────────────────────────────────────────────────────────────────────────

test("v2 forzado no aplica el corte de rendimiento de auto: más de V2_AUTO_MAX_ELEMENTS sigue en v2", async () => {
  const ctx = setup({ snapshotFile: FORMULARIO, elements: V2_AUTO_MAX_ELEMENTS + 1 }, { extractor: "v2" });
  const cap = await ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {});
  assert.equal(parseWebTree(cap.tree).v, 2);
  assert.equal(ctx.reports[0]?.extractor, "v2");
  assert.equal(ctx.reports[0]?.fallback, null);
  assert.equal(ctx.count("DOMSnapshot.captureSnapshot"), 1);
  assertCleaned(ctx);
});

test("auto justo en V2_AUTO_MAX_ELEMENTS todavía usa v2", async () => {
  const ctx = setup({ snapshotFile: FORMULARIO, elements: V2_AUTO_MAX_ELEMENTS });
  const cap = await ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {});
  assert.equal(parseWebTree(cap.tree).v, 2);
  assert.equal(ctx.reports[0]?.extractor, "v2");
  assertCleaned(ctx);
});

test("v2 (bancos): sin reserva; el fallo es «demasiado compleja» y v1 no se ejecuta", async () => {
  const ctx = setup({ snapshotError: true }, { extractor: "v2" });
  await assert.rejects(ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {}), (e: unknown) => {
    assert.ok(e instanceof WebImportError && e.code === "tooComplex");
    assert.equal(e.message, "la página es demasiado compleja para importarla");
    return true;
  });
  assert.equal(ctx.count("Runtime.evaluate", isExtract), 0);
  assert.deepEqual(ctx.lines, ["[importar web] extractor v2 → fallo sin reserva: cdpError (rawFallback=0)"]);
  assert.equal(ctx.reports[0]?.extractor, null);
  assertCleaned(ctx);

  const ok = setup({ snapshotFile: FORMULARIO }, { extractor: "v2" });
  assert.equal(parseWebTree((await ok.importer.capture({ url: `${base}/`, device: "mobile" }, {})).tree).v, 2);
  assertCleaned(ok);
});

// Enrutamiento: con v1 el importador entrega tal cual lo que devuelve `extractPage` (aquí, la respuesta prefabricada
// del Chrome falso) sin pasar por v2. La compatibilidad del extractor v1 real está en `extract.compat.test.ts`.
test("JAV_WEB_EXTRACTOR=v1: enruta a extractPage y entrega su respuesta sin tocar (sin hilo, sondeo ni snapshot)", async () => {
  const ctx = setup({ tree: BASIC_V1, snapshotFile: FORMULARIO }, { extractor: extractorModeOf("v1") });
  const cap = await ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {});
  assert.equal(cap.tree, BASIC_V1);
  assert.equal(ctx.pool.jobs.length, 0, "no arrancó ningún hilo");
  assert.equal(ctx.count("Runtime.evaluate", isCount), 0);
  assert.equal(ctx.count("DOMSnapshot.captureSnapshot"), 0);
  assert.equal(ctx.count("Runtime.callFunctionOn"), 0);
  assert.deepEqual(ctx.lines, []);
  assert.deepEqual(
    ctx.reports.map((r) => [r.mode, r.extractor, r.fallback]),
    [["v1", "v1", null]],
  );
  assertCleaned(ctx);
});

test("extractorModeOf: solo v1|v2|auto; lo demás es auto", () => {
  assert.equal(extractorModeOf(undefined), "auto");
  assert.equal(extractorModeOf(""), "auto");
  assert.equal(extractorModeOf(" V1 "), "v1");
  assert.equal(extractorModeOf("v2"), "v2");
  assert.equal(extractorModeOf("v3"), "auto");
  assert.equal(extractorModeOf("__proto__"), "auto");
});

// ── Cancelación y limpieza ───────────────────────────────────────────────────────────────────────

test("el sondeo de Chrome solo consume líneas JSON completas", () => {
  const path = join(dir, "parcial.jsonl");
  writeFileSync(path, '{"method":"Page.enable"}\n{"method":"DOMSnapshot.');
  assert.deepEqual(readFakeLog(path), [{ method: "Page.enable" }]);
  appendFileSync(path, 'captureSnapshot"}\n');
  assert.deepEqual(readFakeLog(path).map(entry => entry.method), ["Page.enable", "DOMSnapshot.captureSnapshot"]);
  appendFileSync(path, '{inválido}\n');
  assert.throws(() => readFakeLog(path), SyntaxError);
});

test("cancelar durante el snapshot mata el hilo y Chrome; no es reserva", async () => {
  const ctx = setup({ snapshotFile: FORMULARIO, hangSnapshot: true });
  const ac = new AbortController();
  const run = ctx.importer.capture({ url: `${base}/`, device: "desktop" }, { signal: ac.signal });
  run.catch(() => {});
  await waitFor(() => ctx.count("DOMSnapshot.captureSnapshot") > 0);
  assert.equal(ctx.count("DOMSnapshot.captureSnapshot"), 1, "el snapshot está en curso antes de cancelar");
  assert.equal(ctx.pool.jobs.length, 1);
  ac.abort();
  await assert.rejects(run, code("canceled"));
  assert.equal(ctx.count("Runtime.evaluate", isExtract), 0, "cancelar no cae a v1");
  assert.deepEqual(ctx.lines, []);
  assert.equal(ctx.importer.busy(), false);
  assertCleaned(ctx);
});

test("cancelar mientras carga la página también termina el hilo precalentado", async () => {
  const ctx = setup({ hangNavigate: true });
  const ac = new AbortController();
  const run = ctx.importer.capture({ url: `${base}/`, device: "desktop" }, { signal: ac.signal });
  run.catch(() => {});
  await waitFor(() => ctx.count("Page.navigate") > 0);
  assert.equal(ctx.pool.jobs.length, 1, "el hilo arranca en launch, en paralelo con Chrome");
  ac.abort();
  await assert.rejects(run, code("canceled"));
  assertCleaned(ctx);
});
