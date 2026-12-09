// Recursos de la captura en vivo (spec 066 · D8; F2-T6): imágenes y fuentes **solo de lo que la página ya cargó**.
//
// Nunca una petición nueva: ni `Network.loadNetworkResource`, ni `fetch`, ni el `fetcher` del servidor (llevarían
// las cookies de la persona a un destino que nadie eligió). Para respuestas Image/Font, en orden: `Page.getResourceContent
// {frameId, url}` (árbol de recursos del marco) → `Network.getResponseBody {requestId}` (búfer abierto con
// `Network.enable` al crear la pestaña). Los dos por `sendRaw` (D6): un cuerpo de hasta 8 MiB llega en base64
// (≈ 11 MB de JSON). El binario se decodifica sin `JSON.parse`. Solo para SVG se admite además texto JSON con
// tamaño acotado, seguido del parser XML hostil. Blob y respuestas reutilizadas se leen por `requestId`.
//
// Tamaño antes de pedir: una respuesta CDP de más del tope del canal es un error **fatal** (mata la sesión). Por
// eso solo se pide un recurso con tamaño conocido (`dataReceived`, `loadingFinished`, `content-length`) y dentro
// de su tope; lo que pasa de `each` no se pide y sale como marcador con la nota `imageTooLarge`.
//
// Las URL, las claves de marco y los fallos de CDP quedan en la sesión. Solo salen bytes reconocidos o
// vectores limpiados, y avisos de un catálogo cerrado.
import { createHash } from "node:crypto";
import { MAX_ATTACHMENT_SIDE, MAX_CANVAS_BATCH_BYTES, MAX_CANVAS_IMAGE_BYTES } from "../../core/agents/chat.ts";
import { matchWeight } from "../../core/export/shareFonts.ts";
import { fontFaceKey, fontWeightBounds, sniffFont } from "../../core/model/fontInfo.ts";
import { sniffImage } from "../../core/model/imageInfo.ts";
import type { CaptureWarningCode } from "../../core/web/captureCopy.ts";
import { parseFontFaces, type WebFontFace } from "../../core/web/webFonts.ts";
import { isTransientWebImageRef, WEB_LIMITS, type WebFont, type WebTree } from "../../core/web/webTree.ts";
import type { CdpParams, RawCdpClient } from "./cdp.ts";
import { type FaceSource, FONT_CAPTURE_LIMITS, resolveFonts } from "./fonts.ts";
import { cleanStaticSvg } from "./resourceSvg.ts";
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
  frameId?: string;
}

export interface CollectOptions {
  /** Cancelación de quien llama: `collect` rechaza con su motivo. */
  signal?: AbortSignal;
  /** Tope de tiempo de toda la recogida (por defecto 800 ms); al agotarse devuelve lo que tenga. */
  budgetMs?: number;
  /** Marco del documento al que corresponden las referencias emitidas por el snapshot. */
  frameId?: string;
}

type ResourceFailure = "missing" | "pending" | "unknownSize" | "unscoped" | "blocked" | "denied" | "decode" | "evicted" | "budget" | "oversize";

export interface CollectResult {
  /** Por clave de recurso, solo lo que se pudo copiar dentro de los topes. */
  resources: Map<string, CapturedImage>;
  /** URLs de imágenes que no se copiaron por pasar del tope por archivo (marcador + `imageTooLarge`). */
  tooLarge: Set<string>;
  failures: Map<string, ResourceFailure>;
}

export interface ResourceCollector {
  /** Recursos ya cargados por la pestaña, en orden `getResourceContent` → `getResponseBody`. Sin red. */
  collect(urls: readonly LiveResourceRequest[], options?: CollectOptions): Promise<CollectResult>;
  /** URL final ya observada de una hoja, para resolver sus dependencias relativas. */
  stylesheetBase(url: string, frameId?: string): string;
  /** Respuestas terminadas tienen prioridad sobre intentos fallidos o pendientes al elegir archivos de fuente. */
  observed(url: string, frameId?: string): "loaded" | "unavailable" | undefined;
  /** Cuántas respuestas recuerda (para pruebas y diagnósticos, sin URLs). */
  size(): number;
  dispose(): void;
}

