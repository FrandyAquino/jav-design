/**
 * Corrida de la captura web en el mismo proceso (spec 066 · F0-T3; F1-T10 añade `v2` y `auto`). Recorre el
 * camino real del producto sin servidor de Jav ni editor: `createWebImporter` (Chrome aislado por pipe, perfil
 * temporal, sumidero de proxy) → árbol validado (`treeOfCapture`) → `webImportOp` → `applyOps` sobre `blankDocument`. Mide cada etapa
 * (`onStep` del importador + marcas propias) y el bloqueo máximo del hilo principal durante el trabajo síncrono.
 * El árbol se toma como `webRpc`: el `parsed` que el importador ya validó, y solo sin él se vuelve a validar
 * (`treeOfCapture`), para no medir un `parseWebTree` que el producto no hace.
 *
 * Red: la política del producto (`createNetPolicy`, sin tocar `netPolicy.ts`) envuelta para que solo deje pasar
 * `127.0.0.1:<puerto del fixture>`; el DNS está desactivado (cualquier nombre falla) y no hay IPs propias. Además
 * el registro del servidor de fixtures permite comprobar que todas las peticiones fueron de loopback.
 *
 * Escalado (spec 066 · F3-T8): `simplify: false` decodifica sin aplanar (`noSimplifyPool`: el hilo de siempre con
 * los ganchos de `noSimplifyHooks.ts`, porque el producto no tiene interruptor) y `componentize: true` convierte como la
 * captura en vivo (`webImportOp` con `componentize`) y, fuera de la ventana medida, comprueba la paridad de lo que se
 * pinta (`componentParity.ts`). `flattenable` cuenta, también fuera de la ventana, los envoltorios que el aplanado
 * quitaría del árbol recibido: 0 con aplanado (comprobación de que estaba encendido) y > 0 sin él si la página los tiene.
 *
 * Solo herramientas de desarrollo; nada de aquí entra en el producto.
 */
import { Worker } from "node:worker_threads";
import { resolve as resolvePath } from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { sniffImage } from "../../src/core/model/imageInfo.ts";
import type { JavNode } from "../../src/core/model/types.ts";
import { walk, locate } from "../../src/core/model/tree.ts";
import { applyOps } from "../../src/core/operations/ops.ts";
import { blankDocument } from "../../src/core/library/starter.ts";
import type { WebImportStep } from "../../src/core/editorProtocol.ts";
import { WEB_DEVICES, type WebDevice } from "../../src/core/web/devices.ts";
import { JAV_FIXED_PORTS, WebUrlError } from "../../src/core/web/urlPolicy.ts";
import { isValidatedWebTree, parseWebTree, type WebTree } from "../../src/core/web/webTree.ts";
import { webImportOp, type WebImageRef } from "../../src/core/web/webImport.ts";
import { simplifyWebTree } from "../../src/core/web/webSimplify.ts";
import type { WebNode } from "../../src/core/web/webTree.ts";
import { createDecoderPool, decoderWorkerUrl, type DecoderPool } from "../../src/server/web/decoderPool.ts";
import { createWebImporter, type ImporterLimits, type WebExtractReport } from "../../src/server/web/importer.ts";
import { EXTRACTOR_MODES, type ExtractorMode } from "../../src/server/web/captureSource.ts";
import { createNetPolicy, type NetPolicy, type NetSession } from "../../src/server/web/netPolicy.ts";
import type { WebCapture } from "../../src/server/web/types.ts";
import { findChrome } from "../benchmark/chrome.ts";
import { componentParity, type ComponentParity } from "./componentParity.ts";
import { FIXTURE_HOST, type FixtureRequestLog, type FixtureServer } from "./fixtureServer.ts";
import { noSimplifyExecArgv } from "./noSimplifyHooks.ts";

/**
 * Extractores (spec 066 · D5): los mismos modos que `JAV_WEB_EXTRACTOR`. `v2` sin reserva (falla si v2 falla),
 * `auto` con reserva a v1 en la misma pestaña (el motivo queda en `RunResult.extract.fallback`).
 */
