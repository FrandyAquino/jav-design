/**
 * Medida y comprobaciones de la captura en vivo (spec 066 · fase 2, F2-T14).
 *
 *   npx tsx scripts/check-live-capture.ts [--fixture estado-vivo,dialogo,tabla,imagen-8mib] [--iterations 20]
 *     [--port 4890] [--out .factory/live-capture] [--informational-budgets | --ci-budgets] [--headed]
 *
 * Todo **en el mismo proceso**: `createHeadedCaptureSession({headlessForTests: true})` (parámetro de función, nunca
 * entorno ni mensaje), `createCaptureRpc` con el `batch`/`findSpace` de un `createRpc` sobre un almacén de documentos
 * temporal y el manejador real de `capture:*` (`createCaptureMessageHandler`) con un socket falso en memoria: el
 * «clic» es el mensaje `capture:take` y los tiempos se toman de los mensajes que el servidor enviaría al editor
 * (`capture:ghost`, `capture:done`). Scroll y foco se leen por el mismo CDP de la sesión (`testClient()`).
 *
 * Mide (p50 de `--iterations`, 20 por defecto, con la primera toma de cada página registrada aparte):
 * - `take` → `capture:ghost` (< 100 ms) y `take` → `capture:done` (≤ 0,8 s) en `estado-vivo` y `dialogo` (región
 *   visible); `tabla?filas=2000` con «Página entera» (≤ 2,5 s);
 * - bloqueo máximo del hilo principal por captura (≤ 16 ms, p50; intervalo de 1 ms y `monitorEventLoopDelay`, como
 *   el banco), también con una imagen de 8 MiB en la página (`sesion-imagen?kib=8192`, `imagen-8mib`).
 * Comprueba en cada captura (integridad, siempre obligatoria): `scrollX/scrollY` y `document.activeElement` no
 * cambian; el servidor de fixtures no recibe ninguna petición nueva tras el clic (salvo imágenes diferidas de
 * «Página entera»); `capture:done` y el registro no llevan el canario; los `secrets` del manifiesto no entran al
 * documento. Una vez: un `fetch` de la página a `127.0.0.1:{puerto de Jav}` y a `jav.localhost:{puerto}` falla y el
 * servidor de Jav simulado no recibe nada (C6; la escalada de pública a privada no se reproduce con un fixture
 * loopback: solo la cubre `livePolicy.test.ts`); la cookie persistente de `sesion-imagen.html` sobrevive a cerrar y
 * abrir con «Recordar sesiones» encendido y desaparece con él apagado (sin `capture-last.json` en disco).
 *
 * `--headed` (manual, **nunca** en CI): la misma medida con ventana. Además informa de si el archivo `Cookies` del
 * perfil persistente contiene el valor de la cookie en claro (debe estar cifrado por el Llavero en macOS o libsecret
 * en Linux) y deja en el informe los pasos manuales (ventana tapada por otra, foco) para anotarlos a mano.
 *
 * Aislamiento: `JAV_PRIVATE_DIR`, documentos y perfiles temporales (borrados al salir); servidor de fixtures en
 * 127.0.0.1 (puerto libre comprobado); servidor de Jav simulado en `--port` (bloque 4890–4899 de la fase 2) solo
 * para comprobar C6; DNS inyectado que no resuelve nada (sin red real). Nunca el perfil de Chrome de la persona.
 *
 * Sale con 1 si falla la integridad o, sin `--informational-budgets`, un umbral; con 2 si los argumentos no sirven
 * o no hay Chrome. Informe en `<out>/report.json` (o `report.headed.json`).
 */