interface Entry {
  requestId: string;
  frameId: string;
  loaderId: string;
  url: string;
  type: string;
  mimeType: string;
  status: number;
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
const succeeded = (e: Entry): boolean => (e.status >= 200 && e.status < 300) || e.status === 304;

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const rec = (v: unknown): CdpParams => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as CdpParams) : {});
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

const stripHash = (u: string) => {
  const i = u.indexOf("#");
  return i === -1 ? u : u.slice(0, i);
};

const HTTP = /^https?:\/\//i;
const isBlob = (url: string) => /^blob:/i.test(url) && isTransientWebImageRef(url);
const isData = (url: string) => /^data:/i.test(url);
const IMAGE_RESPONSE = /^image\//;
const FONT_RESPONSE = /^(?:font\/|application\/(?:font-|x-font-))/;
const REUSABLE_RESPONSE_TYPES = new Set(["Fetch", "XHR", "Other"]);
const observedUrl = (url: string) => url.length <= 2048 && (HTTP.test(url) || isBlob(url));
const frameKey = (frameId: string, url: string) => frameId + "\n" + url;
const loadKey = (frameId: string, loaderId: string, url: string) => frameId + "\n" + loaderId + "\n" + url;

function resourceKey(req: LiveResourceRequest): string {
  return req.frameId ? frameKey(req.frameId, req.url) : req.url;
}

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

/** Contenido de una URL de datos. Se conserva el octeto original aunque no sea UTF-8. */
function decodeData(url: string, max: number): Uint8Array | "tooBig" | null {
  const m = /^data:(?:[a-z0-9.+/-]{1,80})?(?:;[a-z0-9=.+-]{1,40}){0,6},/i.exec(url);
  if (!m) return null;
  const body = url.slice(m[0].length);
  if (/;base64,$/i.test(m[0])) {
    if (body.length > 2 * max) return "tooBig";
    const b64 = body.replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) return null;
    if (Math.floor((b64.length * 3) / 4) > max + 2) return "tooBig";
    const out = Buffer.from(b64, "base64");
    return out.length > max ? "tooBig" : out.length ? out : null;
  }
  if (body.length > 3 * max) return "tooBig";
  const encoded = Buffer.from(body);
  const bytes = Buffer.allocUnsafe(Math.min(encoded.length, max));
  let size = 0;
  for (let i = 0; i < encoded.length; i++) {
    if (size === max) return "tooBig";
    if (encoded[i] === 0x25) {
      const escaped = encoded.toString("latin1", i + 1, i + 3);
      if (!/^[\da-f]{2}$/i.test(escaped)) return null;
      bytes[size++] = Number.parseInt(escaped, 16);
      i += 2;
    } else bytes[size++] = encoded[i]!;
  }
  return size ? bytes.subarray(0, size) : null;
}

/** Raster reconocido o SVG estático validado antes de salir del colector. */
function asImage(bytes: Uint8Array, svg: boolean): CapturedImage | "tooBig" | null {
  const info = sniffImage(bytes);
  if (info) {
    if (info.width > MAX_ATTACHMENT_SIDE || info.height > MAX_ATTACHMENT_SIDE) return "tooBig";
    return { bytes, contentType: `image/${info.type}` };
  }
  const clean = svg ? cleanStaticSvg(bytes) : null;
  return clean ? { bytes: clean, contentType: "image/svg+xml" } : null;
}

/** Chromium devuelve SVG XML como texto. Este camino pequeño y acotado no se usa para cuerpos raster o fuentes. */
function decodePayload(raw: Uint8Array, field: "content" | "body", max: number, svg: boolean) {
  const binary = decodeRawBase64(raw, field, max);
  if (binary !== null || !svg) return binary;
  if (raw.length > max * 6 + 64) return "tooBig";
  try {
    const parsed = rec(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)));
    if (parsed.base64Encoded !== false || typeof parsed[field] !== "string") return null;
    const bytes = Buffer.from(parsed[field]);
    return bytes.length > max ? "tooBig" : bytes.length ? bytes : null;
  } catch {
    return null;
  }
}

