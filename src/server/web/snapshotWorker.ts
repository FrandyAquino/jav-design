/**
 * Hilo de decodificación del extractor v2 (spec 066 · D4, C4; F1-T7). Punto de entrada de un `worker_threads`:
 * en código fuente es este archivo (`tsx` hereda su cargador en `execArgv`); empaquetado, `webSnapshotWorker.mjs`
 * junto a `server.mjs`. Lo arranca `decoderPool.ts`, que es quien le pone `env: {}`, `resourceLimits` y el reloj.
 *
 * Solo importa `core` y `node:worker_threads`: ni disco, ni red, ni procesos (lo comprueba
 * `tests/server/web/snapshotWorker.test.ts`, también en lo que importa transitivamente). La entrada es hostil
 * (bytes de una página que no controlamos); el código es nuestro y puro, así que el riesgo es agotar recursos, y eso
 * lo acotan los límites del pool. Nada de lo que llega se escribe en consola: los errores salen como **código**.
 *
 * Protocolo (un trabajo por hilo, en este orden):
 *   principal → hilo  { type: "decode", bytes: ArrayBuffer (transferido), opts }
 *   hilo → principal  { type: "plan", targets: { svg, topLayer, select } } | { type: "error", code }
 *   principal → hilo  { type: "helper", json }                             (respuesta del ayudante, ≤ 4 MB)
 *   hilo → principal  { type: "tree", json }  (WebTree v2, ≤ 4 MB; 16 MB con `opts.lane`) | { type: "error", code }
 * Tras `tree` o `error` el hilo ya no acepta nada (el pool lo termina siempre).
 *
 * El decodificador se inyecta (`SnapshotDecoder`): las pruebas usan uno falso y el de producción es el orquestador
 * de `core/web/snapshot/snapshotDecode.ts` (F1-T8) adaptado en `DEFAULT_DECODER`. Si el hilo no carga (falta el
 * archivo, error al evaluar), el pool lo ve como `workerUnavailable` y el importador usa v1: nunca se decodifica v2
 * en el hilo principal.
 */
import { readPageProjection, type PageProjection } from "../../core/web/snapshot/pageProjection.ts";
import { isMainThread, parentPort, workerData } from "node:worker_threads";
import { finishDecode, planDecode } from "../../core/web/snapshot/snapshotDecode.ts";
import { readSnapshot } from "../../core/web/snapshot/snapshotRead.ts";
import { warmDecoder } from "../../core/web/snapshot/snapshotWarmup.ts";
import { WEB_LIMITS_LANE, WEB_MAX_COORD } from "../../core/web/webTree.ts";
import { isCleanWebSvg } from "../../core/web/webSvg.ts";
import {
  isDeviceScale,
  SNAPSHOT_LIMITS,
  snapshotTreeChars,
  SnapshotError,
  type SnapshotErrorCode,
  type SnapshotHelperPlan,
  type SnapshotView,
} from "../../core/web/snapshot/snapshotTypes.ts";

// ─── Protocolo ────────────────────────────────────────────────────────────────────────────────────────────────

/** Opciones de `decode` (D4). Las fija el servidor, no la página. */
export interface SnapshotDecodeOptions {
  /** `backendNodeId` del elemento del selector; sin él, la página entera. */
  selectorBackendId?: number;
  viewport: { w: number; h: number };
  maxPageHeight: number;
  /**
   * Región en px CSS de documento (captura en vivo, F2-T4). La fija el servidor a partir de `Page.getLayoutMetrics`;
   * aquí se revalida: números finitos, `|x|`, `|y|` ≤ `WEB_MAX_COORD` y `w`, `h` en (0, `WEB_MAX_COORD`].
   */
  pageProjection?: PageProjection;
  crop?: { x: number; y: number; w: number; h: number; layoutX?: number; layoutY?: number };
  /**
   * Píxeles físicos por px CSS de la geometría del snapshot (`isDeviceScale`). La mide el servidor con
   * `Page.getLayoutMetrics` en la captura en vivo; ausente = 1 (importar web: Chrome sin escala de dispositivo).
   */
  deviceScale?: number;
  /**
   * Carril de importación (spec 066 · D7, F3-T6): decodifica con `WEB_LIMITS_LANE` y admite una salida de hasta
   * 16 MiB (`snapshotTreeChars`). Solo `true` o ausente; lo pone el servidor cuando el llamador lo pide.
   */
  lane?: true;
}