import { constants } from "node:fs";
import { mkdir, mkdtemp, open, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { loadavg, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { EventEmitter } from "node:events";
import type { WebSocket } from "ws";
import { CAPTURE_STEPS, type CaptureStep } from "../src/core/editorProtocol.ts";
import { JAV_FIXED_PORTS } from "../src/core/web/urlPolicy.ts";
import { createCaptureRpc } from "../src/server/api/captureRpc.ts";
import { createRpc } from "../src/server/api/rpc.ts";
import { createWebCommit } from "../src/server/api/webCommit.ts";
import { createCaptureMessageHandler } from "../src/server/editor/captureMessages.ts";
import { AttachmentStore } from "../src/server/storage/attachments.ts";
import { DocStore } from "../src/server/storage/documents.ts";
import { CAPTURE_LAST_FILE, createHeadedCaptureSession, type HeadedCaptureSession } from "../src/server/web/headedSource.ts";
import { createCaptureSettingsFile, createLiveCaptureSettings } from "../src/server/web/captureSettings.ts";
import { findChrome } from "../src/server/web/chrome.ts";
import { createDecoderPool } from "../src/server/web/decoderPool.ts";
import { selfAddresses } from "../src/server/web/netPolicy.ts";
import { environment, summarize, type Summary } from "./bench/stats.ts";
import { ROOT } from "./benchmark/harness.ts";
import { assertSafePorts } from "./safePorts.ts";
import { FIXTURE_ROOT, FIXTURE_SESSION, startFixtureServer, type FixtureServer } from "./web-capture/fixtureServer.ts";
import { blockMonitor } from "./web-capture/runner.ts";
import { BLOCK_TARGET_MS, liveBlockBudget } from "./web-capture/liveBudget.ts";

// ── Argumentos ──────────────────────────────────────────────────────────────

const LIVE_PORT_RANGE = { min: 4890, max: 4899 } as const;
const LOAD_START = loadavg().map((v) => Math.round(v * 10) / 10);
const CANARY = "CANARIO-066";

interface LiveCase {
  label: string;
  file: string;
  query: string;
  region: "viewport" | "page";
  /** Presupuesto de `take` → `capture:done` (p50, ms); null = solo se mide. */
  doneMs: number | null;
  /** La imagen de la página debe entrar en la captura (está bajo el tope por imagen): si no, integridad. */
  expectImage?: boolean;
}

/** Casos de la fila F2-T14. */
const CASES: readonly LiveCase[] = [
  { label: "estado-vivo", file: "estado-vivo.html", query: "", region: "viewport", doneMs: 800 },
  { label: "dialogo", file: "dialogo.html", query: "", region: "viewport", doneMs: 800 },
  { label: "tabla", file: "tabla.html", query: "filas=2000", region: "page", doneMs: 2500 },
  { label: "imagen-8mib", file: "sesion-imagen.html", query: `kib=${FIXTURE_SESSION.maxKib}`, region: "viewport", doneMs: null },
  // 8 MiB pasa del tope por imagen (3 MiB, `LIVE_RESOURCE_LIMITS.imageEach`): `liveResources` ni la pide. Este caso,
  // justo por debajo del tope, es el que de verdad trae un cuerpo grande por `getResponseBody` (`sendRaw`).
  { label: "imagen-3mib", file: "sesion-imagen.html", query: "kib=3000", region: "viewport", doneMs: null, expectImage: true },
];
const BUDGET = { ghostMs: 100 } as const;

const argv = process.argv.slice(2);
const args = new Map<string, string>();
const flags = new Set<string>();
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]!;
  if (a === "--headed" || a === "--informational-budgets" || a === "--ci-budgets") flags.add(a);
  else if (a.startsWith("--") && i + 1 < argv.length) args.set(a, argv[++i]!);
  else {
    console.error(`argumento no reconocido: ${a}`);
    process.exit(2);
  }
}
const headed = flags.has("--headed");
const informational = flags.has("--informational-budgets");
const ciBudgets = flags.has("--ci-budgets");
if (ciBudgets && informational) {
  console.error("Los presupuestos de CI son obligatorios.");
  process.exit(2);
}
const iterations = Number(args.get("--iterations") ?? 20);
if (!Number.isInteger(iterations) || iterations < 1 || iterations > 500) {
  console.error("--iterations: entero entre 1 y 500 (la medida pide ≥ 20)");
  process.exit(2);
}
const javPort = Number(args.get("--port") ?? LIVE_PORT_RANGE.min);
assertSafePorts({ "--port": javPort });
if (javPort < LIVE_PORT_RANGE.min || javPort > LIVE_PORT_RANGE.max) {
  console.error(`--port ${javPort}: fuera del bloque de la fase 2 (${LIVE_PORT_RANGE.min}–${LIVE_PORT_RANGE.max})`);
  process.exit(2);
}
const wanted = args.get("--fixture")?.split(",").map((s) => s.trim()).filter(Boolean);
const cases = wanted ? CASES.filter((c) => wanted.includes(c.label)) : [...CASES];
if (!cases.length || (wanted && cases.length !== wanted.length)) {
  console.error(`--fixture: ninguno o alguno no coincide (${wanted?.join(", ")}); hay ${CASES.map((c) => c.label).join(", ")}`);
  process.exit(2);
}
const out = resolve(args.get("--out") ?? join(ROOT, ".factory", "live-capture"));
const chromePath = findChrome(process.env, process.platform);
if (!chromePath) {
  console.error("No hay Chrome: define CHROME_PATH. La medida en vivo necesita un Chrome real.");
  process.exit(2);
}

