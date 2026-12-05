/**
 * Arranca y vigila el hilo de decodificación del extractor v2 (spec 066 · D4, C4; F1-T7).
 *
 * - **Un hilo por captura**, que muere siempre: tras `tree`, tras un `error`, al cancelar (`AbortSignal`), al pasarse
 *   del reloj o si el llamador lo cierra. No se reutiliza: el montón del hilo ha tenido datos de una página hostil y
 *   el arranque en frío (≈ 15 ms hasta `online` y ≈ 60–70 ms hasta evaluar el módulo con `tsx`; menos empaquetado,
 *   medido en `tests/server/web/decoderPool.test.ts`) queda escondido detrás del arranque de Chrome, porque
 *   `start()` se llama en el paso `launch` (precalentado). Reutilizar ahorraría esos ms a cambio de un estado
 *   compartido entre importaciones y de lógica de reinicio; la importación ya es una a la vez.
 * - **Límites** (`SNAPSHOT_LIMITS`): `resourceLimits { maxOldGenerationSizeMb: 512, maxYoungGenerationSizeMb: 64,
 *   stackSizeMb: 4 }` (holgado para el peor snapshot admitido, 32 MB de JSON ≈ 10× en objetos, y muy por debajo de
 *   la memoria de la máquina), `env: {}` (el hilo no ve claves ni rutas del servidor) y 5 s de **trabajo** del hilo
 *   por captura (se suman `decode` y `helper`; la espera del ayudante en Chrome no cuenta, la acota el reloj de 45 s
 *   del importador y un tope de vida de 60 s). La salida estándar del hilo se descarta: nada suyo llega a la consola.
 * - **Fallos** → `DecoderError.reason` del catálogo `V2FallbackReason`: el hilo no arranca o falta su archivo →
 *   `workerUnavailable`; reloj → `workerTimeout`; `ERR_WORKER_OUT_OF_MEMORY` → `workerMemory`; códigos del hilo
 *   `contract`/`tooBig` tal cual y `empty`/`invalid` → `treeInvalid`. Ninguno lleva texto de la página.
 * - Los bytes del snapshot se **transfieren** (el `ArrayBuffer` del llamador queda desprendido): el hilo principal
 *   nunca hace `JSON.parse` del snapshot ni lo copia, salvo que el `Uint8Array` sea una vista parcial de otro búfer.
 *
 * Archivo del hilo: `./snapshotWorker.ts` cuando este módulo corre desde el código fuente y
 * `./webSnapshotWorker.mjs` (junto a `server.mjs`) cuando está empaquetado; lo decide `import.meta.url`.
 */
import { type ResourceLimits, Worker, type WorkerOptions } from "node:worker_threads";
import { SNAPSHOT_LIMITS, snapshotTreeChars, type SnapshotErrorCode, type SnapshotHelperPlan } from "../../core/web/snapshot/snapshotTypes.ts";
import type { V2FallbackReason } from "./captureSource.ts";
import { DECODER_ERROR_CODES, type DecoderReply, type SnapshotDecodeOptions, SNAPSHOT_WORKER_TAG } from "./snapshotWorker.ts";

export type { SnapshotDecodeOptions } from "./snapshotWorker.ts";

/** Motivos de reserva que puede dar el decodificador (subconjunto de `V2FallbackReason`). */
export type DecoderFailure = Extract<V2FallbackReason, "workerUnavailable" | "workerTimeout" | "workerMemory" | "contract" | "tooBig" | "treeInvalid">;

/** Único error del pool. `message` es texto fijo; `code` es el del hilo cuando lo hubo (para informes). */
export class DecoderError extends Error {
  readonly reason: DecoderFailure;
  readonly code: SnapshotErrorCode | null;
  constructor(reason: DecoderFailure, code: SnapshotErrorCode | null = null) {
    super(`decodificador v2: ${reason}`);
    this.name = "DecoderError";
    this.reason = reason;
    this.code = code;
  }
}

const REASON_OF_CODE: Readonly<Record<SnapshotErrorCode, DecoderFailure>> = Object.freeze({
  contract: "contract",
  tooBig: "tooBig",
  empty: "treeInvalid",
  invalid: "treeInvalid",
});

/** `resourceLimits` del hilo (D4). */
export const DECODER_RESOURCE_LIMITS: Readonly<ResourceLimits> = Object.freeze({
  maxOldGenerationSizeMb: SNAPSHOT_LIMITS.workerMaxOldGenerationMb,
  maxYoungGenerationSizeMb: SNAPSHOT_LIMITS.workerMaxYoungGenerationMb,
  stackSizeMb: SNAPSHOT_LIMITS.workerStackMb,
});

