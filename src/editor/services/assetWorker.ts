// Solo tipos de assets.ts: sus valores arrastran media core (zod, booleanas, iconos) al chunk del worker. Los
// topes llegan en cada petición desde el cliente (`ASSET_LIMITS`).
import type { AssetErrorCode, VectorDetail } from "../../core/assets/assets.ts";
import { applyMatte, MATTE_SIZE, matteInput } from "../../core/assets/matte.ts";
import { tracePointCount, traceImage, traceToNode } from "../../core/assets/trace.ts";
import type { NodeInput } from "../../core/model/schema.ts";
// Solo la URL del .wasm (Vite lo copia a dist/assets/ con hash); ORT en sí se importa con import() al usarlo.
import ortWasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";

/**
 * Worker de assets (spec 034 · D9, D10): quita el fondo (U²-Netp en onnxruntime-web, WASM de un hilo) y
 * vectoriza (trazador de `core/assets/trace.ts`) fuera del hilo de React. Sin store, sin socket y sin red: la
 * imagen y el modelo llegan como bytes del cliente (`assetClient.ts`), que ya comprobó tamaño y SHA-256. ORT
 * se carga solo la primera vez que se quita un fondo; la sesión se reutiliza mientras el worker vive.
 */

/** Topes de `ASSET_LIMITS` que aplica el worker: píxeles al decodificar y bytes de la imagen sin fondo. */
export interface AssetWorkerLimits {
  maxPixels: number;
  canvasBytes: number;
}

export type AssetWorkerRequest =
  | { id: number; kind: "removeBackground"; image: ArrayBuffer; model: ArrayBuffer | null; limits: AssetWorkerLimits }
  | { id: number; kind: "vectorize"; image: ArrayBuffer; colors: number; detail: VectorDetail; smooth: boolean; name: string; limits: AssetWorkerLimits };

export type AssetWorkerResponse =
  | { id: number; step: "running" }
  | { id: number; ok: true; kind: "removeBackground"; image: ArrayBuffer; width: number; height: number }
  | { id: number; ok: true; kind: "vectorize"; node: NodeInput; paths: number; points: number; trimmed: boolean }
  | { id: number; ok: false; code: AssetErrorCode };

/** Lado al que se reduce una imagen sin fondo que no cabe en `canvasBytes` ni como WebP. */
const FALLBACK_SIDE = 2048;

class WorkerFail extends Error {
  constructor(readonly code: AssetErrorCode) {
    super(code);
  }
}

async function decode(bytes: ArrayBuffer, limits: AssetWorkerLimits): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes]));
  } catch {
    throw new WorkerFail("badImage");
  }
  try {
    const { width, height } = bitmap;
    if (width < 1 || height < 1) throw new WorkerFail("badImage");
    if (!(width * height <= limits.maxPixels)) throw new WorkerFail("tooBig");
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new WorkerFail("badImage");
    ctx.drawImage(bitmap, 0, 0);
    return { data: ctx.getImageData(0, 0, width, height).data, width, height };
  } finally {
    bitmap.close();
  }
}

