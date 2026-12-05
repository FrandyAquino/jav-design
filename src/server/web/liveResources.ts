// Recursos de la captura en vivo (spec 066 · D8; F2-T6): imágenes y fuentes **solo de lo que la página ya cargó**.
//
// Nunca una petición nueva: ni `Network.loadNetworkResource`, ni `fetch`, ni el `fetcher` del servidor (llevarían
// las cookies de la persona a un destino que nadie eligió). Por cada URL, en orden: `Page.getResourceContent
// {frameId, url}` (árbol de recursos del marco) → `Network.getResponseBody {requestId}` (búfer abierto con
// `Network.enable` al crear la pestaña). Los dos por `sendRaw` (D6): un cuerpo de hasta 8 MiB llega en base64
// (≈ 11 MB de JSON) y aquí no se hace `JSON.parse` del mensaje en el hilo principal: el campo se localiza por su
// prefijo fijo, se comprueba el alfabeto y se decodifica con `Buffer.from(…, "base64")`. Cualquier otra forma
// (texto sin base64, claves en otro orden, escapes) → el recurso falta, sin lanzar.
//
// Tamaño antes de pedir: una respuesta CDP de más del tope del canal es un error **fatal** (mata la sesión). Por
// eso solo se pide un recurso con tamaño conocido (`dataReceived`, `loadingFinished`, `content-length`) y dentro
// de su tope; lo que pasa de `each` no se pide y sale como marcador con la nota `imageTooLarge`.
//
// Todo lo que llega es dato hostil (lo sirvió una página que no controlamos): nada se registra ni se escribe en
// disco; los bytes de imagen se reconocen con `sniffImage` (nunca SVG como imagen) y las fuentes con
// `resolveFonts` (que llama a `sniffFont`).
import { MAX_CANVAS_BATCH_BYTES, MAX_CANVAS_IMAGE_BYTES } from "../../core/agents/chat.ts";
import { sniffImage } from "../../core/model/imageInfo.ts";
import type { CaptureWarningCode } from "../../core/web/captureCopy.ts";
import { parseFontFaces } from "../../core/web/webFonts.ts";
import { WEB_LIMITS } from "../../core/web/webTree.ts";
import type { CdpParams, RawCdpClient } from "./cdp.ts";
import { type FaceSource, FONT_CAPTURE_LIMITS, resolveFonts } from "./fonts.ts";
import type { CapturedFont, CapturedImage } from "./types.ts";

const MiB = 1024 * 1024;

export const LIVE_RESOURCE_LIMITS = Object.freeze({
  /** `Network.enable` de la pestaña (D8). */
  maxTotalBufferSize: 64 * MiB,
  maxResourceBufferSize: 8 * MiB,
  /** Respuestas que se recuerdan (las más antiguas se olvidan). */
  maxEntries: 4000,
  /** Peticiones CDP en vuelo a la vez. */
  concurrency: 4,
  /** Presupuesto por defecto de `collect`: lo que no llega a tiempo, falta. */
  budgetMs: 800,
  /** Saltos de redirección que se siguen para encontrar la respuesta final de una URL. */
  maxRedirects: 5,
  /**
   * Imágenes: los mismos topes que `WEB_IMAGE_LIMITS` (`server/api/webRpc.ts`, que esta capa no importa):
   * por archivo, en total y cuántas.
   */
  imageEach: MAX_CANVAS_IMAGE_BYTES,
  imageTotal: MAX_CANVAS_BATCH_BYTES,
  imageCount: WEB_LIMITS.maxImages,
});

export type LiveResourceKind = "image" | "font";

export interface LiveResourceRequest {
  url: string;
  kind: LiveResourceKind;
}

export interface CollectOptions {
  /** Cancelación de quien llama: `collect` rechaza con su motivo. */
  signal?: AbortSignal;
  /** Tope de tiempo de toda la recogida (por defecto 800 ms); al agotarse devuelve lo que tenga. */
  budgetMs?: number;
}