/**
 * Registro de respuestas de una pestaña (`sessionId`) y recogida de sus recursos. Activa el búfer de red de
 * la pestaña (`Network.enable` con los topes de D8); los oyentes se registran antes, así no se pierde nada.
 */
export async function createResourceCollector(client: RawCdpClient, sessionId: string): Promise<ResourceCollector> {
  const entries = new Map<string, Entry>();
  const byRequest = new Map<string, Entry>();
  const inFlight = new Map<string, string>();
  const pending = new Map<string, string>();
  const loaders = new Map<string, string | null>();
  const unavailable = new Map<string, { failure: ResourceFailure }>();
  /** URL de antes de la redirección → URL nueva (sin fragmento). */
  const redirects = new Map<string, { to: string }>();
  let disposed = false;

  const rememberUnavailable = (key: string, failure: ResourceFailure) => {
    unavailable.delete(key);
    unavailable.set(key, { failure });
    while (unavailable.size > LIVE_RESOURCE_LIMITS.maxEntries) unavailable.delete(unavailable.keys().next().value!);
  };
  const forgetResponse = (key: string, entry: Entry) => {
    if (byRequest.get(entry.requestId) === entry) byRequest.delete(entry.requestId);
    entries.delete(key);
  };
  const forgetAttempt = (id: string) => {
    const key = inFlight.get(id);
    inFlight.delete(id);
    if (key && pending.get(key) === id) pending.delete(key);
    return key;
  };
  const forgetFrame = (id: string) => {
    const prefix = id + "\n";
    loaders.delete(id);
    for (const [key, entry] of entries) if (key.startsWith(prefix)) forgetResponse(key, entry);
    for (const [request, key] of inFlight) if (key.startsWith(prefix)) forgetAttempt(request);
    for (const key of unavailable.keys()) if (key.startsWith(prefix)) unavailable.delete(key);
    for (const key of redirects.keys()) if (key.startsWith(prefix)) redirects.delete(key);
  };
  const forget = () => {
    while (entries.size > LIVE_RESOURCE_LIMITS.maxEntries) {
      const oldest = entries.keys().next().value!;
      const e = entries.get(oldest)!;
      forgetResponse(oldest, e);
      if (e.finished) rememberUnavailable(oldest, "evicted");
    }
    while (redirects.size > LIVE_RESOURCE_LIMITS.maxEntries) redirects.delete(redirects.keys().next().value!);
    while (inFlight.size > LIVE_RESOURCE_LIMITS.maxEntries) forgetAttempt(inFlight.keys().next().value!);
    while (loaders.size > LIVE_RESOURCE_LIMITS.maxEntries) forgetFrame(loaders.keys().next().value!);
  };

  const off = [
    client.on("Page.frameNavigated", (p, sid) => {
      if (sid !== sessionId || disposed) return;
      const frame = rec(p.frame);
      const id = str(frame.id), loader = str(frame.loaderId);
      if (id && loader) {
        loaders.delete(id);
        loaders.set(id, loader);
        forget();
      }
    }),
    client.on("Page.frameDetached", (p, sid) => {
      if (sid !== sessionId || disposed || typeof p.frameId !== "string") return;
      forgetFrame(p.frameId);
      loaders.set(p.frameId, null);
      forget();
    }),
    client.on("Network.requestWillBeSent", (p, sid) => {
      if (sid !== sessionId || disposed) return;
      const redirect = rec(p.redirectResponse);
      const frameId = str(p.frameId);
      const loaderId = str(p.loaderId);
      const from = stripHash(str(redirect.url));
      const to = stripHash(str(rec(p.request).url));
      const id = str(p.requestId);
      forgetAttempt(id);
      if (id && frameId && observedUrl(to)) {
        const key = loadKey(frameId, loaderId, to);
        inFlight.set(id, key);
        pending.set(key, id);
        redirects.delete(key);
      }
      if (frameId && from.length <= 2048 && to.length <= 2048 && HTTP.test(from) && HTTP.test(to)) {
        const key = loadKey(frameId, loaderId, from);
        redirects.delete(key);
        redirects.set(key, { to });
      }
      forget();
    }),
    client.on("Network.responseReceived", (p, sid) => {
      if (sid !== sessionId || disposed) return;
      const requestId = str(p.requestId);
      const response = rec(p.response);
      const url = stripHash(str(response.url));
      const frameId = str(p.frameId);
      if (!requestId || !frameId || !observedUrl(url)) return;
      let length = 0;
      for (const [k, v] of Object.entries(rec(response.headers))) {
        if (k.toLowerCase() === "content-length") length = Math.max(length, num(Number(str(v))));
      }
      const loaderId = str(p.loaderId);
      const key = loadKey(frameId, loaderId, url);
      const previous = entries.get(key);
      if (previous) forgetResponse(key, previous);
      const entry: Entry = {
        requestId,
        frameId,
        loaderId,
        url,
        type: str(p.type),
        mimeType: str(response.mimeType).slice(0, 100).toLowerCase(),
        status: num(response.status),
        declared: Math.max(length, num(response.encodedDataLength)),
        received: 0,
        finished: false,
      };
      entries.set(key, entry);
      byRequest.set(requestId, entry);
      unavailable.delete(key);
      forget();
    }),
    client.on("Network.dataReceived", (p, sid) => {
      if (sid !== sessionId || disposed) return;
      const e = byRequest.get(str(p.requestId));
      if (e) e.received += num(p.dataLength);
    }),
    client.on("Network.loadingFinished", (p, sid) => {
      if (sid !== sessionId || disposed) return;
      const id = str(p.requestId);
      forgetAttempt(id);
      const e = byRequest.get(id);
      if (!e) return;
      e.finished = true;
      e.declared = Math.max(e.declared, num(p.encodedDataLength));
    }),
    client.on("Network.loadingFailed", (p, sid) => {
      if (sid !== sessionId || disposed) return;
      const id = str(p.requestId);
      const entry = byRequest.get(id);
      const attempted = forgetAttempt(id);
      const key = entry ? loadKey(entry.frameId, entry.loaderId, entry.url) : attempted;
      if (!key) return;
      if (entry) forgetResponse(key, entry);
      const blocked = !!str(p.blockedReason) || !!p.corsErrorStatus || /^net::ERR_(?:BLOCKED_|ACCESS_DENIED)/.test(str(p.errorText));
      rememberUnavailable(key, blocked ? "blocked" : "missing");
    }),
  ];

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const fn of off) fn();
    entries.clear();
    byRequest.clear();
    inFlight.clear();
    pending.clear();
    loaders.clear();
    unavailable.clear();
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

  const currentLoader = (frameId: string, loaderId: string) => !loaders.has(frameId) || loaderId === loaders.get(frameId);
  /** El camino sin marco queda para llamadas internas antiguas. Si es ambiguo no elige una respuesta. */
  function entriesFor<T>(registry: ReadonlyMap<string, T>, url: string, frameId?: string): T | undefined {
    const loader = frameId ? loaders.get(frameId) : undefined;
    if (loader === null) return undefined;
    if (frameId && loader !== undefined) return registry.get(loadKey(frameId, loader, url));
    let found: T | undefined;
    for (const [key, value] of registry) {
      const first = key.indexOf("\n"), second = key.indexOf("\n", first + 1);
      const owner = key.slice(0, first);
      if ((frameId && owner !== frameId) || key.slice(second + 1) !== url || !currentLoader(owner, key.slice(first + 1, second))) continue;
      if (found !== undefined) return undefined;
      found = value;
    }
    return found;
  }
  type Observed = { entry: Entry } | { failure: ResourceFailure } | undefined;
  function lookup(url: string, frameId?: string): Observed {
    for (let hop = 0; hop <= LIVE_RESOURCE_LIMITS.maxRedirects; hop++) {
      const next = entriesFor(redirects, url, frameId);
      if (next) {
        url = next.to;
        continue;
      }
      if (entriesFor(pending, url, frameId)) return { failure: "pending" };
      const entry = entriesFor(entries, url, frameId);
      if (entry) return { entry };
      return entriesFor(unavailable, url, frameId);
    }
    return undefined;
  }
  const currentEntry = (entry: Entry) => {
    const key = loadKey(entry.frameId, entry.loaderId, entry.url);
    return !disposed && currentLoader(entry.frameId, entry.loaderId) && entries.get(key) === entry && !pending.has(key);
  };

  /** Bytes de un recurso ya cargado: `getResourceContent` y, si falta, `getResponseBody`. */
  const read = async (entry: Entry, max: number, svg: boolean, byId: boolean, signal: AbortSignal): Promise<Uint8Array | "tooBig" | "decode" | null> => {
    if (signal.aborted || !currentEntry(entry)) return null;
    let malformed = false;
    if (!byId) {
      try {
        const raw = await client.sendRaw("Page.getResourceContent", { frameId: entry.frameId, url: entry.url }, sessionId, { signal });
        const out = decodePayload(raw, "content", max, svg);
        if (out !== null) return out;
        malformed = true;
      } catch {
        if (signal.aborted) return null;
      }
    }
    if (signal.aborted || !currentEntry(entry)) return null;
    try {
      const raw = await client.sendRaw("Network.getResponseBody", { requestId: entry.requestId }, sessionId, { signal });
      return decodePayload(raw, "body", max, svg) ?? "decode";
    } catch {
      return malformed ? "decode" : null;
    }
  };

  async function collect(urls: readonly LiveResourceRequest[], options: CollectOptions = {}): Promise<CollectResult> {
    const { signal } = options;
    signal?.throwIfAborted();
    const resources = new Map<string, CapturedImage>();
    const tooLarge = new Set<string>();
    const failures = new Map<string, ResourceFailure>();
    if (disposed) return { resources, tooLarge, failures };

    // Presupuesto: un solo controlador para el tiempo y la cancelación de quien llama.
    const budget = new AbortController();
    const onAbort = () => budget.abort(signal?.reason);
    signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => budget.abort(new Error("presupuesto agotado")), Math.max(0, options.budgetMs ?? LIVE_RESOURCE_LIMITS.budgetMs));
    timer.unref?.();

    const used = { image: 0, font: 0 };
    const known = { image: new Map<string, CapturedImage>(), font: new Map<string, CapturedImage>() };
    const each = { image: LIVE_RESOURCE_LIMITS.imageEach, font: FONT_CAPTURE_LIMITS.maxFileBytes };
    const total = { image: LIVE_RESOURCE_LIMITS.imageTotal, font: FONT_CAPTURE_LIMITS.maxTotalBytes };
    const maxCount = { image: LIVE_RESOURCE_LIMITS.imageCount, font: FONT_CAPTURE_LIMITS.maxFiles };

    const failed = (kind: LiveResourceKind, key: string, reason: ResourceFailure) => {
      failures.set(key, reason);
      if (kind === "image" && reason === "oversize") tooLarge.add(key);
    };
    const accept = (kind: LiveResourceKind, key: string, bytes: Uint8Array | "tooBig" | "decode" | null, svg: boolean, absent: ResourceFailure) => {
      if (bytes === "tooBig") {
        failed(kind, key, "oversize");
        return;
      }
      if (bytes === "decode") return failed(kind, key, "decode");
      if (!bytes) return failed(kind, key, absent);
      const font = kind === "font" ? sniffFont(bytes) : null;
      const asset = kind === "image" ? asImage(bytes, svg) : font && typeof font === "object" ? { bytes, contentType: "font" } : null;
      if (asset === "tooBig") return failed(kind, key, "oversize");
      if (!asset) return failed(kind, key, "decode");
      const digest = createHash("sha256").update(asset.bytes).digest("hex");
      const existing = known[kind].get(digest);
      if (existing) return void resources.set(key, existing);
      if (known[kind].size >= maxCount[kind] || used[kind] + asset.bytes.byteLength > total[kind]) return failed(kind, key, "budget");
      known[kind].set(digest, asset);
      used[kind] += asset.bytes.byteLength;
      resources.set(key, asset);
    };

    // Se conserva el fragmento en la clave: un SVG externo con vista por fragmento tiene otro resultado.
    const queue: Array<{ req: LiveResourceRequest; key: string; entry: Entry; svg: boolean; max: number; byId: boolean }> = [];
    const seen = new Set<string>();
    for (const req of urls) {
      if (!req || typeof req.url !== "string" || (req.kind !== "image" && req.kind !== "font")) continue;
      const key = resourceKey(req);
      if (seen.has(key)) continue;
      seen.add(key);
      const { kind } = req;
      if (isData(req.url)) {
        const svg = kind === "image" && /^data:image\/svg\+xml[;,]/i.test(req.url);
        const max = svg ? WEB_LIMITS.maxSvgChars : each[kind];
        const url = stripHash(req.url);
        accept(kind, key, svg && url !== req.url ? null : decodeData(url, max), svg, "decode");
        continue;
      }
      const url = stripHash(req.url);
      const frame = req.frameId ?? options.frameId;
      if (!observedUrl(url) || (isBlob(url) && !frame)) {
        failed(kind, key, observedUrl(url) ? "unscoped" : "decode");
        continue;
      }
      const found = lookup(url, frame);
      if (!found || "failure" in found) {
        failed(kind, key, found?.failure ?? "missing");
        continue;
      }
      const { entry } = found;
      if (!succeeded(entry)) {
        failed(kind, key, entry.status === 401 || entry.status === 403 ? "denied" : "missing");
        continue;
      }
      if (!entry.finished || !sizeOf(entry)) {
        failed(kind, key, entry.finished ? "unknownSize" : "pending");
        continue;
      }
      const reused = entry.type !== (kind === "font" ? "Font" : "Image");
      if (reused) {
        // Chromium puede reutilizar una precarga. La referencia del snapshot y el evento CDP deben
        // pertenecer a esa carga exacta. El MIME y la validación por bytes acotan qué se puede copiar.
        if (!frame || !entry.loaderId || loaders.get(frame) !== entry.loaderId) {
          failed(kind, key, "unscoped");
          continue;
        }
        const mime = kind === "image" ? IMAGE_RESPONSE : FONT_RESPONSE;
        if (!REUSABLE_RESPONSE_TYPES.has(entry.type) || !mime.test(entry.mimeType)) {
          failed(kind, key, "decode");
          continue;
        }
      }
      const svg = kind === "image" && entry.mimeType === "image/svg+xml";
      const max = svg ? WEB_LIMITS.maxSvgChars : each[kind];
      if (sizeOf(entry) > max || (svg && url !== req.url)) {
        failed(kind, key, sizeOf(entry) > max ? "oversize" : "decode");
        continue;
      }
      queue.push({ req, key, entry, svg, max, byId: reused || isBlob(entry.url) });
    }

    try {
      const concurrency = LIVE_RESOURCE_LIMITS.concurrency;
      for (let offset = 0; offset < queue.length; offset += concurrency) {
        const group = queue.slice(offset, offset + concurrency);
        const bodies = await Promise.all(group.map(({ entry, max, svg, byId }) => read(entry, max, svg, byId, budget.signal)));
        group.forEach(({ req, key, entry, svg }, i) => {
          if (!currentEntry(entry)) {
            const recorded = unavailable.get(loadKey(entry.frameId, entry.loaderId, entry.url));
            return failed(req.kind, key, !disposed && currentLoader(entry.frameId, entry.loaderId) && recorded?.failure === "evicted" ? "evicted" : "unscoped");
          }
          accept(req.kind, key, bodies[i]!, svg, budget.signal.aborted ? "budget" : "evicted");
        });
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
    signal?.throwIfAborted();
    return { resources, tooLarge, failures };
  }

  return {
    collect,
    stylesheetBase(url, frameId) {
      const found = lookup(stripHash(url), frameId);
      return found && "entry" in found && found.entry.type === "Stylesheet" && found.entry.finished ? found.entry.url : url;
    },
    observed(url, frameId) {
      const found = lookup(stripHash(url), frameId);
      if (!found) return undefined;
      return "entry" in found && found.entry.finished && succeeded(found.entry) ? "loaded" : "unavailable";
    },
    size: () => entries.size,
    dispose,
  };
}