/** Tope para que el hilo arranque (`online`); en la práctica tarda decenas de ms. */
export const DECODER_START_MS = 5000;
/** Vida máxima de un hilo aunque nadie lo cierre (por encima del reloj de 45 s del importador). */
export const DECODER_MAX_LIFE_MS = 60_000;
/**
 * Lo más que `close()` espera a que el hilo haya parado de verdad (`terminate()` resuelto). Pasado el tope,
 * `close()` resuelve igual (el hilo ya no tiene escuchas ni trabajo que entregar) para no colgar la importación.
 */
export const DECODER_EXIT_MS = 2000;

/** Ruta del hilo según desde dónde corre este módulo (código fuente con `tsx` o `server.mjs` empaquetado). */
export function decoderWorkerUrl(moduleUrl: string = import.meta.url): URL {
  return /\.[cm]?ts$/.test(new URL(moduleUrl).pathname)
    ? new URL("./snapshotWorker.ts", moduleUrl)
    : new URL("./webSnapshotWorker.mjs", moduleUrl);
}

export interface DecoderPoolOptions {
  /** Trabajo máximo del hilo por captura (ms). Por defecto `SNAPSHOT_LIMITS.workerMs` (5 s). */
  timeoutMs?: number;
  startMs?: number;
  maxLifeMs?: number;
  resourceLimits?: ResourceLimits;
  /** Archivo del hilo (por defecto `decoderWorkerUrl()`). */
  workerUrl?: URL;
  /**
   * Inyección para pruebas: crea el hilo con las opciones que fija el pool (`env`, `resourceLimits`, `workerData`,
   * `stdout`/`stderr`). Por defecto `new Worker(workerUrl, options)`.
   */
  spawn?: (options: WorkerOptions) => Worker;
}

/** Un trabajo de decodificación con su propio hilo, ya arrancando. */
export interface SnapshotDecoderJob {
  /** Resuelve `true` cuando el hilo está en marcha y `false` si no llegó a arrancar (nunca rechaza). */
  readonly ready: Promise<boolean>;
  /** ms desde `start()` hasta `online` (`null` mientras no haya arrancado). */
  readonly startupMs: number | null;
  /** Transfiere los bytes del snapshot y devuelve los objetivos del ayudante. */
  plan(bytes: Uint8Array, opts: SnapshotDecodeOptions): Promise<SnapshotHelperPlan>;
  /**
   * Respuesta del ayudante → JSON del `WebTree v2` (≤ `SNAPSHOT_LIMITS.maxTreeChars`; ≤ 16 MiB solo si `plan` se pidió
   * con `lane: true`, F3-T6). Termina el hilo.
   */
  tree(helperJson: string): Promise<string>;
  /**
   * Termina el hilo (idempotente). Lo pendiente rechaza con `workerUnavailable`. Resuelve cuando el hilo ha
   * parado (`terminate()` resuelto), con un tope de `DECODER_EXIT_MS`.
   */
  close(): Promise<void>;
  readonly closed: boolean;
}

export interface DecoderPool {
  /** Arranca un hilo ya (precalentado, en paralelo con Chrome). `signal` lo termina al cancelar. */
  start(signal?: AbortSignal): SnapshotDecoderJob;
}

const isPosInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 0x7fffffff;

function targets(list: unknown, max: number): number[] {
  const seen = new Set<number>();
  if (Array.isArray(list)) for (const v of list) if (seen.size < max && isPosInt(v)) seen.add(v);
  return [...seen];
}

/** Respuesta del hilo con forma comprobada (es código nuestro, pero derivado de dato hostil). */
function readReply(v: unknown): DecoderReply | null {
  if (v === null || typeof v !== "object") return null;
  const m = v as Record<string, unknown>;
  if (m.type === "plan" && m.targets !== null && typeof m.targets === "object") {
    const t = m.targets as Record<string, unknown>;
    return {
      type: "plan",
      targets: {
        svg: targets(t.svg, SNAPSHOT_LIMITS.maxSvgTargets),
        topLayer: targets(t.topLayer, SNAPSHOT_LIMITS.maxTopLayerTargets),
        select: targets(t.select, SNAPSHOT_LIMITS.maxSelectTargets),
      },
    };
  }
  if (m.type === "tree" && typeof m.json === "string") return { type: "tree", json: m.json };
  if (m.type === "error" && DECODER_ERROR_CODES.includes(m.code as SnapshotErrorCode)) return { type: "error", code: m.code as SnapshotErrorCode };
  return null;
}