export interface CollectResult {
  /** Por URL (sin fragmento), solo lo que se pudo copiar dentro de los topes. */
  resources: Map<string, CapturedImage>;
  /** URLs de imágenes que no se copiaron por pasar del tope por archivo (marcador + `imageTooLarge`). */
  tooLarge: Set<string>;
}

export interface ResourceCollector {
  /** Recursos ya cargados por la pestaña, en orden `getResourceContent` → `getResponseBody`. Sin red. */
  collect(urls: readonly LiveResourceRequest[], options?: CollectOptions): Promise<CollectResult>;
  /** Cuántas respuestas recuerda (para pruebas y diagnósticos, sin URLs). */
  size(): number;
  dispose(): void;
}

interface Entry {
  requestId: string;
  frameId: string;
  mimeType: string;
  /**
   * Mayor tamaño **declarado** (`content-length`, `encodedDataLength` de `loadingFinished`); 0 = desconocido.
   * Cada fuente mide el mismo cuerpo: se toma el máximo, nunca la suma (sumar la cabecera y los trozos duplicaba
   * el tamaño y una imagen de 3000 KiB salía como «demasiado grande»).
   */
  declared: number;
  /** Suma de los `dataLength` de `dataReceived` (bytes decodificados recibidos, contados una sola vez). */
  received: number;
  finished: boolean;
}

/** Tamaño del cuerpo: el mayor de lo declarado y lo recibido; 0 = desconocido. */
const sizeOf = (e: Entry): number => Math.max(e.declared, e.received);

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const rec = (v: unknown): CdpParams => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as CdpParams) : {});
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

const stripHash = (u: string) => {
  const i = u.indexOf("#");
  return i === -1 ? u : u.slice(0, i);
};

const HTTP = /^https?:\/\//i;

// ── Decodificación sin `JSON.parse` ───────────────────────────────────────────────────────────────────────────

const QUOTE = 0x22;
const B64_TRUE = '"base64Encoded":true';

/** ¿Es `b` del alfabeto base64 estándar (con relleno)? */
function isB64(b: number): boolean {
  return (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a) || (b >= 0x30 && b <= 0x39) || b === 0x2b || b === 0x2f || b === 0x3d;
}

function startsAt(bytes: Uint8Array, at: number, text: string): boolean {
  if (at + text.length > bytes.length) return false;
  for (let i = 0; i < text.length; i++) if (bytes[at + i] !== text.charCodeAt(i)) return false;
  return true;
}

/**
 * Bytes del campo base64 `field` de un `result` crudo, o `null` si la forma no es exactamente
 * `{"<field>":"<b64>","base64Encoded":true}` o `{"base64Encoded":true,"<field>":"<b64>"}`. `max` acota lo
 * decodificado **antes** de decodificar; `tooBig` distingue «pasa del tope» de «forma inesperada».
 */
export function decodeRawBase64(bytes: Uint8Array, field: "content" | "body", max: number): Uint8Array | "tooBig" | null {
  const key = `"${field}":"`;
  let start: number;
  let tail: string;
  if (startsAt(bytes, 0, `{${key}`)) {
    start = key.length + 1;
    tail = `",${B64_TRUE}}`;
  } else if (startsAt(bytes, 0, `{${B64_TRUE},${key}`)) {
    start = B64_TRUE.length + key.length + 2;
    tail = '"}';
  } else return null;
  const end = bytes.length - tail.length;
  if (end < start || !startsAt(bytes, end, tail)) return null;
  const len = end - start;
  if (len === 0 || len % 4 !== 0) return null;
  if (Math.floor((len * 3) / 4) > max + 2) return "tooBig";
  for (let i = start; i < end; i++) {
    const b = bytes[i]!;
    if (b === QUOTE || !isB64(b)) return null;
    // El relleno solo al final.
    if (b === 0x3d && i < end - 2) return null;
  }
  const text = Buffer.from(bytes.buffer, bytes.byteOffset + start, len).toString("latin1");
  const out = Buffer.from(text, "base64");
  if (out.length === 0) return null;
  if (out.length > max) return "tooBig";
  return new Uint8Array(out.buffer, out.byteOffset, out.length);
}