export type RunnerExtractor = ExtractorMode;
export const RUNNER_EXTRACTORS: readonly RunnerExtractor[] = EXTRACTOR_MODES;

/**
 * Etapas de § Rendimiento. Del importador (`onStep`): `launch`, `load`, `settle`, `extract` (todo el paso de
 * extracción, v1 o v2 con su reserva) e `images`. Del informe del importador (`onReport`): v1 → `v1` (la evaluación
 * de `extractExpression`); v2 → `probe`, `selector`, `snapshot` (respuesta cruda de Chrome por `sendRaw`), `plan`
 * (transferir + leer + árbol compuesto en el hilo), `helper` (resolveNode + callFunctionOn), `tree` (estilo, texto y
 * JSON en el hilo) y `verify` (`parseWebTree` de comprobación en el hilo principal), más las derivadas
 * `capture` = probe + selector + snapshot + helper y `decode` = plan + tree (D15). Marcas propias en el hilo
 * principal: `parse` (selección del árbol como `webRpc`: casi 0 si el importador ya lo validó), `imageRefs`,
 * `convert` y `applyOps`.
 */
export type RunnerStage =
  | "launch" | "load" | "settle" | "extract" | "v1" | "probe" | "selector" | "snapshot" | "plan" | "helper" | "tree"
  | "verify" | "capture" | "decode" | "images" | "parse" | "imageRefs" | "convert" | "applyOps";
export const RUNNER_STAGES_V1: readonly RunnerStage[] = ["launch", "load", "settle", "extract", "v1", "images", "parse", "imageRefs", "convert", "applyOps"];
export const RUNNER_STAGES_V2: readonly RunnerStage[] = [
  "launch", "load", "settle", "extract", "probe", "snapshot", "plan", "helper", "tree", "verify", "capture", "decode", "images", "parse", "imageRefs", "convert", "applyOps",
];

/** Lo que el importador cuenta de la extracción (solo códigos y números, D5). */
export interface RunnerExtract {
  /** Extractor que produjo el árbol. */
  extractor: "v1" | "v2" | null;
  /** Motivo de la reserva a v1 (`auto`) o del fallo de v2; `null` si no hubo. */
  fallback: string | null;
  rawFallback: number;
  snapshotBytes: number | null;
  elements: number | null;
  workerStartupMs: number | null;
}
export interface RunnerFixture {
  /** Nombre del fixture en el manifiesto (solo para el informe). */
  name?: string;
  /** Archivo relativo a la raíz del servidor de fixtures (`tabla.html`). */
  file: string;
  device: WebDevice;
  /** Sin `?` (`filas=100`). */
  query?: string;
}

export interface RunOptions {
  server: FixtureServer;
  fixture: RunnerFixture;
  extractor?: RunnerExtractor;
  /** Por defecto `CHROME_PATH` o la ruta habitual (`scripts/benchmark/chrome.ts`). */
  chromePath?: string;
  /** Carpeta de perfiles temporales de Chrome (`jav-web-*`). */
  tmpRoot?: string;
  limits?: Partial<ImporterLimits>;
  signal?: AbortSignal;
  /** Aplanar envoltorios en el decodificador de v2 (por defecto `true`, como el producto). v1 nunca aplana. */
  simplify?: boolean;
  /** Agrupar repeticiones como la captura en vivo (por defecto `false`, como «Importar web…»). */
  componentize?: boolean;
}

/**
 * Pool del decodificador que no aplana: el mismo hilo (`decoderWorkerUrl()`) con los ganchos de `noSimplifyHooks.ts`
 * en `execArgv`. Exportado para el banco y el check (spec 066 · F3-T8).
 */
export function noSimplifyPool(): DecoderPool {
  return createDecoderPool({ spawn: (options) => new Worker(decoderWorkerUrl(), { ...options, execArgv: [...loaderExecArgv(process.execArgv), ...noSimplifyExecArgv()] }) });
}