const abortError = (signal: AbortSignal): unknown => signal.reason ?? new DOMException("Cancelado", "AbortError");

export function createDecoderPool(options: DecoderPoolOptions = {}): DecoderPool {
  const timeoutMs = options.timeoutMs ?? SNAPSHOT_LIMITS.workerMs;
  const startMs = options.startMs ?? DECODER_START_MS;
  const maxLifeMs = options.maxLifeMs ?? DECODER_MAX_LIFE_MS;
  const resourceLimits = options.resourceLimits ?? DECODER_RESOURCE_LIMITS;
  const workerUrl = options.workerUrl ?? decoderWorkerUrl();
  const spawn = options.spawn ?? ((o: WorkerOptions) => new Worker(workerUrl, o));
  // Empaquetado no hay cargador que heredar: el hilo no recibe banderas ajenas del servidor.
  const fromSource = /\.[cm]?ts$/.test(workerUrl.pathname);

  return {
    start(signal?: AbortSignal): SnapshotDecoderJob {
      return startJob({ timeoutMs, startMs, maxLifeMs, resourceLimits, spawn, fromSource }, signal);
    },
  };
}

interface JobConfig {
  timeoutMs: number;
  startMs: number;
  maxLifeMs: number;
  resourceLimits: ResourceLimits;
  spawn: (options: WorkerOptions) => Worker;
  fromSource: boolean;
}

interface Pending {
  expect: "plan" | "tree";
  resolve: (reply: DecoderReply) => void;
  reject: (err: unknown) => void;
}