export type DecoderRequest =
  | { type: "decode"; bytes: ArrayBuffer; opts: SnapshotDecodeOptions }
  | { type: "helper"; json: string };

export type DecoderReply =
  | { type: "plan"; targets: { svg: number[]; topLayer: number[]; select: number[] } }
  | { type: "tree"; json: string }
  | { type: "error"; code: SnapshotErrorCode };

export const DECODER_ERROR_CODES: readonly SnapshotErrorCode[] = Object.freeze(["contract", "tooBig", "empty", "invalid"]);

/** Marca de `workerData` con la que el pool arranca este archivo (sin ella, importarlo no hace nada). */
export const SNAPSHOT_WORKER_TAG = "jav-web-snapshot/1";

// ─── Punto de inyección del decodificador ─────────────────────────────────────────────────────────────────────

/** Una decodificación en curso: el plan para el ayudante y cómo terminarla con su respuesta. */
export interface SnapshotDecodeSession {
  readonly plan: SnapshotHelperPlan;
  /** JSON del ayudante (dato hostil) → JSON del `WebTree v2`. Lanza `SnapshotError` (`empty`/`invalid`/…). */
  finish(helperJson: string): string;
}

/** Decodificador inyectable: vista validada → sesión. Lanza solo `SnapshotError` (cualquier otra cosa es `invalid`). */
export type SnapshotDecoder = (view: SnapshotView, opts: SnapshotDecodeOptions) => SnapshotDecodeSession;

/**
 * Decodificador de producción: el orquestador de F1-T8 en sus dos fases. Recibe la vista ya validada aquí
 * (`planDecode` la reconoce y no vuelve a leerla); el estado entre fases se queda en el hilo.
 */
export const DEFAULT_DECODER: SnapshotDecoder = (view, opts) => {
  const { lane, ...rest } = opts;
  const planned = planDecode(view, lane === true ? { ...rest, limits: WEB_LIMITS_LANE } : rest);
  return { plan: planned.plan, finish: (helperJson) => finishDecode(planned, helperJson) };
};

// ─── Sesión (pura, probada sin hilo) ──────────────────────────────────────────────────────────────────────────

const utf8 = new TextDecoder("utf-8", { fatal: true });

const isPosInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 0x7fffffff;
const isPosNum = (v: unknown, max: number): v is number => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= max;
const isCoord = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= WEB_MAX_COORD;

/** Región revalidada; `null` si no tiene la forma exacta (solo `x`, `y`, `w`, `h`). */
const CROP_KEYS: readonly string[] = ["x", "y", "w", "h", "layoutX", "layoutY"];
function readCrop(v: unknown): NonNullable<SnapshotDecodeOptions["crop"]> | null {
  const c = rec(v);
  if (!c) return null;
  if (Object.keys(c).some((k) => !CROP_KEYS.includes(k))) return null;
  if (!isCoord(c.x) || !isCoord(c.y) || !isPosNum(c.w, WEB_MAX_COORD) || !isPosNum(c.h, WEB_MAX_COORD)) return null;
  const out: NonNullable<SnapshotDecodeOptions["crop"]> = { x: c.x, y: c.y, w: c.w, h: c.h };
  // El origen del viewport de layout va en pareja: los dos o ninguno.
  if ((c.layoutX === undefined) !== (c.layoutY === undefined)) return null;
  if (c.layoutX !== undefined) {
    if (!isCoord(c.layoutX) || !isCoord(c.layoutY)) return null;
    out.layoutX = c.layoutX;
    out.layoutY = c.layoutY;
  }
  return out;
}

