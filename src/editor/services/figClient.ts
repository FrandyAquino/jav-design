import { FIG_ERRORS } from "../../core/figma/figArchive.ts";
import { FIG_PASTE_ERRORS } from "../../core/figma/figClipboard.ts";
import { PEN_PASTE_ERRORS } from "../../core/pen/penClipboard.ts";
import type { NodeInput } from "../../core/model/schema.ts";
import type { FigFileStats, FigWorkerRequest, FigWorkerResponse } from "./figWorker.ts";
import type { PenPasteJob, PenPasteResult } from "./penPaste.ts";

/**
 * Cliente del worker de Figma (spec 026 · D1), también para pegar de Pen (spec 064 · D7): un worker por trabajo, el `ArrayBuffer` se transfiere (sin
 * copia), a los 60 s se mata con `terminate()` y siempre se termina al acabar. Rechaza con un `Error` cuyo
 * `message` es el motivo en minúscula («Copy exacto»).
 */

export const FIG_WORKER_TIMEOUT_MS = 60_000;
export const REASON_TIMEOUT = "la conversión tardó demasiado (más de 60 s)";

type Job =
  | { kind: "file"; bytes: ArrayBuffer; fileName: string }
  | { kind: "paste"; html: string; at: { x: number; y: number } }
  | ({ kind: "pen-paste" } & PenPasteJob);

/** Lo mínimo de un `Worker` (así se prueba sin navegador). */
export interface WorkerLike {
  onmessage: ((e: { data: unknown }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  postMessage(msg: FigWorkerRequest, transfer?: Transferable[]): void;
  terminate(): void;
}

const defaultWorker = (): WorkerLike =>
  new Worker(new URL("./figWorker.ts", import.meta.url), { type: "module", name: "figma" }) as unknown as WorkerLike;

let makeWorker: () => WorkerLike = defaultWorker;
/** Solo pruebas: sustituye la fábrica del worker (`null` vuelve a la de verdad). */
export function setFigWorkerFactory(factory: (() => WorkerLike) | null): void {
  makeWorker = factory ?? defaultWorker;
}

let seq = 0;

function run(job: Job, timeoutMs: number): Promise<FigWorkerResponse & { ok: true }> {
  const fallback = job.kind === "file" ? FIG_ERRORS.data : job.kind === "pen-paste" ? PEN_PASTE_ERRORS.unreadable : FIG_PASTE_ERRORS.unreadable;
  return new Promise((resolve, reject) => {
    let worker: WorkerLike;
    try {
      worker = makeWorker();
    } catch {
      reject(new Error(fallback));
      return;
    }
    const id = ++seq;
    let settled = false;
    const finish = (result: { ok: true; value: FigWorkerResponse & { ok: true } } | { ok: false; reason: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      if (result.ok) resolve(result.value);
      else reject(new Error(result.reason));
    };
    const timer = setTimeout(() => finish({ ok: false, reason: REASON_TIMEOUT }), timeoutMs);
    worker.onmessage = (e) => {
      const res = e.data as FigWorkerResponse | null;
      if (!res || typeof res !== "object" || res.id !== id) return;
      if (!res.ok) finish({ ok: false, reason: typeof res.error === "string" && res.error ? res.error : fallback });
      else if (res.kind !== job.kind) finish({ ok: false, reason: fallback });
      else finish({ ok: true, value: res });
    };
    // Un fallo del propio worker (sin memoria, no arrancó): sin detalles, el motivo genérico.
    worker.onerror = () => finish({ ok: false, reason: fallback });
    try {
      if (job.kind === "file") worker.postMessage({ id, kind: "file", bytes: job.bytes, fileName: job.fileName }, [job.bytes]);
      else if (job.kind === "paste") worker.postMessage({ id, kind: "paste", html: job.html, at: job.at });
      else worker.postMessage({ id, kind: "pen-paste", html: job.html, at: job.at, ...(job.images ? { images: job.images } : {}) });
    } catch {
      finish({ ok: false, reason: fallback });
    }
  });
}

export interface ConvertedFigFile {
  json: string;
  name: string;
  warnings: string[];
  stats: FigFileStats;
}

/** `.fig` → texto JSON de un `JavDocument` (lo valida después el servidor). El `ArrayBuffer` queda transferido. */
export async function convertFigFile(bytes: ArrayBuffer, fileName: string, timeoutMs = FIG_WORKER_TIMEOUT_MS): Promise<ConvertedFigFile> {
  const res = await run({ kind: "file", bytes, fileName }, timeoutMs);
  if (res.kind !== "file") throw new Error(FIG_ERRORS.data);
  return { json: res.json, name: res.name, warnings: res.warnings, stats: res.stats };
}

export interface ConvertedFigPaste {
  node: NodeInput;
  warnings: string[];
  nodes: number;
}

export async function convertFigPaste(html: string, at: { x: number; y: number }, timeoutMs = FIG_WORKER_TIMEOUT_MS): Promise<ConvertedFigPaste> {
  const res = await run({ kind: "paste", html, at }, timeoutMs);
  if (res.kind !== "paste") throw new Error(FIG_PASTE_ERRORS.unreadable);
  return { node: res.node, warnings: res.warnings, nodes: res.nodes };
}

/**
 * Pegado de Pen en el worker (spec 064 · D7): el hilo principal solo lee el HTML del evento y lo envía. Con
 * `images` (las de la carpeta elegida) la conversión las pone en sus capas de relleno.
 */
export async function convertPenPasteInWorker(job: PenPasteJob, timeoutMs = FIG_WORKER_TIMEOUT_MS): Promise<PenPasteResult> {
  const res = await run({ kind: "pen-paste", ...job }, timeoutMs);
  if (res.kind !== "pen-paste") throw new Error(PEN_PASTE_ERRORS.unreadable);
  return { node: res.node, warnings: res.warnings, imageUrls: res.imageUrls };
}