/**
 * Imágenes (por índice de `tree.images`) y fuentes (`@font-face` del ayudante → `resolveFonts`) de una captura en
 * vivo, con un solo presupuesto. `extras` es el de `V2Output` (dato hostil: se valida aquí campo a campo).
 */
export async function collectLiveResources(
  collector: ResourceCollector,
  extras: { images: unknown; faces: unknown },
  options: CollectOptions & { tree?: WebTree } = {},
): Promise<{ images: Map<number, CapturedImage>; fonts: CapturedFont[]; notes: CaptureWarningCode[]; warnings: string[] }> {
  const list: unknown[] = Array.isArray(extras.images) ? extras.images.slice(0, LIVE_RESOURCE_LIMITS.imageCount) : [];
  const fontUses = options.tree ? fontUsesOf(options.tree) : undefined;
  const fontFamilies = fontUses ? new Set(fontUses.flatMap((use) => use.families.map((family) => family.toLowerCase()))) : undefined;
  const faces: FaceSource[] = [];
  let cssChars = 0;
  for (const f of Array.isArray(extras.faces) ? extras.faces.slice(0, FONT_CAPTURE_LIMITS.maxPageRules) : []) {
    const face = rec(f);
    if (typeof face.css !== "string" || typeof face.base !== "string" || face.base.length > 2048) continue;
    cssChars += face.css.length;
    if (cssChars > FONT_CAPTURE_LIMITS.maxCssChars) break;
    faces.push({ css: face.css, base: collector.stylesheetBase(face.base, options.frameId) });
  }
  const fontUrls = new Set<string>();
  const unavailableFonts = new Set<string>();
  const declaredFaces = new Map<string, WebFontFace[]>();
  for (const s of faces) {
    if (!HTTP.test(s.base)) continue;
    for (const face of parseFontFaces(s.css, s.base)) {
      const family = face.family.toLowerCase();
      if (fontFamilies && !fontFamilies.has(family)) continue;
      const declared = declaredFaces.get(family) ?? [];
      declared.push(face);
      declaredFaces.set(family, declared);
      for (const url of face.urls) {
        if (fontUrls.size >= FONT_CAPTURE_LIMITS.maxFiles) break;
        if (isData(url)) fontUrls.add(url);
        else if (observedUrl(url)) {
          const state = collector.observed(url, options.frameId);
          if (state === "loaded") fontUrls.add(url);
          else if (state === "unavailable" && unavailableFonts.size < FONT_CAPTURE_LIMITS.maxFiles) unavailableFonts.add(url);
        }
      }
    }
  }
  for (const url of unavailableFonts) {
    if (fontUrls.size >= FONT_CAPTURE_LIMITS.maxFiles) break;
    fontUrls.add(url);
  }
  const requests: LiveResourceRequest[] = [];
  // La referencia del worker es de la sesión. Las cadenas mantienen el formato histórico.
  const imageRequests = list.map((entry): LiveResourceRequest | null => {
    if (typeof entry === "string" && entry) return { url: entry, kind: "image" };
    const scoped = rec(entry);
    return typeof scoped.url === "string" && typeof scoped.frameId === "string" && /^[\w:-]{1,128}$/.test(scoped.frameId)
      ? { url: scoped.url, frameId: scoped.frameId, kind: "image" }
      : null;
  });
  for (const req of imageRequests) if (req) requests.push(req);
  for (const url of fontUrls) requests.push({ url, kind: "font", ...(options.frameId ? { frameId: options.frameId } : {}) });

  const { resources, tooLarge, failures } = await collector.collect(requests, options);
  const images = new Map<number, CapturedImage>();
  const imageCounts = new Map<ResourceFailure, number>();
  const fontCounts = new Map<ResourceFailure, number>();
  const countFailure = (counts: Map<ResourceFailure, number>, key: string) => {
    const reason = failures.get(key);
    if (reason) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  };
  imageRequests.forEach((entry, index) => {
    if (!entry) return;
    const key = resourceKey(entry);
    const hit = resources.get(key);
    if (hit && hit.contentType.startsWith("image/")) images.set(index, hit);
    countFailure(imageCounts, key);
  });
  const files = new Map<string, Uint8Array>();
  for (const url of fontUrls) {
    const key = resourceKey({ url, kind: "font", ...(options.frameId ? { frameId: options.frameId } : {}) });
    const hit = resources.get(key);
    if (hit && hit.contentType === "font") files.set(url, hit.bytes);
    countFailure(fontCounts, key);
  }
  const fonts = resolveFonts(faces, files, { observedOnly: true, families: fontFamilies });
  const warnings = [...resourceWarnings(imageCounts, "imagen"), ...resourceWarnings(fontCounts, "fuente")];
  const missingFonts = fontUses ? missingFontFaces(fontUses, declaredFaces, fonts) : 0;
  if (missingFonts) warnings.push(missingFonts === 1 ? "Faltó una cara de fuente usada. El texto conserva su peso con una fuente de reserva." :
    `Faltaron ${missingFonts} caras de fuente usadas. El texto conserva su peso con fuentes de reserva.`);
  return { images, fonts, warnings, notes: tooLarge.size > 0 ? ["imageTooLarge"] : [] };
}