/**
 * Solo las banderas de carga de módulos (`--import`, `--require`, `--loader`, `--experimental-loader`) de `argv`: un
 * hilo no admite banderas de proceso como las de `node --test`, y sin las de `tsx` no podría cargar el `.ts` del hilo.
 */
export function loaderExecArgv(argv: readonly string[]): string[] {
  const flags = ["--import", "--require", "-r", "--loader", "--experimental-loader"];
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (flags.includes(a) && i + 1 < argv.length) {
      out.push(a, argv[++i]!);
    } else if (flags.some((f) => f.startsWith("--") && a.startsWith(`${f}=`))) {
      out.push(a);
    }
  }
  return out;
}

/** Escalado de una corrida (spec 066 · F3-T8). */
export interface RunnerScale {
  simplify: boolean;
  /** Nodos del árbol web recibido (cajas, textos, imágenes, SVG, marcadores y campos). */
  treeNodes: number;
  /** Envoltorios que `simplifyWebTree` quitaría del árbol recibido (fuera de la ventana medida). */
  flattenable: number;
  /** Con `componentize`: componentes, instancias y paridad de lo que se pinta frente a la misma importación sin agrupar. */
  componentize: { components: number; instances: number; nodesPlain: number; parity: ComponentParity } | null;
}

export interface MainThreadBlock {
  /** Hueco más largo entre dos disparos de un intervalo de 1 ms (ms), de `extract` al final de `applyOps`. */
  maxGapMs: number;
  /**
   * Lo mismo, pero solo de `extract` al final de `convert`: la fila «≤ 16 ms» de D15 (en la fase 1 `applyOps` queda
   * fuera porque ya está medido aparte; spec 066 · D15).
   */
  maxGapToConvertMs: number;
  /** `monitorEventLoopDelay` (resolución 1 ms), en ms. */
  loopDelay: { max: number; p50: number; p99: number; mean: number };
  /** Ventana medida: de `extract` (inicio de la extracción) al final de `applyOps`. */
  windowMs: number;
}

export interface RunResult {
  fixture: string;
  device: WebDevice;
  extractor: RunnerExtractor;
  extract: RunnerExtract;
  url: string;
  /** ms por etapa (solo las que ocurrieron). */
  stages: Partial<Record<RunnerStage, number>>;
  totalMs: number;
  sizes: {
    /** Caracteres del JSON del árbol devuelto por la extracción. */
    treeChars: number;
    /** Bytes de la respuesta de `captureSnapshot` (0 con v1). */
    snapshotBytes: number;
    images: number;
    imageBytes: number;
    imagesUsed: number;
    fonts: number;
    /** Nodos del frame insertado en el documento (incluida la raíz). */
    nodesCreated: number;
    docJsonChars: number;
  };
  stats: ReturnType<typeof webImportOp>["stats"];
  warnings: string[];
  blocked: number;
  mainThread: MainThreadBlock;
  scale: RunnerScale;
  /** Peticiones que vio el servidor de fixtures durante la corrida. */
  requests: { count: number; rejected: number; onlyLoopback: boolean; log: FixtureRequestLog[] };
}

const round = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Política de la corrida: la del producto (puertos de Jav fijos prohibidos, DNS desactivado, sin IPs propias) y,
 * encima, solo `127.0.0.1:<port>`. Exportada para que el banco y el check la usen igual (y para probarla sin red).
 */
export function fixtureOnlyPolicy(port: number): NetPolicy {
  const inner = createNetPolicy({
    javPorts: () => JAV_FIXED_PORTS,
    selfAddresses: () => [],
    allowPrivate: false,
    resolve: () => Promise.reject(new Error("sin DNS en el arnés")),
  });
  const allowed = (raw: string): "ok" | "forbidden" | "port" => {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return "forbidden";
    }
    if (url.protocol !== "http:" || url.hostname !== FIXTURE_HOST) return "forbidden";
    const p = url.port ? Number(url.port) : 80;
    return p === port ? "ok" : "port";
  };
  return {
    async checkTarget(raw: string): Promise<NetSession> {
      const verdict = allowed(raw);
      if (verdict !== "ok") throw new WebUrlError(verdict);
      const session = await inner.checkTarget(raw);
      return {
        ...session,
        async decide(req, page) {
          const v = allowed(req.url);
          // Fuera de `127.0.0.1:<port>` no se consulta ni siquiera la política interna (ni DNS ni pin).
          if (v !== "ok") return { allow: false, reason: v };
          return session.decide(req, page);
        },
        requests: () => session.requests(),
      };
    },
  };
}