function startJob(cfg: JobConfig, signal?: AbortSignal): SnapshotDecoderJob {
  const t0 = performance.now();
  let worker: Worker | null = null;
  let online = false;
  let startupMs: number | null = null;
  let failure: unknown = null; // primer motivo de fin: lo heredan las llamadas posteriores
  let stage: "plan" | "tree" | "done" = "plan";
  let pending: Pending | null = null;
  /** Tope de la salida `tree` de este trabajo (lo fija `plan`). */
  let maxTree: number = SNAPSHOT_LIMITS.maxTreeChars;
  let budget = cfg.timeoutMs; // trabajo restante del hilo
  let busySince = 0;
  let clock: NodeJS.Timeout | null = null;
  let markReady: (ok: boolean) => void = () => {};
  const ready = new Promise<boolean>((resolve) => (markReady = resolve));
  const onlineWaiters: (() => void)[] = [];
  /** Se resuelve cuando el hilo terminado ha parado (nunca rechaza). */
  let exited: Promise<void> = Promise.resolve();

  const stopClock = () => {
    if (clock) clearTimeout(clock);
    clock = null;
    if (busySince) budget -= performance.now() - busySince;
    busySince = 0;
  };

  /** Termina el hilo una vez y rechaza lo pendiente con `err`. */
  const finish = (err: unknown) => {
    if (failure === null) failure = err;
    stage = "done";
    stopClock();
    clearTimeout(startTimer);
    clearTimeout(lifeTimer);
    signal?.removeEventListener("abort", onAbort);
    markReady(online);
    for (const w of onlineWaiters.splice(0)) w();
    const p = pending;
    pending = null;
    p?.reject(failure);
    const w = worker;
    worker = null;
    if (w) {
      w.removeAllListeners("message");
      exited = w.terminate().then(
        () => {},
        () => {},
      );
    }
  };

  const onAbort = () => signal && finish(abortError(signal));
  const startTimer = setTimeout(() => {
    if (!online) finish(new DecoderError("workerUnavailable"));
  }, cfg.startMs);
  startTimer.unref();
  const lifeTimer = setTimeout(() => finish(new DecoderError("workerUnavailable")), cfg.maxLifeMs);
  lifeTimer.unref();

  if (signal?.aborted) {
    finish(abortError(signal));
  } else {
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const options: WorkerOptions = {
        name: "jav-web-snapshot",
        workerData: SNAPSHOT_WORKER_TAG,
        // Empaquetado: entorno vacío. Desde el código fuente (pruebas y `npm run dev`), tsx necesita una caché en
        // TMPDIR y con `env: {}` caería en /tmp (prohibido en el sandbox de la fábrica): sin caché, sin rutas ni claves.
        env: cfg.fromSource ? { TSX_DISABLE_CACHE: "1" } : {},
        resourceLimits: { ...cfg.resourceLimits },
        stdout: true,
        stderr: true,
      };
      if (!cfg.fromSource) options.execArgv = [];
      const w = cfg.spawn(options);
      worker = w;
      w.unref();
      // Lo que el hilo escriba (no debería) se descarta: puede venir de datos de la página.
      w.stdout?.resume();
      w.stderr?.resume();
      w.on("online", () => {
        online = true;
        startupMs = performance.now() - t0;
        clearTimeout(startTimer);
        markReady(true);
        for (const fn of onlineWaiters.splice(0)) fn();
      });
      w.on("message", (msg: unknown) => onMessage(msg));
      w.on("error", (err: unknown) => {
        const code = err !== null && typeof err === "object" ? (err as { code?: unknown }).code : undefined;
        finish(new DecoderError(code === "ERR_WORKER_OUT_OF_MEMORY" ? "workerMemory" : "workerUnavailable"));
      });
      w.on("exit", () => finish(new DecoderError("workerUnavailable")));
    } catch {
      finish(new DecoderError("workerUnavailable"));
    }
  }

  function onMessage(msg: unknown) {
    const p = pending;
    if (!p) return finish(new DecoderError("contract"));
    const reply = readReply(msg);
    stopClock();
    // Los fallos rechazan `pending` dentro de `finish`; solo el éxito lo suelta aquí.
    if (!reply) return finish(new DecoderError("contract"));
    if (reply.type === "error") return finish(new DecoderError(REASON_OF_CODE[reply.code], reply.code));
    if (reply.type !== p.expect) return finish(new DecoderError("contract"));
    if (reply.type === "tree" && reply.json.length > maxTree) return finish(new DecoderError("tooBig"));
    pending = null;
    p.resolve(reply);
    if (reply.type === "tree") finish(new DecoderError("workerUnavailable")); // trabajo hecho: el hilo muere siempre
    else stage = "tree";
  }

  /** Envía `msg` cuando el hilo esté en marcha, con el reloj corriendo desde ya. */
  function request(expect: "plan" | "tree", send: (w: Worker) => void): Promise<DecoderReply> {
    return new Promise<DecoderReply>((resolve, reject) => {
      if (failure !== null || stage !== expect || pending) {
        reject(failure ?? new DecoderError("contract"));
        return;
      }
      pending = { expect, resolve, reject };
      busySince = performance.now();
      clock = setTimeout(() => finish(new DecoderError("workerTimeout")), Math.max(0, budget));
      const go = () => {
        const w = worker;
        if (!w || pending?.expect !== expect) return;
        try {
          send(w);
        } catch {
          finish(new DecoderError("workerUnavailable"));
        }
      };
      if (online) go();
      else onlineWaiters.push(go);
    });
  }

  return {
    ready,
    get startupMs() {
      return startupMs;
    },
    get closed() {
      return stage === "done";
    },
    async plan(bytes: Uint8Array, opts: SnapshotDecodeOptions): Promise<SnapshotHelperPlan> {
      if (bytes.byteLength > SNAPSHOT_LIMITS.maxBytes) {
        // Ni siquiera se envía; el trabajo termina aquí.
        if (failure === null && stage === "plan" && !pending) finish(new DecoderError("tooBig"));
        throw failure ?? new DecoderError("tooBig");
      }
      // El tope de salida lo fija lo que se pidió aquí (C4: 4 MB; 16 MiB solo con el carril), no lo que diga el hilo.
      maxTree = snapshotTreeChars(opts?.lane);
      const reply = await request("plan", (w) => {
        // Transferir sin copia si el `Uint8Array` es dueño de todo su `ArrayBuffer`; si no, copiar solo su vista.
        const whole = bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength;
        const buffer: ArrayBuffer = whole ? (bytes.buffer as ArrayBuffer) : bytes.slice().buffer;
        w.postMessage({ type: "decode", bytes: buffer, opts }, [buffer]);
      });
      if (reply.type !== "plan") throw new DecoderError("contract");
      return reply.targets;
    },
    async tree(helperJson: string): Promise<string> {
      if (helperJson.length > SNAPSHOT_LIMITS.maxHelperChars) {
        if (failure === null) finish(new DecoderError("tooBig"));
        throw failure ?? new DecoderError("tooBig");
      }
      const reply = await request("tree", (w) => w.postMessage({ type: "helper", json: helperJson }));
      if (reply.type !== "tree") throw new DecoderError("contract");
      return reply.json;
    },
    async close(): Promise<void> {
      finish(new DecoderError("workerUnavailable"));
      // El hilo trabajó sobre dato hostil con hasta 512 MB de montón: se espera a que pare antes de que el
      // importador cierre Chrome y la siguiente importación arranque otro hilo (C4).
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([exited, new Promise<void>((r) => (timer = setTimeout(r, DECODER_EXIT_MS)))]);
      clearTimeout(timer);
    },
  };
}