/** PNG; si pasa de `canvasBytes`, WebP 0,9; si aún pasa, WebP reducido a 2048 de lado. */
async function encode(data: Uint8ClampedArray, width: number, height: number, maxBytes: number): Promise<{ bytes: ArrayBuffer; width: number; height: number }> {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new WorkerFail("badImage");
  ctx.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  const png = await canvas.convertToBlob({ type: "image/png" });
  if (png.size <= maxBytes) return { bytes: await png.arrayBuffer(), width, height };
  const webp = await canvas.convertToBlob({ type: "image/webp", quality: 0.9 });
  if (webp.size <= maxBytes && webp.type === "image/webp") return { bytes: await webp.arrayBuffer(), width, height };
  const scale = Math.min(1, FALLBACK_SIDE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const small = new OffscreenCanvas(w, h);
  const sctx = small.getContext("2d");
  if (!sctx) throw new WorkerFail("badImage");
  sctx.drawImage(canvas, 0, 0, w, h);
  const out = await small.convertToBlob({ type: "image/webp", quality: 0.9 });
  if (out.size > maxBytes) throw new WorkerFail("tooBig");
  return { bytes: await out.arrayBuffer(), width: w, height: h };
}

type Ort = typeof import("onnxruntime-web/wasm");
type Session = Awaited<ReturnType<Ort["InferenceSession"]["create"]>>;
let session: Promise<{ ort: Ort; session: Session }> | null = null;

function loadSession(model: ArrayBuffer | null): Promise<{ ort: Ort; session: Session }> {
  if (session) return session;
  if (!model) return Promise.reject(new WorkerFail("model"));
  const bytes = new Uint8Array(model);
  session = (async () => {
    const ort = await import("onnxruntime-web/wasm");
    // Sin hilos ni proxy: no hace falta SharedArrayBuffer ni COOP/COEP. El .wasm sale del mismo origen.
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmPaths = { wasm: ortWasmUrl };
    const s = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
    return { ort, session: s };
  })();
  session.catch(() => (session = null));
  return session;
}

async function removeBackground(req: Extract<AssetWorkerRequest, { kind: "removeBackground" }>, post: (r: AssetWorkerResponse) => void) {
  const img = await decode(req.image, req.limits);
  let loaded: { ort: Ort; session: Session };
  try {
    loaded = await loadSession(req.model);
  } catch {
    throw new WorkerFail("model");
  }
  post({ id: req.id, step: "running" });
  const { ort, session: s } = loaded;
  const input = new ort.Tensor("float32", matteInput(img.data, img.width, img.height), [1, 3, MATTE_SIZE, MATTE_SIZE]);
  const outputs = await s.run({ [s.inputNames[0]]: input });
  const out = outputs[s.outputNames[0]];
  const dims = out?.dims ?? [];
  const mh = Number(dims[dims.length - 2]), mw = Number(dims[dims.length - 1]);
  if (!out || !(out.data instanceof Float32Array) || !(mw > 0) || !(mh > 0)) throw new WorkerFail("model");
  const rgba = applyMatte(img.data, img.width, img.height, out.data, mw, mh);
  const enc = await encode(rgba, img.width, img.height, req.limits.canvasBytes);
  post({ id: req.id, ok: true, kind: "removeBackground", image: enc.bytes, width: enc.width, height: enc.height });
}

async function vectorize(req: Extract<AssetWorkerRequest, { kind: "vectorize" }>, post: (r: AssetWorkerResponse) => void) {
  const img = await decode(req.image, req.limits);
  post({ id: req.id, step: "running" });
  const result = traceImage(img.data, img.width, img.height, { colors: req.colors, detail: req.detail, smooth: req.smooth });
  if (!result.layers.length) throw new WorkerFail("badImage");
  const node = traceToNode(result, { name: req.name, width: img.width, height: img.height });
  const paths = result.layers.reduce((n, l) => n + l.paths.length, 0);
  post({ id: req.id, ok: true, kind: "vectorize", node, paths, points: tracePointCount(result), trimmed: result.trimmed });
}

/** Atiende una petición; nunca lanza: los fallos salen como `{ ok: false, code }` sin detalles. */
export async function handleAssetRequest(req: AssetWorkerRequest, post: (r: AssetWorkerResponse) => void): Promise<void> {
  try {
    if (req.kind === "removeBackground") await removeBackground(req, post);
    else if (req.kind === "vectorize") await vectorize(req, post);
    else post({ id: (req as { id: number }).id, ok: false, code: "badImage" });
  } catch (err) {
    post({ id: req.id, ok: false, code: err instanceof WorkerFail ? err.code : "badImage" });
  }
}

interface WorkerScope {
  onmessage: ((e: MessageEvent<AssetWorkerRequest>) => void) | null;
  postMessage(msg: AssetWorkerResponse, transfer?: Transferable[]): void;
}

// Solo dentro de un worker (en Node, al importarlo para probar, no hay `WorkerGlobalScope`).
if (typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope !== "undefined") {
  const scope = globalThis as unknown as WorkerScope;
  scope.onmessage = (e) => {
    const post = (r: AssetWorkerResponse) => {
      if ("ok" in r && r.ok && r.kind === "removeBackground") scope.postMessage(r, [r.image]);
      else scope.postMessage(r);
    };
    void handleAssetRequest(e.data, post);
  };
}