// Secretos del manifiesto (C2) más el canario común: nunca en respuestas ni registro; los secretos, tampoco en el documento.
const manifest = JSON.parse(await readFile(join(FIXTURE_ROOT, "manifest.json"), "utf8")) as Record<string, { secrets?: unknown }>;
const SECRETS = Object.values(manifest).flatMap((e) => (Array.isArray(e.secrets) ? e.secrets.filter((s): s is string => typeof s === "string" && s.length >= 6) : []));

// ── Socket falso: lo que el servidor enviaría al editor ─────────────────────

type Msg = Record<string, unknown>;
interface FakeSocket {
  ws: WebSocket;
  /** Espera el próximo mensaje de `type` (y `ref`, si se da) que cumpla `pred`. */
  next(type: string, ref?: string, timeoutMs?: number): Promise<{ msg: Msg; at: number }>;
  /** Callback síncrono por mensaje (con su instante), para los tiempos. */
  onMessage: ((msg: Msg, at: number) => void) | null;
  close(): void;
}

function fakeSocket(): FakeSocket {
  const ee = new EventEmitter();
  const waiters: Array<{ type: string; ref?: string; resolve: (v: { msg: Msg; at: number }) => void }> = [];
  const sock: FakeSocket = {
    ws: null as unknown as WebSocket,
    onMessage: null,
    next(type, ref, timeoutMs = 60_000) {
      return new Promise((resolveP, reject) => {
        const w = {
          type,
          ref,
          resolve: (v: { msg: Msg; at: number }) => {
            clearTimeout(t);
            resolveP(v);
          },
        };
        const t = setTimeout(() => {
          waiters.splice(waiters.indexOf(w), 1);
          reject(new Error(`sin ${type} en ${timeoutMs} ms`));
        }, timeoutMs);
        waiters.push(w);
      });
    },
    close() {
      fake.readyState = 3;
      ee.emit("close");
    },
  };
  const fake = Object.assign(ee, {
    readyState: 1,
    send(data: string) {
      const at = performance.now();
      const msg = JSON.parse(data) as Msg;
      sock.onMessage?.(msg, at);
      const i = waiters.findIndex((w) => w.type === msg.type && (w.ref === undefined || w.ref === msg.ref));
      if (i !== -1) waiters.splice(i, 1)[0]!.resolve({ msg, at });
    },
  });
  sock.ws = fake as unknown as WebSocket;
  return sock;
}

// ── Montaje ──────────────────────────────────────────────────────────────────

const tmpRoot = await mkdtemp(join(tmpdir(), "jav-live-capture-"));
const privateDir = join(tmpRoot, "private");
const docsDir = join(tmpRoot, "docs");
await mkdir(privateDir, { recursive: true, mode: 0o700 });
await mkdir(docsDir, { recursive: true });
process.env.JAV_PRIVATE_DIR = privateDir;

let fixtures: FixtureServer | null = null;
let javStub: Server | null = null;
let session: HeadedCaptureSession | null = null;
let sock: FakeSocket | null = null;
let store: DocStore | null = null;
const javHits: string[] = [];
const logCodes: string[] = [];
const integrity: string[] = [];
const thresholds: string[] = [];

async function cleanup(): Promise<void> {
  sock?.close();
  await session?.dispose().catch(() => {});
  await fixtures?.close().catch(() => {});
  if (javStub) {
    javStub.closeAllConnections();
    await new Promise<void>((r) => javStub!.close(() => r()));
  }
  await store?.flush().catch(() => {});
  await rm(tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
}
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.once(sig, () => void cleanup().finally(() => process.exit(130)));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(read: () => Promise<T | null | undefined | false>, what: string, timeoutMs = 20_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await read().catch(() => null);
    if (v) return v;
    await sleep(50);
  }
  throw new Error(`tiempo agotado esperando ${what}`);
}