/** Bloqueo del hilo principal entre `start()` y `stop()`. Exportado para `check-live-capture.ts` (F2-T14). */
export function blockMonitor() {
  const hist = monitorEventLoopDelay({ resolution: 1 });
  let timer: ReturnType<typeof setInterval> | null = null;
  let last = 0;
  let maxGap = 0;
  let checkpoint: number | null = null;
  let t0 = 0;
  let t1 = 0;
  const tick = () => {
    const now = performance.now();
    maxGap = Math.max(maxGap, now - last);
    last = now;
  };
  return {
    start() {
      if (timer) return;
      t0 = performance.now();
      last = t0;
      hist.enable();
      timer = setInterval(tick, 1);
    },
    /** Guarda el bloqueo máximo hasta ahora (incluido el hueco en curso, que se cierra con un tick síncrono). */
    checkpoint() {
      if (timer) tick();
      checkpoint = maxGap;
    },
    stop(): MainThreadBlock {
      if (timer) {
        clearInterval(timer);
        timer = null;
        tick();
        hist.disable();
        t1 = performance.now();
      }
      const ms = (ns: number) => (Number.isFinite(ns) ? round(ns / 1e6) : 0);
      return {
        maxGapMs: round(maxGap),
        maxGapToConvertMs: round(checkpoint ?? maxGap),
        loopDelay: { max: ms(hist.max), p50: ms(hist.percentile(50)), p99: ms(hist.percentile(99)), mean: ms(hist.mean) },
        windowMs: round(Math.max(0, t1 - t0)),
      };
    },
  };
}

/** Imágenes capturadas → `data:` (como haría el lote con `attachment:`); lo que `sniffImage` no reconoce, fuera. */
function imageRefs(capture: WebCapture): { refs: Map<number, WebImageRef>; bytes: number } {
  const refs = new Map<number, WebImageRef>();
  let bytes = 0;
  for (const [index, image] of capture.images) {
    bytes += image.bytes.byteLength;
    const info = sniffImage(image.bytes);
    if (!info) continue;
    refs.set(index, { src: `data:image/${info.type};base64,${Buffer.from(image.bytes).toString("base64")}`, width: info.width, height: info.height });
  }
  return { refs, bytes };
}

/**
 * El árbol de una captura con la misma selección que `server/api/webRpc.ts`: el `parsed` que el importador validó
 * (marca de `isValidatedWebTree`, imposible de falsificar con datos) o, si no lo hay, `parseWebTree(tree)`. Copiada
 * aquí porque el runner no puede depender de `webRpc` sin arrastrar el servidor; si cambia allí, cambia aquí.
 */
export function treeOfCapture(capture: Pick<WebCapture, "tree" | "parsed">): WebTree {
  return isValidatedWebTree(capture.parsed) ? capture.parsed : parseWebTree(capture.tree);
}

function countWebNodes(root: WebNode): number {
  let n = 0;
  const stack: WebNode[] = [root];
  while (stack.length > 0) {
    const x = stack.pop()!;
    n += 1;
    if (x.k === "box") for (const c of x.children) stack.push(c);
  }
  return n;
}

function countNodes(node: JavNode): number {
  let n = 0;
  walk([node], () => {
    n += 1;
  });
  return n;
}

