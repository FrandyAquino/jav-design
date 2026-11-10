import { randomBytes } from "node:crypto";
import { oneLine } from "../../core/agents/variants.ts";
import { EXTERNAL_SIGNATURE } from "../../core/agents/signature.ts";
import { ASSET_LIMITS, AssetError, type AssetErrorCode, type AssetJobKind, type AssetJobView } from "../../core/assets/assets.ts";
import type { FetchTimers } from "../web/fetcher.ts";

/**
 * Registro de trabajos en curso (spec 034 · D8, D13). Cada trabajo es un placeholder de la UI: vive solo en memoria,
 * nunca en el documento. Se difunde a todos los editores (`onChange` → `assets:jobs`) sin prompts, claves ni hilos.
 *
 * - **Topes (D13):** como mucho `maxJobs` vivos y, a la vez, uno por hueco: `image`, `stock`, `icon` y uno local
 *   (`removeBackground`/`vectorize` comparten el worker del editor). Otro del mismo hueco → `AssetError("busy")`.
 * - **Tiempo:** cada trabajo tiene su reloj (`timeoutMs`); al vencer falla con `timeout` y aborta su `signal`.
 * - **Cancelar** aborta la `signal` con `AssetError("canceled")`; nada entra al documento porque la inserción mira la
 *   señal justo antes del lote.
 * - **Sustitución atómica (D8):** `finish` quita el trabajo y difunde en el mismo turno del bucle (el que llama lo hace
 *   justo después de que el `batch` confirme).
 * - **Iconos (D7):** `claimIcon` solo para el hilo encargado, una vez; `threadSettled` falla con `agentQuit` los que
 *   ese hilo no entregó.
 */

export interface AssetJobSpec {
  kind: AssetJobKind;
  docId: string;
  pageId: string;
  parentId: string | null;
  targetId: string | null;
  box: AssetJobView["box"];
  /** Firma visible (se recorta a una línea ≤ 60). */
  by: string;
  /** Firma completa de quien lo pidió (no se difunde). */
  owner: string;
  /** Icono: hilo encargado (no se difunde). */
  threadId?: string;
  timeoutMs: number;
}

/** Cómo terminó un trabajo: lo espera quien no tiene la respuesta a mano (el `assets:done` de un icono). */
export type AssetJobOutcome = { ok: true; id?: string } | { ok: false; code: AssetErrorCode };

export type AssetJobRecord = AssetJobView & { owner: string; threadId?: string };

export interface AssetJobs {
  start(spec: AssetJobSpec): { view: AssetJobView; signal: AbortSignal };
  step(id: string, step: AssetJobView["step"]): void;
  /** Difusión como mucho cada 250 ms (la última siempre llega). */
  progress(id: string, p: number | null): void;
  /** Caja definitiva cuando se conoce después de empezar (foto de Unsplash: sus medidas llegan con la descarga). */
  setBox(id: string, box: AssetJobView["box"], parentId?: string | null): void;
  /** Icono: hilo al que se encargó (lo sabe el servidor tras `commissionIcon`). */
  assignThread(id: string, threadId: string): void;
  /** Quita y difunde en el mismo turno. `nodeId`: la capa creada (para quien espera con `settled`). */
  finish(id: string, nodeId?: string): void;
  fail(id: string, code: AssetErrorCode): void;
  cancel(id: string): boolean;
  get(id: string): AssetJobRecord | null;
  views(): AssetJobView[];
  claimIcon(jobId: string, threadId: string | null): (AssetJobView & { signal: AbortSignal }) | null;
  /** Devuelve un icono reclamado cuyo lote falló: el agente puede reintentar en el mismo turno (R7). */
  releaseIcon(jobId: string): void;
  threadSettled(threadId: string): void;
  /** Resuelve cuando el trabajo termina, falla o se cancela; `null` si no existe. Nunca rechaza. */
  settled(id: string): Promise<AssetJobOutcome> | null;
  cancelAll(): void;
}

/** Hueco de concurrencia de cada tipo (D13): los procesos locales comparten uno. */
export const ASSET_JOB_SLOT: Record<AssetJobKind, "image" | "stock" | "icon" | "local"> = {
  image: "image",
  stock: "stock",
  icon: "icon",
  removeBackground: "local",
  vectorize: "local",
};

/** Intervalo mínimo entre difusiones de progreso. */
export const PROGRESS_THROTTLE_MS = 250;
const MAX_BY = 60;
/** Tope de seguridad del reloj (el más largo de D13 es el icono, 5 min). */
const MAX_TIMEOUT_MS = 10 * 60_000;

const defaultTimers: FetchTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

interface Live {
  view: AssetJobView;
  owner: string;
  threadId?: string;
  controller: AbortController;
  timer: unknown;
  claimed: boolean;
  resolve: (o: AssetJobOutcome) => void;
  done: Promise<AssetJobOutcome>;
}

const newId = () => `a${randomBytes(6).toString("hex")}`;