let refSeq = 0;
const nextRef = () => `live-${++refSeq}`;

const report: Record<string, unknown> = {};

try {
  // Servidor de Jav simulado: solo para comprobar que la página no llega a él (C6).
  javStub = createServer((req, res) => {
    // Método, Host y cliente (sin ruta ni cuerpo): basta para distinguir el Chrome de la captura de otro proceso local.
    javHits.push(`${req.method} ${req.headers.host ?? ""} ${(req.headers["user-agent"] ?? "sin user-agent").slice(0, 60)} ${new Date().toISOString()}`);
    res.writeHead(200, { "access-control-allow-origin": "*" }).end("jav");
  });
  await new Promise<void>((ok, fail) => {
    javStub!.once("error", fail);
    javStub!.listen(javPort, "127.0.0.1", () => ok());
  });

  fixtures = await startFixtureServer({ port: 0 });

  store = new DocStore(docsDir);
  await store.init();
  const docId = await store.create("Captura en vivo", "blank");
  await store.activate(docId);
  const attachments = new AttachmentStore(store.dir);
  await attachments.init();
  const rpc = createRpc(store, { connected: () => false, request: async () => null }, attachments);

  const settings = await createLiveCaptureSettings(createCaptureSettingsFile(privateDir, (m) => logCodes.push(`ajustes:${m.length}`)));
  session = createHeadedCaptureSession({
    chromePath,
    privateDir,
    settings,
    javPorts: new Set([...JAV_FIXED_PORTS, javPort]),
    ownIps: () => new Set(selfAddresses()),
    // Sin red real: ningún nombre resuelve (los fixtures son 127.0.0.1 literal; `*.localhost` nunca usa DNS).
    lookup: async () => [],
    decoderPool: createDecoderPool(),
    ...(headed ? {} : { headlessForTests: true }),
    log: (code) => logCodes.push(code),
  });
  const s = session;
  const capture = createCaptureRpc({
    session: s,
    commit: createWebCommit({
      batch: (p) => rpc.batch!(p),
      attachments,
    }),
    findSpace: (p) => rpc.findSpace!(p),
    enabled: true,
    log: (code) => logCodes.push(code),
  });
  const handle = createCaptureMessageHandler({
    capture,
    session: s,
    settings,
    targetOf: () => ({ docId, pageId: store!.activePage(docId) }),
  });
  sock = fakeSocket();
  const ws = sock.ws;

  // ── Utilidades de la sesión ──
  const tab = () => {
    const t = s.testClient?.();
    if (!t) throw new Error("la sesión no expone testClient (¿sin headlessForTests?)");
    return t;
  };
  const evaluate = async <T>(expression: string, awaitPromise = false): Promise<T> => {
    const { client, sessionId } = tab();
    const res = await client.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise }, sessionId);
    if (res.exceptionDetails) throw new Error("evaluate lanzó");
    return (res.result as { value: T }).value;
  };
  const openBrowser = async () => {
    const ref = nextRef();
    const done = sock!.next("capture:opened", ref);
    await handle(ws, { type: "capture:open", ref });
    const { msg } = await done;
    if (msg.ok !== true) throw new Error(`capture:open falló: ${String(msg.code)}`);
  };
  const closeBrowser = async () => {
    const ref = nextRef();
    const done = sock!.next("capture:closed", ref);
    await handle(ws, { type: "capture:close", ref });
    await done;
  };
  const setRemember = async (remember: boolean) => {
    const ref = nextRef();
    const done = sock!.next("capture:settings", ref);
    await handle(ws, { type: "capture:saveSettings", ref, remember });
    const { msg } = await done;
    if (msg.ok !== true) throw new Error("capture:saveSettings falló");
  };
  const waitReady = (pathPart: string) =>
    until(
      () => evaluate<boolean>(`location.href.includes(${JSON.stringify(pathPart)}) && document.documentElement.dataset.captureReady === "1"`),
      `${pathPart} lista`,
    );
  const navigate = async (url: string, pathPart: string) => {
    const { client, sessionId } = tab();
    await client.send("Page.navigate", { url }, sessionId);
    await waitReady(pathPart);
    await until(() => Promise.resolve(session!.view().readiness?.usable === true && ["ready", "partial"].includes(session!.view().readiness!.phase)), "página capturable");
  };
  const viewState = () =>
    evaluate<string>(
      `JSON.stringify({ x: scrollX, y: scrollY, active: (function (e) { return e ? e.tagName + "#" + (e.id || "") + "." + (e.getAttribute("name") || "") : null; })(document.activeElement), hasFocus: document.hasFocus() })`,
    );

  const openStart = performance.now();
  await openBrowser();
  report.openMs = performance.now() - openStart;
  const version = (await tab().client.send("Browser.getVersion")) as { product?: string };
  report.chrome = { product: version.product ?? "?", path: chromePath, headed };

  // ── Medida por caso ──
  const results: Record<string, unknown>[] = [];
  for (const c of cases) {
    const url = fixtures.url(c.file, c.query || undefined);
    const navigateStart = performance.now();
    await navigate(url, c.file);
    const navigationToUsableMs = performance.now() - navigateStart;
    const viewport = await evaluate<{ width: number; height: number; dpr: number }>(
      "({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio })",
    );
    const imageState = c.file === "sesion-imagen.html" ? await evaluate<string>(`document.documentElement.dataset.sesionFoto || ""`) : null;
    const pageFrameGaps: number[] = [];
    const ghost: number[] = [];
    const done: number[] = [];
    const block: number[] = [];
    const loopMax: number[] = [];
    const progressOffsets: Partial<Record<CaptureStep, number[]>> = {};
    let firstTake: { ghostMs: number | null; doneMs: number; blockMaxGapMs: number; sourceFrameMaxGapMs: number | null } | null = null;
    const notes = new Set<string>();
    let images = 0;
    let nodes = 0;
    for (let i = 0; i <= iterations; i++) {
      const before = await viewState();
      const mark = fixtures.mark();
      const ref = nextRef();
      let decisionRef: string | undefined;
      let ghostAt: number | null = null;
      const progressAt: Partial<Record<CaptureStep, number>> = {};
      const leaks: string[] = [];
      sock.onMessage = (msg, at) => {
        if (msg.ref !== ref && (!decisionRef || msg.ref !== decisionRef)) return;
        if (msg.type === "capture:ghost" && ghostAt === null) ghostAt = at;
        if (msg.type === "capture:progress") {
          const step = CAPTURE_STEPS.find((step) => step === msg.step);
          if (step) progressAt[step] ??= at;
        }
        if (msg.type !== "capture:ghost") {
          const text = JSON.stringify(msg);
          if (text.includes(CANARY)) leaks.push(`${String(msg.type)} lleva el canario`);
        }
      };
      const monitor = blockMonitor();
      if (c.region === "page") {
        await evaluate(`new Promise(resolve => requestAnimationFrame(() => {
          let last = performance.now(), max = 0, frame;
          const tick = () => { const now = performance.now(); max = Math.max(max, now-last); last = now; frame = requestAnimationFrame(tick); };
          frame = requestAnimationFrame(tick);
          window.__javFinishFrameGap = () => { cancelAnimationFrame(frame); delete window.__javFinishFrameGap; return Math.max(max, performance.now()-last); };
          resolve(true);
        }))`, true);
      }
      const finished = sock.next("capture:done", ref, 30_000);
      monitor.start();
      const t0 = performance.now();
      void handle(ws, { type: "capture:take", ref, region: c.region, delayMs: 0, expectedDocId: docId, expectedPageId: store!.activePage(docId) });
      let { msg, at } = await finished;
      if (msg.ok && typeof msg.proposal === "object" && msg.proposal !== null) {
        const proposal = msg.proposal as Msg;
        if (c.region !== "page" || typeof proposal.id !== "string" || msg.id !== undefined) {
          integrity.push(`${c.label}#${i}: propuesta de página inválida`);
        } else {
          // El tiempo de la tabla incluye la aceptación y la inserción, además de preparar la propuesta.
          decisionRef = nextRef();
          const committed = sock.next("capture:done", decisionRef, 30_000);
          void handle(ws, { type: "capture:decide", ref: decisionRef, id: proposal.id, accept: true });
          ({ msg, at } = await committed);
        }
      }
      const mt = monitor.stop();
      sock.onMessage = null;
      const frameGap = c.region === "page" ? await evaluate<number>("window.__javFinishFrameGap()") : null;
      const after = await viewState();
      const label = `${c.label}#${i}`;
      if (msg.ok !== true) {
        integrity.push(`${label}: capture:done falló (${String(msg.code)})`);
        continue;
      }
      if (ghostAt === null) integrity.push(`${label}: sin capture:ghost`);
      if (before !== after) integrity.push(`${label}: cambió el scroll o el foco (${before} → ${after})`);
      const reqs = fixtures.requests(mark).filter((r) => !(c.region === "page" && /\.(?:png|jpe?g|gif|webp|svg)$/i.test(r.path ?? "")));
      if (reqs.length) integrity.push(`${label}: ${reqs.length} petición(es) nueva(s) tras el clic (${reqs.map((r) => r.path).join(", ")})`);
      for (const l of leaks) integrity.push(`${label}: ${l}`);
      const id = typeof msg.id === "string" ? msg.id : null;
      if (!id || typeof msg.nodes !== "number" || msg.nodes < 1) integrity.push(`${label}: falta la inserción de capas`);
      const docJson = JSON.stringify(await store.get(docId));
      for (const secret of SECRETS) if (docJson.includes(secret)) integrity.push(`${label}: el secreto ${secret} entró al documento (C2)`);
      if (Array.isArray(msg.warnings)) for (const w of msg.warnings) if (typeof w === "string") notes.add(w);
      images = typeof msg.images === "number" ? msg.images : images;
      nodes = typeof msg.nodes === "number" ? msg.nodes : nodes;
      // El documento no crece entre iteraciones: se borra lo capturado (fuera de la medida).
      if (id) await rpc.batch!({ ops: [{ op: "delete", id }] });
      if (i === 0) {
        firstTake = { ghostMs: ghostAt === null ? null : ghostAt - t0, doneMs: at - t0, blockMaxGapMs: mt.maxGapMs, sourceFrameMaxGapMs: frameGap };
        continue;
      }
      if (frameGap !== null) pageFrameGaps.push(frameGap);
      for (const step of CAPTURE_STEPS) {
        const atStep = progressAt[step];
        if (atStep !== undefined) (progressOffsets[step] ??= []).push(atStep - t0);
      }
      if (ghostAt !== null) ghost.push(ghostAt - t0);
      done.push(at - t0);
      block.push(mt.maxGapMs);
      loopMax.push(mt.loopDelay.max);
    }
    const sum = (xs: number[]): Summary | null => (xs.length ? summarize(xs) : null);
    const row = {
      case: c.label,
      url: `${c.file}${c.query ? `?${c.query}` : ""}`,
      region: c.region,
      viewport,
      navigationToUsableMs,
      firstTake,
      progressFromTakeMs: Object.fromEntries(CAPTURE_STEPS.flatMap((step) => {
        const samples = progressOffsets[step];
        return samples ? [[step, summarize(samples)]] : [];
      })),
      iterations: done.length,
      ghostMs: sum(ghost),
      doneMs: sum(done),
      blockMaxGapMs: sum(block),
      ...(pageFrameGaps.length ? { sourceFrameMaxGapMs: sum(pageFrameGaps) } : {}),
      loopDelayMaxMs: sum(loopMax),
      nodes,
      images,
      ...(imageState !== null ? { imageState } : {}),
      warnings: [...notes],
      budgets: { ghostMs: BUDGET.ghostMs, doneMs: c.doneMs, blockMs: liveBlockBudget(c.label, ciBudgets), targetBlockMs: BLOCK_TARGET_MS },
    };
    results.push(row);
    if (c.expectImage && images < 1) integrity.push(`${c.label}: la imagen (bajo el tope por imagen) no entró en la captura`);
    const p50 = (x: Summary | null) => (x ? x.p50 : NaN);
    if (c.region === "viewport" && !(p50(row.ghostMs) < BUDGET.ghostMs)) thresholds.push(`${c.label}: fantasma p50 ${p50(row.ghostMs)} ms ≥ ${BUDGET.ghostMs}`);
    if (c.doneMs !== null && !(p50(row.doneMs) <= c.doneMs)) thresholds.push(`${c.label}: captura p50 ${p50(row.doneMs)} ms > ${c.doneMs}`);
    const blockMs = p50(row.blockMaxGapMs);
    if (!(blockMs <= row.budgets.blockMs)) thresholds.push(`${c.label}: bloqueo del hilo p50 ${blockMs} ms > ${row.budgets.blockMs}`);
    else if (blockMs > BLOCK_TARGET_MS) console.warn(`::warning::${c.label} supera el objetivo de ${BLOCK_TARGET_MS} ms con ${blockMs} ms de bloqueo p50`);
    console.log(
      `${c.label.padEnd(12)} n=${row.iterations} fantasma p50 ${p50(row.ghostMs).toFixed(1)} ms · captura p50 ${p50(row.doneMs).toFixed(1)} ms (p95 ${row.doneMs?.p95.toFixed(1)}) · bloqueo p50 ${p50(row.blockMaxGapMs).toFixed(1)} ms (máx ${row.blockMaxGapMs?.max.toFixed(1)}) · ${nodes} nodos · ${images} imágenes${imageState ? ` · foto ${imageState}` : ""}`,
    );
  }
  report.cases = results;

  // ── C6: la página no alcanza los puertos de Jav (después de medir: sus bloqueos no cuentan en ninguna captura) ──
  await navigate(fixtures.url("dialogo.html"), "dialogo.html");
  const c6 = await evaluate<Record<string, string>>(
    `Promise.all(${JSON.stringify([`http://127.0.0.1:${javPort}/api/rpc`, `http://jav.localhost:${javPort}/ws`])}.map(function (u) {
       return fetch(u, { cache: "no-store" }).then(function () { return [u, "ok"]; }, function (e) { return [u, "falla:" + e.name]; });
     })).then(function (r) { var o = {}; r.forEach(function (p) { o[p[0]] = p[1]; }); return o; })`,
    true,
  );
  await sleep(200);
  for (const [url, result] of Object.entries(c6)) if (result === "ok") integrity.push(`C6: la página alcanzó ${url}`);
  if (javHits.length) integrity.push(`C6: el servidor de Jav simulado recibió ${javHits.length} petición(es)`);
  report.c6 = { fetch: c6, javHits: javHits.length, hits: javHits.slice(0, 10) };


  // ── Sesión: cookie persistente con «Recordar sesiones» encendido y apagado ──
  const lastFile = join(privateDir, CAPTURE_LAST_FILE);
  const exists = (p: string) => stat(p).then(() => true, () => false);
  const sessionUrl = fixtures.url("sesion-imagen.html");
  const cookieState = () => evaluate<{ sesion: string; foto: string }>(`({ sesion: document.documentElement.dataset.sesion || "", foto: document.documentElement.dataset.sesionFoto || "" })`);
  const steps: Record<string, unknown> = {};
  await navigate(sessionUrl, "sesion-imagen.html");
  steps.rememberOnFirst = await cookieState();
  // Sin espera: Chrome guarda las cookies en disco con retraso (≈ 30 s) y solo el cierre ordenado (`Browser.close` en
  // `headedSource.ts`) las vuelca antes de salir. Cerrar justo después prueba ese cierre, no el temporizador de Chrome.
  await closeBrowser();
  steps.lastFileAfterClose = await exists(lastFile);
  const cookieFile = await findCookieFile(join(privateDir, "capture-profile"));
  steps.cookieFile = cookieFile ? await plaintextCookie(cookieFile) : "sin archivo Cookies";
  await openBrowser();
  // Con «Recordar sesiones», la sesión vuelve a la última página (`capture-last.json`) sin navegar nosotros.
  steps.reopenedOnLast = await waitReady("sesion-imagen.html").then(() => true, () => false);
  if (!steps.reopenedOnLast) await navigate(sessionUrl, "sesion-imagen.html");
  steps.rememberOnReopen = await cookieState();
  await setRemember(false);
  await closeBrowser();
  steps.lastFileAfterOff = await exists(lastFile);
  await openBrowser();
  await navigate(sessionUrl, "sesion-imagen.html");
  steps.rememberOffFirst = await cookieState();
  await closeBrowser();
  await openBrowser();
  await navigate(sessionUrl, "sesion-imagen.html");
  steps.rememberOffReopen = await cookieState();
  await closeBrowser();
  steps.lastFileAtEnd = await exists(lastFile);
  report.session = steps;
  const st = (k: string) => steps[k] as { sesion: string; foto: string };
  if (st("rememberOnFirst").foto !== "cargada") integrity.push("sesión: la foto con cookie no cargó en la primera visita");
  if (steps.lastFileAfterClose !== true) integrity.push("sesión: con «Recordar sesiones» no quedó capture-last.json al cerrar");
  if (st("rememberOnReopen").sesion !== "previa") integrity.push(`sesión: con «Recordar sesiones», la cookie no sobrevivió a cerrar y abrir (${st("rememberOnReopen").sesion})`);
  if (steps.reopenedOnLast !== true) integrity.push("sesión: al reabrir no volvió a la última página");
  if (steps.lastFileAfterOff !== false || steps.lastFileAtEnd !== false) integrity.push("sesión: con «Recordar sesiones» apagado quedó capture-last.json en disco");
  if (st("rememberOffFirst").sesion !== "nueva" || st("rememberOffReopen").sesion !== "nueva") integrity.push("sesión: con «Recordar sesiones» apagado la cookie sobrevivió");
  if (headed && typeof steps.cookieFile === "string" && steps.cookieFile === "en claro") integrity.push("perfil: la cookie está en claro en el archivo Cookies (D10)");
  console.log(`sesión: ${JSON.stringify(steps)}`);

  // Registro: solo códigos (C6/C2: nunca URLs, canario ni secretos).
  for (const code of logCodes) {
    if (/https?:|127\.0\.0\.1|localhost/i.test(code) || code.includes(CANARY)) integrity.push(`registro con URL o canario: ${code.slice(0, 80)}`);
  }
  report.log = [...new Set(logCodes)];
} catch (e) {
  integrity.push(`corrida incompleta: ${e instanceof Error ? e.message : String(e)}`);
} finally {
  await cleanup();
}

// Carga de la máquina al empezar y al terminar: otra carga en paralelo multiplica los tiempos (anótalo con los números).
report.environment = { ...environment(), loadAvg: { start: LOAD_START, end: loadavg().map((v) => Math.round(v * 10) / 10) }, iterations, informationalBudgets: informational, ...(process.env.CI ? { ci: true } : {}) };
report.integrity = integrity;
report.thresholds = thresholds;
report.nodeMaxRssKiB = process.resourceUsage().maxRSS;
if (headed) {
  report.manual = [
    "Tapar la ventana de captura con otra y repetir una captura: el tiempo no debe dispararse (occlusion).",
    "Hacer clic en la ventana del editor y capturar: el menú abierto de la página no se cierra (foco emulado).",
    "Comprobar `cookieFile`: «cifrada» (Llavero en macOS, libsecret en Linux), nunca «en claro».",
  ];
}
await mkdir(out, { recursive: true });
const reportPath = join(out, headed ? "report.headed.json" : "report.json");
await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
for (const m of integrity) console.log(`✗ [integridad] ${m}`);
for (const m of thresholds) console.log(`${informational ? "·" : "✗"} [umbral] ${m}`);
console.log(`informe: ${reportPath}`);
process.exit(integrity.length || (thresholds.length && !informational) ? 1 : 0);

// ── Perfil ──────────────────────────────────────────────────────────────────

/** Ruta del archivo `Cookies` del perfil (Chrome ≥ 96 lo guarda en `Default/Network/`). */
async function findCookieFile(profile: string): Promise<string | null> {
  for (const rel of [["Default", "Network", "Cookies"], ["Default", "Cookies"]]) {
    const p = join(profile, ...rel);
    if (await stat(p).then((s) => s.isFile(), () => false)) return p;
  }
  // Algunas versiones guardan el perfil con otro nombre: se busca un nivel.
  const dirs = await readdir(profile).catch(() => [] as string[]);
  for (const d of dirs) {
    const p = join(profile, d, "Network", "Cookies");
    if (await stat(p).then((s) => s.isFile(), () => false)) return p;
  }
  return null;
}

/** «en claro» si el valor de la cookie aparece tal cual; «cifrada» si está el nombre pero no el valor; «sin escribir». */
async function plaintextCookie(file: string): Promise<string> {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const bytes = await handle.readFile();
    const hasName = bytes.includes(Buffer.from(FIXTURE_SESSION.cookie));
    if (!hasName) return "sin escribir";
    return bytes.includes(Buffer.from(FIXTURE_SESSION.value)) ? "en claro" : "cifrada";
  } finally {
    await handle.close();
  }
}