function rec(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** Opciones de `decode` revalidadas (vienen del servidor, pero el protocolo no confía en nadie). */
function readOptions(v: unknown): SnapshotDecodeOptions | null {
  const o = rec(v);
  const vp = rec(o?.viewport);
  if (!o || !vp) return null;
  const max = SNAPSHOT_LIMITS.maxCoord;
  if (!isPosNum(vp.w, max) || !isPosNum(vp.h, max) || !isPosNum(o.maxPageHeight, max)) return null;
  if (o.selectorBackendId !== undefined && !isPosInt(o.selectorBackendId)) return null;
  const out: SnapshotDecodeOptions = { viewport: { w: vp.w, h: vp.h }, maxPageHeight: o.maxPageHeight };
  if (o.selectorBackendId !== undefined) out.selectorBackendId = o.selectorBackendId;
  if (o.pageProjection !== undefined) {
    const projection = readPageProjection(o.pageProjection);
    if (!projection || o.crop !== undefined || o.selectorBackendId !== undefined) return null;
    out.pageProjection = projection;
  }
  if (o.crop !== undefined) {
    const crop = readCrop(o.crop);
    if (!crop) return null;
    out.crop = crop;
  }
  if (o.lane !== undefined) {
    if (o.lane !== true) return null;
    out.lane = true;
  }
  if (o.deviceScale !== undefined) {
    if (!isDeviceScale(o.deviceScale)) return null;
    out.deviceScale = o.deviceScale;
  }
  return out;
}

/** Objetivos del plan: enteros positivos, sin repetir y con sus topes (el decodificador también es código nuestro, pero su entrada no). */
function cleanTargets(list: unknown, max: number): number[] {
  const seen = new Set<number>();
  if (Array.isArray(list)) {
    for (const v of list) {
      if (seen.size >= max) break;
      if (isPosInt(v)) seen.add(v);
    }
  }
  return [...seen];
}

const codeOf = (err: unknown, otherwise: SnapshotErrorCode): SnapshotErrorCode =>
  err instanceof SnapshotError && DECODER_ERROR_CODES.includes(err.code) ? err.code : otherwise;

export interface DecoderSessionDeps {
  decoder: SnapshotDecoder;
  /** Lector hostil (por defecto `readSnapshot`); `deviceScale` ya validada (1 si no vino). */
  read?: (raw: unknown, deviceScale: number) => SnapshotView;
}

/**
 * Máquina de estados de un trabajo: `decode` → `plan`, `helper` → `tree`. Cualquier mensaje fuera de orden o con
 * forma inesperada es `contract`; tras un `error` o el `tree` todo es `contract`. Nunca lanza.
 */
export function createDecoderSession(deps: DecoderSessionDeps): { handle(msg: unknown): DecoderReply } {
  const read = deps.read ?? ((raw: unknown, deviceScale: number) => readSnapshot(raw, SNAPSHOT_LIMITS, deviceScale));
  let stage: "decode" | "helper" | "done" = "decode";
  let session: SnapshotDecodeSession | null = null;
  /** Tope de la salida de este trabajo: 4 MB salvo con el carril (`opts.lane`), 16 MiB. */
  let maxTree: number = SNAPSHOT_LIMITS.maxTreeChars;
  const fail = (code: SnapshotErrorCode): DecoderReply => {
    stage = "done";
    session = null;
    return { type: "error", code };
  };

  function decode(m: Record<string, unknown>): DecoderReply {
    const bytes = m.bytes;
    const opts = readOptions(m.opts);
    if (!(bytes instanceof ArrayBuffer) || !opts) return fail("contract");
    if (bytes.byteLength > SNAPSHOT_LIMITS.maxBytes) return fail("tooBig");
    let raw: unknown;
    try {
      // `fatal`: UTF-8 roto es forma inesperada, no se «arregla» con sustituciones.
      raw = JSON.parse(utf8.decode(new Uint8Array(bytes)));
    } catch {
      return fail("contract");
    }
    let view: SnapshotView;
    try {
      view = read(raw, opts.deviceScale ?? 1);
    } catch (err) {
      return fail(codeOf(err, "contract"));
    }
    raw = null;
    maxTree = snapshotTreeChars(opts.lane);
    try {
      session = deps.decoder(view, opts);
      const plan = rec(session.plan);
      if (!plan) return fail("invalid");
      stage = "helper";
      return {
        type: "plan",
        targets: {
          svg: cleanTargets(plan.svg, SNAPSHOT_LIMITS.maxSvgTargets),
          topLayer: cleanTargets(plan.topLayer, SNAPSHOT_LIMITS.maxTopLayerTargets),
          select: cleanTargets(plan.select, SNAPSHOT_LIMITS.maxSelectTargets),
        },
      };
    } catch (err) {
      return fail(codeOf(err, "invalid"));
    }
  }

  function helper(m: Record<string, unknown>): DecoderReply {
    const json = m.json;
    const current = session;
    if (typeof json !== "string" || !current) return fail("contract");
    if (json.length > SNAPSHOT_LIMITS.maxHelperChars) return fail("tooBig");
    try {
      const tree = current.finish(json);
      if (typeof tree !== "string") return fail("invalid");
      if (tree.length > maxTree) return fail("tooBig");
      stage = "done";
      session = null;
      return { type: "tree", json: tree };
    } catch (err) {
      return fail(codeOf(err, "invalid"));
    }
  }

  return {
    handle(msg: unknown): DecoderReply {
      const m = rec(msg);
      if (!m) return fail("contract");
      if (m.type === "decode" && stage === "decode") return decode(m);
      if (m.type === "helper" && stage === "helper") return helper(m);
      return fail("contract");
    },
  };
}

/** Lo mínimo de un `MessagePort`/`parentPort` que usa el hilo (permite probarlo con un `MessageChannel`). */
export interface DecoderPort {
  on(event: "message", listener: (msg: unknown) => void): unknown;
  postMessage(msg: DecoderReply): void;
  close(): void;
}

/** Atiende un trabajo por `port`. Tras `tree` o `error` cierra el puerto (el pool termina el hilo igualmente). */
export function serveDecoder(port: DecoderPort, deps: DecoderSessionDeps): void {
  const session = createDecoderSession(deps);
  let open = true;
  port.on("message", (msg) => {
    if (!open) return;
    const reply = session.handle(msg);
    port.postMessage(reply);
    if (reply.type !== "plan") {
      open = false;
      port.close();
    }
  });
}

// ─── Entrada del hilo ─────────────────────────────────────────────────────────────────────────────────────────

if (!isMainThread && parentPort && workerData === SNAPSHOT_WORKER_TAG) {
  serveDecoder(parentPort, { decoder: DEFAULT_DECODER });
  // F1-T10: el hilo nace en `launch` y espera ≈ 1 s a que la página cargue. En ese hueco decodifica una vez un
  // snapshot sintético nuestro (`snapshotWarmup.ts`) para que V8 compile lector, árbol y conversión antes de la
  // captura real (medido: −15…−25 ms en `tabla@2000`). Síncrono y antes de atender mensajes: un `decode` que
  // llegue antes espera en la cola. Un fallo solo deja de calentar; nada se escribe ni se envía.
  warmDecoder();
  warmSvgCheck();
}

/**
 * #5: el worker comprueba en lineal cada SVG del ayudante (`readHelper` → `isCleanWebSvg`). Sin calentar, la primera
 * pasada sobre ≈ 1,8 M de XML corre sin optimizar; aquí se compila con un SVG sintético nuestro. Nada sale del hilo.
 */
function warmSvgCheck(): void {
  try {
    let xml = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" height="10">';
    for (let i = 0; i < 400; i++) xml += `<path d="M${i % 10} 0h1v1z" fill="rgb(1, 2, 3)" stroke="none" stroke-width="1px" color="rgb(0, 0, 0)"/>`;
    xml += '<linearGradient id="j0"><stop offset="0" stop-color="#000"/></linearGradient><rect fill="url(#j0)"/><use href="#j0"/></svg>';
    for (let i = 0; i < 20; i++) isCleanWebSvg(xml);
  } catch {
    /* solo deja de calentar */
  }
}