function fontUsesOf(tree: WebTree): WebFont[] {
  const out = new Map<string, WebFont>();
  const add = (font: WebFont) => out.set(JSON.stringify([font.families, font.weight, font.italic]), font);
  const nodes = [tree.root];
  while (nodes.length) {
    const node = nodes.pop()!;
    if (node.k === "box") {
      for (const child of node.children) nodes.push(child);
    } else if ((node.k === "text" || node.k === "field") && node.text) {
      add(node.font);
      if (node.k === "text") for (const run of node.runs ?? []) add(run.font);
    }
  }
  return [...out.values()];
}

function missingFontFaces(uses: WebFont[], declared: ReadonlyMap<string, WebFontFace[]>, captured: CapturedFont[]): number {
  const missing = new Set<string>();
  const have = new Set(captured.map(fontFaceKey));
  for (const use of uses) {
    const family = use.families[0]?.toLowerCase();
    const faces = family ? declared.get(family) : undefined;
    if (!family || !faces?.length) continue;
    const preferred = use.italic ? "italic" : "normal";
    const style = faces.some((face) => face.style === preferred) ? preferred : use.italic ? "normal" : "italic";
    const candidates = faces.filter((face) => face.style === style);
    const bounds = candidates.map(fontWeightBounds);
    const weight = matchWeight(bounds, use.weight);
    if (!weight) continue;
    const key = fontFaceKey(candidates[bounds.indexOf(weight)]!);
    if (!have.has(key)) missing.add(key);
  }
  return missing.size;
}