/** Una corrida completa. Lanza el `WebImportError` del importador tal cual (código y motivo sin texto de la página). */
export async function runCapture(options: RunOptions): Promise<RunResult> {
  const extractor = options.extractor ?? "v1";
  if (!RUNNER_EXTRACTORS.includes(extractor)) throw new Error(`extractor no soportado: ${String(extractor)}`);
  const { server, fixture } = options;
  if (!(fixture.device in WEB_DEVICES)) throw new Error(`dispositivo desconocido: ${String(fixture.device)}`);
  const url = server.url(fixture.file, fixture.query);
  const chromePath = options.chromePath ?? findChrome();
  const simplify = options.simplify !== false;
  const componentize = options.componentize === true;
  let extractReport: WebExtractReport | null = null;
  const importer = createWebImporter({
    policy: fixtureOnlyPolicy(server.port),
    findChrome: () => chromePath,
    extractor,
    ...(simplify || extractor === "v1" ? {} : { decoderPool: noSimplifyPool() }),
    onReport: (r) => {
      extractReport = r;
    },
    // El motivo de la reserva ya llega por `onReport`; la línea de consola del servidor no aporta nada aquí.
    log: () => {},
    ...(options.tmpRoot ? { tmpRoot: options.tmpRoot } : {}),
    ...(options.limits ? { limits: options.limits } : {}),
  });

  const stages: Partial<Record<RunnerStage, number>> = {};
  const marks: { step: WebImportStep; at: number }[] = [];
  const monitor = blockMonitor();
  const since = server.mark();
  const t0 = performance.now();
  let capture: WebCapture;
  try {
    capture = await importer.capture(
      { url, device: fixture.device },
      {
        onStep: (step) => {
          marks.push({ step, at: performance.now() });
          // v1 extrae en Chrome; la ventana del hilo empieza aquí para cubrir lo mismo que `snapshot`–`convert` en v2.
          if (step === "extract") monitor.start();
        },
        ...(options.signal ? { signal: options.signal } : {}),
      },
    );
  } catch (e) {
    monitor.stop();
    await importer.dispose();
    throw e;
  }
  const captured = performance.now();
  for (let i = 0; i < marks.length; i++) {
    const end = i + 1 < marks.length ? marks[i + 1]!.at : captured;
    stages[marks[i]!.step as RunnerStage] = round(end - marks[i]!.at);
  }
  monitor.start();
  const extract = extractOf(extractReport, stages);

  try {
    let t = performance.now();
    const tree = treeOfCapture(capture);
    stages.parse = round(performance.now() - t);

    t = performance.now();
    const { refs, bytes } = imageRefs(capture);
    stages.imageRefs = round(performance.now() - t);

    t = performance.now();
    const name = `${FIXTURE_HOST} · ${fixture.name ?? fixture.file}`;
    const importOptions = { name, images: refs, blocked: capture.blocked };
    const converted = webImportOp(tree, importOptions, null, componentize ? { componentize: true } : {});
    stages.convert = round(performance.now() - t);
    monitor.checkpoint();

    t = performance.now();
    const result = applyOps(blankDocument("Captura web"), [converted.op]);
    stages.applyOps = round(performance.now() - t);
    const mainThread = monitor.stop();
    const totalMs = round(performance.now() - t0);

    const id = result.bindings.web;
    const inserted = id ? locate(result.doc, id)?.node : undefined;
    const log = server.requests(since);
    // Fuera de la ventana medida: comprobaciones del escalado.
    let grouped: RunnerScale["componentize"] = null;
    if (componentize) {
      const plain = webImportOp(tree, importOptions, null);
      const parity = componentParity(plain.op, converted.op);
      const plainDoc = applyOps(blankDocument("Sin agrupar"), [plain.op]);
      const plainId = plainDoc.bindings.web;
      const plainNode = plainId ? locate(plainDoc.doc, plainId)?.node : undefined;
      grouped = { ...converted.components, nodesPlain: plainNode ? countNodes(plainNode) : 0, parity };
    }
    const scale: RunnerScale = { simplify, treeNodes: countWebNodes(tree.root), flattenable: simplifyWebTree(tree).flattened, componentize: grouped };
    return {
      fixture: fixture.name ?? fixture.file,
      device: fixture.device,
      extractor,
      extract,
      url,
      stages,
      totalMs,
      sizes: {
        treeChars: capture.tree.length,
        snapshotBytes: extract.snapshotBytes ?? 0,
        images: capture.images.size,
        imageBytes: bytes,
        imagesUsed: refs.size,
        fonts: capture.fonts?.length ?? 0,
        nodesCreated: inserted ? countNodes(inserted) : 0,
        docJsonChars: JSON.stringify(result.doc).length,
      },
      stats: converted.stats,
      warnings: converted.warnings,
      blocked: capture.blocked,
      mainThread,
      scale,
      requests: { count: log.length, rejected: log.filter((r) => r.rejected !== null).length, onlyLoopback: server.onlyLoopback(since), log },
    };
  } finally {
    monitor.stop();
    await importer.dispose();
  }
}