/** `data:…;base64,…` decodificada con tope (lo que no es base64 o pasa del tope, falta). */
function decodeData(url: string, max: number): Uint8Array | "tooBig" | null {
  const m = /^data:([a-z0-9.+/-]{1,80})?(;[a-z0-9=.+-]{1,40})*;base64,/i.exec(url);
  if (!m) return null;
  const b64 = url.slice(m[0].length).replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) return null;
  if (Math.floor((b64.length * 3) / 4) > max + 2) return "tooBig";
  const out = Buffer.from(b64, "base64");
  if (out.length === 0) return null;
  if (out.length > max) return "tooBig";
  return new Uint8Array(out.buffer, out.byteOffset, out.length);
}

/** Imagen rasterizada reconocida (PNG, JPEG, GIF, WebP) o `null`. Nunca SVG. */
function asImage(bytes: Uint8Array): CapturedImage | null {
  const info = sniffImage(bytes);
  return info ? { bytes, contentType: `image/${info.type}` } : null;
}

/** Cola con concurrencia fija: `run` por cada elemento, como mucho `n` a la vez. */
async function pool<T>(items: readonly T[], n: number, run: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await run(items[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
}

/**
 * Registro de respuestas de una pestaña (`sessionId`) y recogida de sus recursos. Activa el búfer de red de
 * la pestaña (`Network.enable` con los topes de D8); los oyentes se registran antes, así no se pierde nada.
 */
export async function createResourceCollector(client: RawCdpClient, sessionId: string): Promise<ResourceCollector> {
  const entries = new Map<string, Entry>();
  const byRequest = new Map<string, string>();
  /** URL de antes de la redirección → URL nueva (sin fragmento). */
  const redirects = new Map<string, string>();
  let disposed = false;

  const forget = () => {
    while (entries.size > LIVE_RESOURCE_LIMITS.maxEntries) {
      const oldest = entries.keys().next().value!;
      const e = entries.get(oldest)!;
      if (byRequest.get(e.requestId) === oldest) byRequest.delete(e.requestId);
      entries.delete(oldest);
    }
    while (redirects.size > LIVE_RESOURCE_LIMITS.maxEntries) redirects.delete(redirects.keys().next().value!);
  };
  const entryOf = (requestId: string): Entry | undefined => {
    const url = byRequest.get(requestId);
    return url === undefined ? undefined : entries.get(url);
  };

  const off = [
    client.on("Network.requestWillBeSent", (p, sid) => {
      if (sid !== sessionId || disposed) return;
      const redirect = rec(p.redirectResponse);
      const from = str(redirect.url);
      const to = str(rec(p.request).url);
      if (from && to && HTTP.test(from) && HTTP.test(to)) {
        redirects.delete(stripHash(from));
        redirects.set(stripHash(from), stripHash(to));
        forget();
      }
    }),
    client.on("Network.responseReceived", (p, sid) => {
      if (sid !== sessionId || disposed) return;
      const requestId = str(p.requestId);
      const response = rec(p.response);
      const url = stripHash(str(response.url));
      if (!requestId || !HTTP.test(url)) return;
      let length = 0;
      for (const [k, v] of Object.entries(rec(response.headers))) {
        if (k.toLowerCase() === "content-length") length = Math.max(length, num(Number(str(v))));
      }
      entries.delete(url);
      entries.set(url, {
        requestId,
        frameId: str(p.frameId),
        mimeType: str(response.mimeType).slice(0, 100),
        declared: Math.max(length, num(response.encodedDataLength)),
        received: 0,
        finished: false,
      });
      byRequest.set(requestId, url);
      forget();
    }),
    client.on("Network.dataReceived", (p, sid) => {
      if (sid !== sessionId || disposed) return;
      const e = entryOf(str(p.requestId));
      if (e) e.received += num(p.dataLength);
    }),
    client.on("Network.loadingFinished", (p, sid) => {
      if (sid !== sessionId || disposed) return;
      const e = entryOf(str(p.requestId));
      if (!e) return;
      e.finished = true;
      e.declared = Math.max(e.declared, num(p.encodedDataLength));
    }),
  ];

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const fn of off) fn();
    entries.clear();
    byRequest.clear();
    redirects.clear();
  };

  try {
    await client.send(
      "Network.enable",
      { maxTotalBufferSize: LIVE_RESOURCE_LIMITS.maxTotalBufferSize, maxResourceBufferSize: LIVE_RESOURCE_LIMITS.maxResourceBufferSize },
      sessionId,
    );
  } catch (e) {
    dispose();
    throw e;
  }

  /** Respuesta final de una URL (siguiendo redirecciones). */
  const lookup = (url: string): { url: string; entry: Entry } | null => {
    let key = stripHash(url);
    for (let hop = 0; hop <= LIVE_RESOURCE_LIMITS.maxRedirects; hop++) {
      const e = entries.get(key);
      if (e) return { url: key, entry: e };
      const next = redirects.get(key);
      if (!next) return null;
      key = next;
    }
    return null;
  };

  /** Bytes de un recurso ya cargado: `getResourceContent` y, si falta, `getResponseBody`. */
  const read = async (url: string, entry: Entry, max: number, signal: AbortSignal): Promise<Uint8Array | "tooBig" | null> => {
    if (entry.frameId) {
      try {
        const raw = await client.sendRaw("Page.getResourceContent", { frameId: entry.frameId, url }, sessionId, { signal });
        const out = decodeRawBase64(raw, "content", max);
        if (out !== null) return out;
      } catch {
        if (signal.aborted) return null;
      }
    }
    if (signal.aborted) return null;
    try {
      const raw = await client.sendRaw("Network.getResponseBody", { requestId: entry.requestId }, sessionId, { signal });
      return decodeRawBase64(raw, "body", max);
    } catch {
      return null;
    }
  };

  async function collect(urls: readonly LiveResourceRequest[], options: CollectOptions = {}): Promise<CollectResult> {
    const { signal } = options;
    signal?.throwIfAborted();
    const resources = new Map<string, CapturedImage>();
    const tooLarge = new Set<string>();
    if (disposed) return { resources, tooLarge };

    // Presupuesto: un solo controlador para el tiempo y la cancelación de quien llama.
    const budget = new AbortController();
    const onAbort = () => budget.abort(signal?.reason);
    signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => budget.abort(new Error("presupuesto agotado")), Math.max(0, options.budgetMs ?? LIVE_RESOURCE_LIMITS.budgetMs));
    timer.unref?.();

    const used = { image: 0, font: 0 };
    const counts = { image: 0, font: 0 };
    const each = { image: LIVE_RESOURCE_LIMITS.imageEach, font: FONT_CAPTURE_LIMITS.maxFileBytes };
    const total = { image: LIVE_RESOURCE_LIMITS.imageTotal, font: FONT_CAPTURE_LIMITS.maxTotalBytes };
    const maxCount = { image: LIVE_RESOURCE_LIMITS.imageCount, font: FONT_CAPTURE_LIMITS.maxFiles };

    /** Reserva espacio en el total de su tipo; `false` si no cabe. */
    const admit = (kind: LiveResourceKind, bytes: Uint8Array): boolean => {
      if (counts[kind] >= maxCount[kind] || used[kind] + bytes.byteLength > total[kind]) return false;
      counts[kind] += 1;
      used[kind] += bytes.byteLength;
      return true;
    };
    const accept = (req: LiveResourceRequest, key: string, bytes: Uint8Array | "tooBig" | null) => {
      if (bytes === "tooBig") {
        if (req.kind === "image") tooLarge.add(key);
        return;
      }
      if (!bytes) return;
      if (req.kind === "image") {
        const image = asImage(bytes);
        if (image && admit("image", bytes)) resources.set(key, image);
      } else if (admit("font", bytes)) resources.set(key, { bytes, contentType: "font" });
    };

    // Una vez por URL; las `data:` no tocan Chrome.
    const queue: Array<{ req: LiveResourceRequest; key: string; url: string; entry: Entry }> = [];
    const seen = new Set<string>();
    for (const req of urls) {
      if (!req || typeof req.url !== "string" || (req.kind !== "image" && req.kind !== "font")) continue;
      if (/^data:/i.test(req.url)) {
        if (seen.has(req.url)) continue;
        seen.add(req.url);
        accept(req, req.url, decodeData(req.url, each[req.kind]));
        continue;
      }
      const key = stripHash(req.url);
      if (!HTTP.test(key) || seen.has(key)) continue;
      seen.add(key);
      const found = lookup(key);
      // URL desconocida o sin terminar de cargar: falta, sin pedir nada.
      if (!found || !found.entry.finished) continue;
      // Sin tamaño conocido no se pide: una respuesta mayor que el tope del canal CDP lo mataría.
      const size = sizeOf(found.entry);
      if (size <= 0) continue;
      if (size > each[req.kind]) {
        if (req.kind === "image") tooLarge.add(key);
        continue;
      }
      queue.push({ req, key, url: found.url, entry: found.entry });
    }

    try {
      await pool(queue, LIVE_RESOURCE_LIMITS.concurrency, async ({ req, key, url, entry }) => {
        if (budget.signal.aborted) return;
        accept(req, key, await read(url, entry, each[req.kind], budget.signal));
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
    signal?.throwIfAborted();
    return { resources, tooLarge };
  }

  return { collect, size: () => entries.size, dispose };
}

/**
 * Imágenes (por índice de `tree.images`) y fuentes (`@font-face` del ayudante → `resolveFonts`) de una captura en
 * vivo, con un solo presupuesto. `extras` es el de `V2Output` (dato hostil: se valida aquí campo a campo).
 */
export async function collectLiveResources(
  collector: ResourceCollector,
  extras: { images: unknown; faces: unknown },
  options: CollectOptions = {},
): Promise<{ images: Map<number, CapturedImage>; fonts: CapturedFont[]; notes: CaptureWarningCode[] }> {
  const list = Array.isArray(extras.images) ? extras.images.slice(0, LIVE_RESOURCE_LIMITS.imageCount) : [];
  const faces: FaceSource[] = [];
  for (const f of Array.isArray(extras.faces) ? extras.faces.slice(0, FONT_CAPTURE_LIMITS.maxPageRules) : []) {
    const face = rec(f);
    if (typeof face.css === "string" && typeof face.base === "string") faces.push({ css: face.css, base: stripHash(face.base) });
  }
  const fontUrls = new Set<string>();
  for (const s of faces) {
    if (!HTTP.test(s.base)) continue;
    for (const face of parseFontFaces(s.css, s.base)) {
      for (const url of face.urls) if (HTTP.test(url) && fontUrls.size < FONT_CAPTURE_LIMITS.maxFiles) fontUrls.add(stripHash(url));
    }
  }
  const requests: LiveResourceRequest[] = [];
  for (const entry of list) if (typeof entry === "string" && entry) requests.push({ url: entry, kind: "image" });
  for (const url of fontUrls) requests.push({ url, kind: "font" });

  const { resources, tooLarge } = await collector.collect(requests, options);
  const images = new Map<number, CapturedImage>();
  list.forEach((entry, index) => {
    if (typeof entry !== "string" || !entry) return;
    const hit = resources.get(/^data:/i.test(entry) ? entry : stripHash(entry));
    if (hit && hit.contentType.startsWith("image/")) images.set(index, hit);
  });
  const files = new Map<string, Uint8Array>();
  for (const url of fontUrls) {
    const hit = resources.get(url);
    if (hit && hit.contentType === "font") files.set(url, hit.bytes);
  }
  const fonts = resolveFonts(faces, files);
  return { images, fonts, notes: tooLarge.size > 0 ? ["imageTooLarge"] : [] };
}
