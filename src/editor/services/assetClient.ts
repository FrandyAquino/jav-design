import { ASSET_LIMITS, AssetError, type AssetErrorCode, type VectorDetail } from "../../core/assets/assets.ts";
import { U2NETP } from "../../core/assets/matte.ts";
import { sniffImage } from "../../core/model/imageInfo.ts";
import type { NodeInput } from "../../core/model/schema.ts";
// Solo tipos: el worker (y ORT) nunca entran en el chunk del hilo principal.
import type { AssetWorkerRequest, AssetWorkerResponse } from "./assetWorker.ts";

/**
 * Cliente del worker de assets (spec 034 · D9, D10, S11). Un worker vivo como mucho y un trabajo a la vez; se
 * mata con `terminate()` a los 60 s de trabajo o tras 60 s sin uso. La imagen se comprueba (bytes, cabecera y
 * píxeles con `sniffImage`) antes de mandarla a decodificar. El modelo sale solo del mismo origen
 * (`/api/models/u2netp.onnx`), una vez por sesión, y se usa solo si su tamaño y su SHA-256 son los fijados.
 */

export type AssetRunRequest =
  | { kind: "removeBackground"; image: Uint8Array }
  | { kind: "vectorize"; image: Uint8Array; colors: number; detail: VectorDetail; smooth: boolean; name: string };

export type AssetRunResult =
  | { kind: "removeBackground"; image: Uint8Array; width: number; height: number }
  | { kind: "vectorize"; node: NodeInput; paths: number; points: number; trimmed: boolean };

export const MODEL_PATH = `/api/models/${U2NETP.file}`;
/** Tope de bytes del modelo descargado (como la ruta del servidor, S12). */
export const MODEL_MAX_BYTES = 8 * 1024 * 1024;

/** Lo mínimo de un `Worker` (así se prueba sin navegador). */
export interface AssetWorkerLike {
  onmessage: ((e: { data: unknown }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  postMessage(msg: AssetWorkerRequest, transfer?: Transferable[]): void;
  terminate(): void;
}

export interface AssetClientDeps {
  makeWorker(): AssetWorkerLike;
  fetch(url: string, init: RequestInit): Promise<Response>;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  /** Tiempo máximo de un trabajo (60 s). */
  jobMs?: number;
  /** Vida del worker sin trabajo (60 s). */
  idleMs?: number;
}

export interface AssetClient {
  runAsset(req: AssetRunRequest, o?: { signal?: AbortSignal; onStep?(s: "model" | "running"): void }): Promise<AssetRunResult>;
  backgroundModelReady(): Promise<boolean>;
  /** Solo pruebas y cierre: mata el worker si lo hay. */
  dispose(): void;
}

/** Códigos que se aceptan del worker; cualquier otro fallo se informa como `badImage`. */
const WORKER_ERROR_CODES: readonly AssetErrorCode[] = ["badImage", "tooBig", "model"];

const WORKER_LIMITS = { maxPixels: ASSET_LIMITS.maxPixels, canvasBytes: ASSET_LIMITS.canvasBytes };

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function sha256(bytes: Uint8Array): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>));
}

/** Bytes y píxeles antes de decodificar: lo que no es PNG/JPEG/GIF/WebP o pasa de los topes no llega al worker. */
function checkImage(image: unknown): Uint8Array {
  if (!(image instanceof Uint8Array) || image.byteLength === 0) throw new AssetError("badImage");
  if (image.byteLength > ASSET_LIMITS.imageBytes) throw new AssetError("tooBig");
  const info = sniffImage(image);
  if (!info) throw new AssetError("badImage");
  if (info.width * info.height > ASSET_LIMITS.maxPixels) throw new AssetError("tooBig");
  return image;
}

const copyBuffer = (b: Uint8Array): ArrayBuffer => b.slice().buffer as ArrayBuffer;