/** Pasa el informe del importador a las etapas del runner (y deriva `capture` y `decode`, D15). */
function extractOf(report: WebExtractReport | null, stages: Partial<Record<RunnerStage, number>>): RunnerExtract {
  if (!report) return { extractor: null, fallback: null, rawFallback: 0, snapshotBytes: null, elements: null, workerStartupMs: null };
  const ms = report.ms;
  const copy = (from: keyof typeof ms, to: RunnerStage) => {
    const v = ms[from];
    if (typeof v === "number") stages[to] = round(v);
  };
  copy("v1", "v1");
  copy("probe", "probe");
  copy("selector", "selector");
  copy("snapshot", "snapshot");
  copy("plan", "plan");
  copy("helper", "helper");
  copy("tree", "tree");
  copy("parse", "verify");
  // Derivadas solo si v2 llegó al final (con una reserva a mitad serían sumas de etapas incompletas).
  if (report.extractor === "v2") {
    stages.capture = round((ms.probe ?? 0) + (ms.selector ?? 0) + (ms.snapshot ?? 0) + (ms.helper ?? 0));
    stages.decode = round((ms.plan ?? 0) + (ms.tree ?? 0));
  }
  return {
    extractor: report.extractor,
    fallback: report.fallback,
    rawFallback: report.rawFallback,
    snapshotBytes: report.snapshotBytes,
    elements: report.elements,
    workerStartupMs: report.workerStartupMs,
  };
}

// ── Manifiesto (F0-T1) ──────────────────────────────────────────────────────

export interface ManifestFixture extends RunnerFixture {
  name: string;
  regions: string[];
  target: string[];
  canary: boolean;
  /** Fuente propia del fixture: ruta relativa que el servidor sirve como ruta virtual (`FIXTURE_FONT_ROUTES`). */
  font?: { family: string; path: string };
  /**
   * Solo para la captura en vivo (spec 066 · F2-T14): necesita cookies de la sesión del navegador, así que el
   * importador headless (`check-web-capture.ts`, bancos, grabador) lo salta. Lo mide `check-live-capture.ts`.
   */
  liveOnly?: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);

function fixtureOf(name: string | undefined, raw: unknown): ManifestFixture {
  if (!isRecord(raw)) throw new Error(`entrada del manifiesto no válida${name ? ` («${name}»)` : ""}`);
  const file = raw.file;
  if (typeof file !== "string" || !/^[A-Za-z0-9_-][A-Za-z0-9._/-]*$/.test(file) || file.split("/").some((s) => s === ".." || s.startsWith("."))) {
    throw new Error(`archivo no válido en el manifiesto: ${String(file)}`);
  }
  const device = typeof raw.device === "string" && raw.device in WEB_DEVICES ? (raw.device as WebDevice) : null;
  if (!device) throw new Error(`dispositivo no válido en «${file}»`);
  const query = typeof raw.query === "string" ? raw.query.replace(/^\?/, "") : undefined;
  const id = typeof raw.name === "string" ? raw.name : typeof raw.id === "string" ? raw.id : name ?? file.replace(/\.html$/, "");
  const f = isRecord(raw.font) && typeof raw.font.family === "string" && typeof raw.font.path === "string" ? { family: raw.font.family, path: raw.font.path } : undefined;
  return {
    name: id,
    file,
    device,
    ...(query ? { query } : {}),
    ...(f ? { font: f } : {}),
    regions: strings(raw.regions),
    target: strings(raw.target),
    canary: raw.canary === true,
    ...(raw.liveOnly === true ? { liveOnly: true } : {}),
  };
}