function resourceWarnings(counts: ReadonlyMap<ResourceFailure, number>, kind: "imagen" | "fuente"): string[] {
  const labels = {
    missing: (n: number, name: string) => `No se ${n === 1 ? "pudo" : "pudieron"} cargar ${name}.`,
    pending: (n: number, name: string) => `${name} ${n === 1 ? "seguía pendiente" : "seguían pendientes"} al capturar.`,
    unknownSize: (n: number, name: string) => `No se pudo comprobar el tamaño de ${name}.`,
    unscoped: (n: number, name: string) => `No se pudo verificar que ${name} ${n === 1 ? "perteneciera" : "pertenecieran"} a la página capturada.`,
    blocked: (n: number, name: string) => `El navegador bloqueó ${name}.`,
    denied: (_n: number, name: string) => `El servidor denegó el acceso a ${name}.`,
    decode: (n: number, name: string) => n === 1 ? `${name} tiene un formato o una referencia sin soporte.` : `${name} tienen formatos o referencias sin soporte.`,
    evicted: (n: number, name: string) => `El navegador ya no conserva ${name}.`,
    oversize: (n: number, name: string) => `${name} ${n === 1 ? "supera" : "superan"} ${kind === "imagen" ? "el tamaño o las dimensiones máximas" : "el tamaño máximo"}.`,
    budget: (n: number, name: string) => `${name} ${n === 1 ? "quedó" : "quedaron"} fuera del límite total o de tiempo de la captura.`,
  } satisfies Record<ResourceFailure, (n: number, name: string) => string>;
  return (Object.keys(labels) as ResourceFailure[]).flatMap(reason => {
    const count = counts.get(reason) ?? 0;
    return count ? [labels[reason](count, `${count} recurso${count === 1 ? "" : "s"} de ${kind}`)] : [];
  });
}