export function createAssetClient(d: AssetClientDeps): AssetClient {
  const jobMs = d.jobMs ?? ASSET_LIMITS.processMs;
  const idleMs = d.idleMs ?? ASSET_LIMITS.processMs;
  let worker: AssetWorkerLike | null = null;
  /** El worker vivo ya creó su sesión de ORT (no hace falta volver a mandarle el modelo). */
  let workerHasModel = false;
  let busy = false;
  let cancelActive: (() => void) | null = null;
  let idleTimer: unknown = null;
  let seq = 0;
  let model: Promise<Uint8Array> | null = null;
  let ready: Promise<boolean> | null = null;

  const kill = () => {
    if (idleTimer !== null) d.clearTimeout(idleTimer);
    idleTimer = null;
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    }
    worker = null;
    workerHasModel = false;
  };

  const loadModel = (signal: AbortSignal): Promise<Uint8Array> => {
    model ??= (async () => {
      let res: Response;
      try {
        res = await d.fetch(MODEL_PATH, { method: "GET", signal, credentials: "same-origin", cache: "no-store", redirect: "error" });
      } catch {
        throw new AssetError("model");
      }
      if (!res.ok) throw new AssetError("model");
      const declared = Number(res.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > MODEL_MAX_BYTES) throw new AssetError("model");
      if (!res.body) throw new AssetError("model");
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        while (true) {
          signal.throwIfAborted();
          const { done, value } = await reader.read();
          if (done) break;
          length += value.byteLength;
          if (length > U2NETP.bytes || length > MODEL_MAX_BYTES) throw new AssetError("model");
          chunks.push(value);
        }
      } finally {
        void reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      const bytes = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      if (bytes.byteLength !== U2NETP.bytes || bytes.byteLength > MODEL_MAX_BYTES) throw new AssetError("model");
      if ((await sha256(bytes)) !== U2NETP.sha256) throw new AssetError("model");
      return bytes;
    })();
    const loading = model;
    loading.catch(() => { if (model === loading) model = null; });
    return loading;
  };

  const backgroundModelReady = (): Promise<boolean> => {
    ready ??= d
      .fetch(MODEL_PATH, { method: "HEAD", credentials: "same-origin", cache: "no-store", redirect: "error" })
      .then((r) => r.ok)
      .catch(() => false);
    return ready;
  };

  const runAsset: AssetClient["runAsset"] = async (req, o = {}) => {
    if (busy) throw new AssetError("busy");
    if (o.signal?.aborted) throw new AssetError("canceled");
    const image = checkImage(req.image);
    busy = true;
    if (idleTimer !== null) d.clearTimeout(idleTimer);
    idleTimer = null;
    const controller = new AbortController();
    const cancel = () => controller.abort(new AssetError("canceled"));
    cancelActive = cancel;
    o.signal?.addEventListener("abort", cancel, { once: true });
    const timer = d.setTimeout(() => controller.abort(new AssetError("timeout")), jobMs);
    const signal = controller.signal;
    let onAbort = () => {};
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      let modelBytes: Uint8Array | null = null;
      if (req.kind === "removeBackground") {
        o.onStep?.("model");
        if (!workerHasModel) modelBytes = await Promise.race([loadModel(signal), aborted]);
        signal.throwIfAborted();
      }
      signal.throwIfAborted();
      const result = await Promise.race([post(req, image, modelBytes, { ...o, signal }), aborted]);
      if (req.kind === "removeBackground") workerHasModel = true;
      return result;
    } catch (err) {
      if (signal.aborted) model = null;
      kill();
      throw err;
    } finally {
      d.clearTimeout(timer);
      o.signal?.removeEventListener("abort", cancel);
      signal.removeEventListener("abort", onAbort);
      cancelActive = null;
      busy = false;
      if (worker) idleTimer = d.setTimeout(kill, idleMs);
    }
  };

  const post = (
    req: AssetRunRequest,
    image: Uint8Array,
    modelBytes: Uint8Array | null,
    o: { signal?: AbortSignal; onStep?(s: "model" | "running"): void },
  ): Promise<AssetRunResult> =>
    new Promise((resolve, reject) => {
      if (!worker) {
        try {
          worker = d.makeWorker();
          workerHasModel = false;
        } catch {
          reject(new AssetError("badImage"));
          return;
        }
      }
      const w = worker;
      const id = ++seq;
      let settled = false;
      const finish = (r: { ok: true; value: AssetRunResult } | { ok: false; code: AssetErrorCode }) => {
        if (settled) return;
        settled = true;
        o.signal?.removeEventListener("abort", onAbort);
        w.onmessage = null;
        w.onerror = null;
        if (r.ok) resolve(r.value);
        else reject(new AssetError(r.code));
      };
      const onAbort = () => finish({ ok: false, code: "canceled" });
      o.signal?.addEventListener("abort", onAbort, { once: true });
      w.onmessage = (e) => {
        const res = e.data as AssetWorkerResponse | null;
        if (!res || typeof res !== "object" || res.id !== id) return;
        if ("step" in res) {
          if (res.step === "running") o.onStep?.("running");
          return;
        }
        if (!res.ok) {
          finish({ ok: false, code: WORKER_ERROR_CODES.includes(res.code) ? res.code : "badImage" });
          return;
        }
        if (res.kind !== req.kind) {
          finish({ ok: false, code: "badImage" });
          return;
        }
        if (res.kind === "removeBackground") {
          const bytes = res.image instanceof ArrayBuffer ? new Uint8Array(res.image) : null;
          const info = bytes ? sniffImage(bytes) : null;
          if (!bytes || !info || bytes.byteLength > ASSET_LIMITS.canvasBytes) finish({ ok: false, code: "badImage" });
          else finish({ ok: true, value: { kind: "removeBackground", image: bytes, width: info.width, height: info.height } });
          return;
        }
        if (!res.node || typeof res.node !== "object") {
          finish({ ok: false, code: "badImage" });
          return;
        }
        finish({ ok: true, value: { kind: "vectorize", node: res.node, paths: res.paths, points: res.points, trimmed: res.trimmed === true } });
      };
      w.onerror = () => finish({ ok: false, code: "badImage" });
      try {
        const buf = copyBuffer(image);
        if (req.kind === "removeBackground") {
          const m = modelBytes ? copyBuffer(modelBytes) : null;
          w.postMessage({ id, kind: "removeBackground", image: buf, model: m, limits: WORKER_LIMITS }, m ? [buf, m] : [buf]);
        } else {
          w.postMessage(
            { id, kind: "vectorize", image: buf, colors: req.colors, detail: req.detail, smooth: req.smooth, name: req.name, limits: WORKER_LIMITS },
            [buf],
          );
        }
      } catch {
        finish({ ok: false, code: "badImage" });
      }
    });

  return { runAsset, backgroundModelReady, dispose: () => { cancelActive?.(); kill(); } };
}

const browserDeps = (): AssetClientDeps => ({
  makeWorker: () =>
    new Worker(new URL("./assetWorker.ts", import.meta.url), { type: "module", name: "assets" }) as unknown as AssetWorkerLike,
  fetch: (url, init) => fetch(url, init),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
});

let client: AssetClient | null = null;
const defaultClient = () => (client ??= createAssetClient(browserDeps()));

/** Quita el fondo o vectoriza en el worker (uno a la vez); lanza `AssetError`. */
export function runAsset(req: AssetRunRequest, o: { signal?: AbortSignal; onStep?(s: "model" | "running"): void } = {}): Promise<AssetRunResult> {
  return defaultClient().runAsset(req, o);
}

/** ¿Sirve el servidor el modelo? (`HEAD`, cacheado por sesión: tras instalarlo hay que recargar). */
export function backgroundModelReady(): Promise<boolean> {
  return defaultClient().backgroundModelReady();
}