/**
 * Normaliza `manifest.json` de F0-T1. Acepta un arreglo de entradas, un objeto `{ nombre: entrada }` o
 * `{ fixtures: … }` con cualquiera de los dos: la forma exacta la decide F0-T1 y aquí no se presupone.
 */
export function parseFixtureManifest(raw: unknown): ManifestFixture[] {
  const body = isRecord(raw) && "fixtures" in raw ? raw.fixtures : raw;
  if (Array.isArray(body)) return body.map((e) => fixtureOf(undefined, e));
  if (isRecord(body)) return Object.entries(body).filter(([k]) => !k.startsWith("$")).map(([k, v]) => fixtureOf(k, v));
  throw new Error("manifest.json no tiene fixtures");
}

// ── Uso suelto ──────────────────────────────────────────────────────────────
// `npx tsx scripts/web-capture/runner.ts [--fixture dialogo,tabla] [--port 4880] [--query filas=100] [--extractor v1|v2|auto]
//    [--simplify on|off] [--componentize on|off]`
if (process.argv[1] && resolvePath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const { assertSafePorts } = await import("../safePorts.ts");
  const { FIXTURE_FONT_ROUTES, FIXTURE_ROOT, FIXTURE_PORT_RANGE, startFixtureServer } = await import("./fixtureServer.ts");
  const arg = (name: string) => {
    const i = process.argv.indexOf(name);
    return i === -1 ? undefined : process.argv[i + 1];
  };
  const port = Number(arg("--port") ?? FIXTURE_PORT_RANGE.min);
  if (port !== 0) assertSafePorts({ "--port": port });
  const extractor = (arg("--extractor") ?? "v1") as RunnerExtractor;
  if (!RUNNER_EXTRACTORS.includes(extractor)) {
    console.error(`--extractor ${extractor}: disponibles ${RUNNER_EXTRACTORS.join(", ")}.`);
    process.exit(2);
  }
  const all = parseFixtureManifest(JSON.parse(await readFile(join(FIXTURE_ROOT, "manifest.json"), "utf8")));
  const wanted = arg("--fixture")?.split(",").filter(Boolean);
  // `liveOnly` (sesión con cookies) no se puede importar headless: solo si se pide por nombre.
  const list = wanted ? all.filter((f) => wanted.includes(f.name) || wanted.includes(f.file)) : all.filter((f) => !f.liveOnly);
  if (!list.length) {
    console.error("ningún fixture coincide");
    process.exit(2);
  }
  for (const f of all) {
    if (f.font && !(f.font.path in FIXTURE_FONT_ROUTES)) {
      console.error(`${f.name}: la fuente ${f.font.path} no es una ruta virtual del servidor de fixtures`);
      process.exit(2);
    }
  }
  const onOff = (flag: string): boolean | null => {
    const v = arg(flag);
    if (v === undefined) return null;
    if (v !== "on" && v !== "off") {
      console.error(`${flag} ${v}: on u off.`);
      process.exit(2);
    }
    return v === "on";
  };
  const simplify = onOff("--simplify");
  const componentize = onOff("--componentize");
  const query = arg("--query");
  const server = await startFixtureServer({ port });
  let failed = 0;
  try {
    for (const fixture of list) {
      try {
        const r = await runCapture({
          server,
          fixture: query ? { ...fixture, query } : fixture,
          extractor,
          ...(simplify === null ? {} : { simplify }),
          ...(componentize === null ? {} : { componentize }),
        });
        const { log: _log, ...requests } = r.requests;
        console.log(JSON.stringify({ ...r, requests }, null, 2));
      } catch (e) {
        failed += 1;
        const code = isRecord(e) && typeof e.code === "string" ? e.code : "error";
        console.error(`${fixture.name}: ${code} · ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  } finally {
    await server.close();
  }
  process.exit(failed ? 1 : 0);
}