function copyView(v: AssetJobView): AssetJobView {
  return {
    id: v.id,
    kind: v.kind,
    docId: v.docId,
    pageId: v.pageId,
    parentId: v.parentId,
    targetId: v.targetId,
    box: v.box ? { x: v.box.x, y: v.box.y, width: v.box.width, height: v.box.height } : null,
    step: v.step,
    progress: v.progress,
    by: v.by,
    startedAt: v.startedAt,
  };
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

function cleanBox(box: AssetJobView["box"]): AssetJobView["box"] {
  if (!box) return null;
  if (!finite(box.x) || !finite(box.y) || !finite(box.width) || !finite(box.height)) return null;
  return { x: box.x, y: box.y, width: Math.max(1, box.width), height: Math.max(1, box.height) };
}

export function createAssetJobs(o: { onChange(views: AssetJobView[]): void; now?: () => number; timers?: FetchTimers }): AssetJobs {
  const now = o.now ?? Date.now;
  const timers = o.timers ?? defaultTimers;
  const live = new Map<string, Live>();
  let lastProgressAt = -Infinity;
  let pendingProgress: unknown = null;

  const views = () => [...live.values()].map((j) => copyView(j.view));

  const emit = () => {
    if (pendingProgress !== null) {
      timers.clearTimeout(pendingProgress);
      pendingProgress = null;
    }
    try {
      o.onChange(views());
    } catch {
      // Un editor que falla al recibir no para los trabajos.
    }
  };

  /** Quita el trabajo, para su reloj, resuelve su espera y difunde (todo en el mismo turno). */
  const settle = (id: string, outcome: AssetJobOutcome, abort?: AssetErrorCode): boolean => {
    const job = live.get(id);
    if (!job) return false;
    live.delete(id);
    if (job.timer !== null) timers.clearTimeout(job.timer);
    if (abort) job.controller.abort(new AssetError(abort));
    job.resolve(outcome);
    emit();
    return true;
  };

  const fail = (id: string, code: AssetErrorCode) => {
    settle(id, { ok: false, code }, code);
  };

  return {
    start(spec) {
      if (live.size >= ASSET_LIMITS.maxJobs) throw new AssetError("busy");
      const slot = ASSET_JOB_SLOT[spec.kind];
      if (!slot) throw new AssetError("rejected");
      for (const j of live.values()) if (ASSET_JOB_SLOT[j.view.kind] === slot) throw new AssetError("busy");

      let id = newId();
      while (live.has(id)) id = newId();
      const view: AssetJobView = {
        id,
        kind: spec.kind,
        docId: spec.docId,
        pageId: spec.pageId,
        parentId: spec.parentId,
        targetId: spec.targetId,
        box: spec.targetId ? null : cleanBox(spec.box),
        step: "queued",
        progress: null,
        by: oneLine(typeof spec.by === "string" ? spec.by : "", MAX_BY) || EXTERNAL_SIGNATURE,
        startedAt: now(),
      };
      let resolve!: (o: AssetJobOutcome) => void;
      const done = new Promise<AssetJobOutcome>((r) => {
        resolve = r;
      });
      const controller = new AbortController();
      const ms = finite(spec.timeoutMs) && spec.timeoutMs > 0 ? Math.min(spec.timeoutMs, MAX_TIMEOUT_MS) : ASSET_LIMITS.processMs;
      const job: Live = { view, owner: spec.owner, controller, timer: null, claimed: false, resolve, done };
      if (spec.threadId !== undefined) job.threadId = spec.threadId;
      live.set(id, job);
      job.timer = timers.setTimeout(() => {
        job.timer = null;
        fail(id, "timeout");
      }, ms);
      emit();
      return { view: copyView(view), signal: controller.signal };
    },

    step(id, step) {
      const job = live.get(id);
      if (!job || job.view.step === step) return;
      if (step !== "queued" && step !== "model" && step !== "running") return;
      job.view.step = step;
      emit();
    },

    progress(id, p) {
      const job = live.get(id);
      if (!job) return;
      const value = p === null || !finite(p) ? null : Math.min(1, Math.max(0, p));
      if (job.view.progress === value) return;
      job.view.progress = value;
      const t = now();
      if (t - lastProgressAt >= PROGRESS_THROTTLE_MS) {
        lastProgressAt = t;
        emit();
        return;
      }
      if (pendingProgress !== null) return;
      pendingProgress = timers.setTimeout(() => {
        pendingProgress = null;
        lastProgressAt = now();
        emit();
      }, PROGRESS_THROTTLE_MS - (t - lastProgressAt));
    },

    setBox(id, box, parentId) {
      const job = live.get(id);
      if (!job || job.view.targetId) return;
      job.view.box = cleanBox(box);
      if (parentId !== undefined) job.view.parentId = parentId;
      emit();
    },

    assignThread(id, threadId) {
      const job = live.get(id);
      if (!job || job.view.kind !== "icon" || typeof threadId !== "string" || !threadId) return;
      job.threadId = threadId;
    },

    finish(id, nodeId) {
      settle(id, nodeId ? { ok: true, id: nodeId } : { ok: true });
    },

    fail,

    cancel(id) {
      if (!live.has(id)) return false;
      fail(id, "canceled");
      return true;
    },

    get(id) {
      const job = live.get(id);
      if (!job) return null;
      const out: AssetJobRecord = { ...copyView(job.view), owner: job.owner };
      if (job.threadId !== undefined) out.threadId = job.threadId;
      return out;
    },

    views,

    claimIcon(jobId, threadId) {
      if (typeof jobId !== "string" || typeof threadId !== "string" || !threadId) return null;
      const job = live.get(jobId);
      if (!job || job.view.kind !== "icon" || job.claimed || job.threadId !== threadId) return null;
      if (job.controller.signal.aborted) return null;
      job.claimed = true;
      return { ...copyView(job.view), signal: job.controller.signal };
    },

    releaseIcon(jobId) {
      const job = typeof jobId === "string" ? live.get(jobId) : undefined;
      if (job && job.view.kind === "icon") job.claimed = false;
    },

    threadSettled(threadId) {
      if (typeof threadId !== "string" || !threadId) return;
      for (const [id, job] of [...live]) {
        // Uno ya reclamado está entregándose (su lote termina en este turno): no se toca.
        if (job.view.kind === "icon" && job.threadId === threadId && !job.claimed) fail(id, "agentQuit");
      }
    },

    settled(id) {
      return live.get(id)?.done ?? null;
    },

    cancelAll() {
      for (const id of [...live.keys()]) fail(id, "canceled");
    },
  };
}
