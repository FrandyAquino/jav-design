// Proveedores de assets (spec 034 · D3–D6, D11, D13): servidor local con la API de WebUI (`/sdapi/v1/*`), OpenAI
// images y Unsplash. Configuración de Ajustes › Proveedores de imágenes o del entorno (`settings.ts`); las claves viven solo en este cierre y
// nunca salen en respuestas, errores ni registros. Toda respuesta es hostil: topes antes de leer, campos validados
// uno a uno, base64 estricto, `sniffImage` y medidas acotadas. Los errores van al catálogo por código HTTP.
import { networkInterfaces } from "node:os";
import { z } from "zod";
import {
  ASSET_LIMITS,
  ASSET_SIZES,
  AssetError,
  type AssetErrorCode,
  type AssetProviderId,
  type AssetProvidersStatus,
  type AssetSize,
  type ProviderStatus,
  type StockPhoto,
  UNSPLASH_USERNAME_RE,
  unsplashProfileUrl,
} from "../../core/assets/assets.ts";
import { ASSET_SETTINGS_MESSAGES, OPENAI_KEY_RE, UNSPLASH_KEY_RE } from "../../core/assets/settings.ts";
import { oneLine } from "../../core/agents/variants.ts";
import { sniffImage } from "../../core/model/imageInfo.ts";
import {
  JAV_FIXED_PORTS,
  canonicalIp,
  classifyIp,
  hostClass,
  isLocalhostName,
  normalizeUrlInput,
  parseWebUrl,
} from "../../core/web/urlPolicy.ts";
import type { AssetHttp, AssetRequest, AssetResponse } from "./http.ts";

export const ASSET_SECRET_ENV = ["JAV_OPENAI_API_KEY", "UNSPLASH_ACCESS_KEY"] as const;

export interface AssetConfig {
  enabled: boolean;
  local: { origin: URL; steps?: number } | { problem: string } | null;
  openai: { key: string; model: string } | null;
  unsplash: { key: string } | null;
  /** JAV_ASSETS_TEST_ORIGIN: solo loopback; sustituye los orígenes https fijos (pruebas y ui-shots). */
  testOrigin: URL | null;
}

export const OPENAI_DEFAULT_MODEL = "gpt-image-1";
export const LOCAL_URL_PROBLEM = ASSET_SETTINGS_MESSAGES.localUrl;
export const LOCAL_JAV_PORT_PROBLEM = ASSET_SETTINGS_MESSAGES.localJavPort;
export const SETTINGS_PATH = "Ajustes › Proveedores de imágenes";
export const LOCAL_CONFIG_REASON = `Añade la URL de tu generador local en ${SETTINGS_PATH} (p. ej. http://127.0.0.1:1234)`;
export const OPENAI_CONFIG_REASON = `Añade tu clave de OpenAI en ${SETTINGS_PATH}`;
export const UNSPLASH_CONFIG_REASON = `Añade tu Access Key de Unsplash en ${SETTINGS_PATH}`;

const OPENAI_MODEL_RE = /^[\w.-]{1,64}$/;

function selfAddressSet(self?: () => Iterable<string>): Set<string> {
  const out = new Set<string>();
  const list = self ? self() : Object.values(networkInterfaces()).flatMap((l) => (l ?? []).map((i) => i.address));
  for (const ip of list) {
    const c = canonicalIp(ip);
    if (c) out.add(c);
  }
  return out;
}

type LoopbackOrigin = { origin: URL } | { problem: "javPort" | "invalid" };

/** Origen http de este equipo (loopback o IP propia), sin credenciales, ruta, query ni fragmento. */
function loopbackOrigin(raw: string, javPorts: ReadonlySet<number>, self: Set<string>): LoopbackOrigin {
  let target;
  try {
    target = parseWebUrl(normalizeUrlInput(raw), javPorts);
  } catch (e) {
    return { problem: (e as { problem?: string }).problem === "javPort" ? "javPort" : "invalid" };
  }
  if (target.scheme !== "http:") return { problem: "invalid" };
  const url = new URL(target.href);
  if (url.pathname !== "/" || url.search || url.hash || raw.includes("#") || /\?/.test(raw)) return { problem: "invalid" };
  const literal = hostClass(target.host);
  const own = canonicalIp(target.host);
  const isSelf = own !== null && self.has(own) && (classifyIp(target.host) === "private" || classifyIp(target.host) === "public");
  if (!(isLocalhostName(target.host) || literal === "loopback" || isSelf)) return { problem: "invalid" };
  // Una IP propia no pasa por `portProblem` como loopback en parseWebUrl: se vuelve a mirar el puerto aquí.
  if (isSelf && (javPorts.has(target.port) || JAV_FIXED_PORTS.includes(target.port))) return { problem: "javPort" };
  return { origin: new URL(target.origin) };
}

/** Origen normalizado de la URL del generador local, o el motivo (texto fijo) por el que no vale. */
export function localOriginOf(raw: string, javPorts: ReadonlySet<number>, selfAddresses?: () => Iterable<string>): { origin: URL } | { problem: string } {
  const parsed = loopbackOrigin(raw, javPorts, selfAddressSet(selfAddresses));
  if ("origin" in parsed) return parsed;
  return { problem: parsed.problem === "javPort" ? LOCAL_JAV_PORT_PROBLEM : LOCAL_URL_PROBLEM };
}

/**
 * Lee la configuración del entorno del servidor (una vez, antes de crear servicios). Las claves con formato malo
 * cuentan como no configuradas. `JAV_ASSETS_TEST_ORIGIN` que no sea de este equipo se ignora con un aviso que no
 * incluye el valor.
 */
export function readAssetConfig(
  env: Record<string, string | undefined>,
  javPorts: ReadonlySet<number>,
  selfAddresses?: () => Iterable<string>,
): AssetConfig {
  const self = selfAddressSet(selfAddresses);
  const enabled = env.JAV_ASSETS !== "0";

  let local: AssetConfig["local"] = null;
  const rawLocal = (env.JAV_IMAGE_LOCAL_URL ?? "").trim();
  if (rawLocal) {
    const parsed = loopbackOrigin(rawLocal, javPorts, self);
    if ("problem" in parsed) local = { problem: parsed.problem === "javPort" ? LOCAL_JAV_PORT_PROBLEM : LOCAL_URL_PROBLEM };
    else {
      const stepsRaw = (env.JAV_IMAGE_LOCAL_STEPS ?? "").trim();
      const steps = /^\d{1,2}$/.test(stepsRaw) ? Number(stepsRaw) : NaN;
      local = { origin: parsed.origin, ...(steps >= 1 && steps <= 60 ? { steps } : {}) };
    }
  }

  const openaiKey = env.JAV_OPENAI_API_KEY ?? "";
  const modelRaw = (env.JAV_OPENAI_IMAGE_MODEL ?? "").trim();
  const openai = OPENAI_KEY_RE.test(openaiKey)
    ? { key: openaiKey, model: OPENAI_MODEL_RE.test(modelRaw) ? modelRaw : OPENAI_DEFAULT_MODEL }
    : null;

  const unsplashKey = env.UNSPLASH_ACCESS_KEY ?? "";
  const unsplash = UNSPLASH_KEY_RE.test(unsplashKey) ? { key: unsplashKey } : null;

  let testOrigin: URL | null = null;
  const rawTest = (env.JAV_ASSETS_TEST_ORIGIN ?? "").trim();
  if (rawTest) {
    const parsed = loopbackOrigin(rawTest, javPorts, self);
    if ("origin" in parsed) testOrigin = parsed.origin;
    else console.warn("[assets] JAV_ASSETS_TEST_ORIGIN ignorada: debe ser una dirección http de este equipo");
  }

  return { enabled, local, openai, unsplash, testOrigin };
}

// ── Contrato de los adaptadores ─────────────────────────────────────────────────────────────────────

export interface GenerateInput {
  prompt: string;
  size: AssetSize;
  signal: AbortSignal;
  onProgress(p: number | null): void;
}
export interface GeneratedImage {
  bytes: Uint8Array;
  width: number;
  height: number;
}
export interface ImageProvider {
  id: AssetProviderId;
  generate(i: GenerateInput): Promise<GeneratedImage>;
}
export interface StockProvider {
  search(i: { query: string; orientation?: "landscape" | "portrait" | "squarish"; page: number; signal: AbortSignal }):
    Promise<{ results: (StockPhoto & { thumb: Uint8Array })[]; total: number; pages: number }>;
  /** GET /photos/:id (URLs de la API, no del cliente) + bytes de urls.regular + download_location. */
  fetchPhoto(photoId: string, signal: AbortSignal): Promise<{ photo: StockPhoto; bytes: Uint8Array; width: number; height: number }>;
}
export interface AssetProviders {
  /** Sondea el local (GET /sdapi/v1/progress, 1,5 s). Nunca devuelve claves. */
  status(): Promise<AssetProvidersStatus>;
  image(id: AssetProviderId): ImageProvider | null;
  stock: StockProvider | null;
}

/** Límites por hora compartidos entre configuraciones (cambiar una clave no los reinicia). */
export interface AssetRateWindows {
  cloud: { take(): boolean };
  unsplash: { take(): boolean };
}

export interface AssetProvidersDeps {
  modelStatus(): Promise<ProviderStatus>;
  windows?: AssetRateWindows;
  now?: () => number;
  /** Solo pruebas: intervalo del sondeo de progreso del local (por defecto 1000 ms). */
  progressMs?: number;
}

// ── Utilidades de respuestas hostiles ───────────────────────────────────────────────────────────────

const HOUR = 3_600_000;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const PHOTO_ID_RE = /^[\w-]{1,32}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const IMAGE_PATH_RE = /^\/[\w./-]{1,200}$/;
const MAX_BASE64 = Math.ceil(ASSET_LIMITS.imageBytes / 3) * 4;
const STATUS_PROBE_MS = 1500;

/** Ventana deslizante en memoria: `take()` apunta un uso si cabe. */
function hourlyWindow(limit: number, now: () => number) {
  const hits: number[] = [];
  const prune = () => {
    const from = now() - HOUR;
    while (hits.length && hits[0]! <= from) hits.shift();
  };
  return {
    take(): boolean {
      prune();
      if (hits.length >= limit) return false;
      hits.push(now());
      return true;
    },
  };
}

export function createAssetRateWindows(now: () => number = Date.now): AssetRateWindows {
  return { cloud: hourlyWindow(ASSET_LIMITS.cloudPerHour, now), unsplash: hourlyWindow(ASSET_LIMITS.unsplashPerHour, now) };
}

/** Código del catálogo para un estado HTTP que no es 2xx. El cuerpo nunca se lee. */
export function statusCode(status: number): AssetErrorCode {
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "rate";
  if (status === 400 || status === 422) return "rejected";
  return "provider";
}

function expectOk(res: AssetResponse): AssetResponse {
  if (res.status < 200 || res.status >= 300) throw new AssetError(statusCode(res.status));
  return res;
}

function parseJson(res: AssetResponse): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(res.body));
  } catch {
    throw new AssetError("provider");
  }
}

/** Base64 estricto con tope de longitud previo → imagen raster validada. */
function decodeImage(raw: unknown): GeneratedImage {
  if (typeof raw !== "string" || raw.length > MAX_BASE64) throw new AssetError(typeof raw === "string" ? "tooBig" : "provider");
  if (!BASE64_RE.test(raw)) throw new AssetError("provider");
  return checkImage(new Uint8Array(Buffer.from(raw, "base64")));
}

function checkImage(bytes: Uint8Array): GeneratedImage {
  if (bytes.length > ASSET_LIMITS.imageBytes) throw new AssetError("tooBig");
  const info = sniffImage(bytes);
  if (!info) throw new AssetError("badImage");
  if (info.width > ASSET_LIMITS.maxSide || info.height > ASSET_LIMITS.maxSide || info.width * info.height > ASSET_LIMITS.maxPixels)
    throw new AssetError("tooBig");
  return { bytes, width: info.width, height: info.height };
}

/** URL de imagen de Unsplash: https, host exacto, ruta y query acotadas. `null` si no encaja. */
export function unsplashImageUrl(raw: unknown): URL | null {
  if (typeof raw !== "string" || raw.length > 1300) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.hostname !== "images.unsplash.com" || u.port || u.username || u.password || u.hash) return null;
  if (!IMAGE_PATH_RE.test(u.pathname) || u.pathname.includes("..") || u.search.length > 1000) return null;
  return u;
}

/** `download_location` solo si es exactamente la de la API para ese id; si no, se construye desde el id. */
export function downloadLocationOf(raw: unknown, photoId: string): URL {
  const built = new URL(`https://api.unsplash.com/photos/${photoId}/download`);
  if (typeof raw !== "string" || raw.length > 1300) return built;
  try {
    const u = new URL(raw);
    if (
      u.protocol === "https:" && u.hostname === "api.unsplash.com" && !u.port && !u.username && !u.password && !u.hash &&
      u.pathname === `/photos/${photoId}/download` && u.search.length <= 1000
    )
      return u;
  } catch {
    /* se construye */
  }
  return built;
}

const lenient = z.unknown();
const PhotoSchema = z.object({
  id: z.string().regex(PHOTO_ID_RE),
  width: z.number().int().min(1).max(20_000),
  height: z.number().int().min(1).max(20_000),
  color: lenient.optional(),
  alt_description: lenient.optional(),
  user: z.object({ name: lenient.optional(), username: lenient.optional() }).optional(),
  urls: z.object({ small: lenient.optional(), regular: lenient.optional() }),
  links: z.object({ download_location: lenient.optional() }).optional(),
});

interface ParsedPhoto {
  photo: StockPhoto;
  small: URL | null;
  regular: URL | null;
  download: URL;
}

/** D11: solo campos validados uno a uno; enlaces y nombres los construye Jav. `null` = se descarta. */
export function parseUnsplashPhoto(raw: unknown): ParsedPhoto | null {
  const r = PhotoSchema.safeParse(raw);
  if (!r.success) return null;
  const p = r.data;
  const username = typeof p.user?.username === "string" && UNSPLASH_USERNAME_RE.test(p.user.username) ? p.user.username : null;
  const name = oneLine(typeof p.user?.name === "string" ? p.user.name : "", 60) || username || "Unsplash";
  return {
    photo: {
      photoId: p.id,
      description: oneLine(typeof p.alt_description === "string" ? p.alt_description : "", 120),
      photographer: name,
      username,
      profileUrl: unsplashProfileUrl(username),
      width: p.width,
      height: p.height,
      color: typeof p.color === "string" && COLOR_RE.test(p.color) ? p.color.toLowerCase() : null,
    },
    small: unsplashImageUrl(p.urls.small),
    regular: unsplashImageUrl(p.urls.regular),
    download: downloadLocationOf(p.links?.download_location, p.id),
  };
}

// ── Proveedores ─────────────────────────────────────────────────────────────────────────────────────

const disabledStatus = (label: string, reason: string): ProviderStatus => ({ available: false, label, reason });

export function createAssetProviders(config: AssetConfig, http: AssetHttp, deps: AssetProvidersDeps): AssetProviders {
  const now = deps.now ?? Date.now;
  const progressMs = deps.progressMs ?? 1000;
  const windows = deps.windows ?? createAssetRateWindows(now);
  const cloudWindow = windows.cloud;
  const unsplashWindow = windows.unsplash;
  const test = config.testOrigin;
  const cloudDestination: AssetRequest["destination"] = test ? "loopback" : "public";
  /** Destino de transporte: con `testOrigin`, la misma ruta y query contra el origen de pruebas. */
  const via = (u: URL): URL => (test ? new URL(`${u.pathname}${u.search}`, test) : u);

  // ── Local (WebUI /sdapi/v1) ──
  const localCfg = config.local && "origin" in config.local ? config.local : null;
  const localUrl = (path: string) => new URL(path, localCfg!.origin);

  function interrupt(): void {
    // De cortesía: un 404 o un fallo se ignoran.
    http
      .request({ url: localUrl("/sdapi/v1/interrupt"), method: "POST", headers: { "content-type": "application/json" }, body: "{}",
        destination: "loopback", maxBytes: 16_384, timeoutMs: 3000 })
      .catch(() => undefined);
  }

  const local: ImageProvider | null = localCfg
    ? {
        id: "local",
        async generate(i) {
          if (i.signal.aborted) throw new AssetError("canceled");
          const [width, height] = ASSET_SIZES[i.size].local;
          const body = JSON.stringify({
            prompt: i.prompt, width, height, ...(localCfg.steps ? { steps: localCfg.steps } : {}), seed: -1, batch_size: 1,
          });
          let done = false;
          let timer: ReturnType<typeof setTimeout> | null = null;
          let indeterminate = false;
          const poll = () => {
            timer = setTimeout(async () => {
              if (done) return;
              try {
                const res = await http.request({ url: localUrl("/sdapi/v1/progress"), method: "GET", headers: {},
                  destination: "loopback", maxBytes: ASSET_LIMITS.jsonBytes, timeoutMs: 2000, signal: i.signal });
                const json = res.status === 200 ? parseJson(res) : null;
                const p = json && typeof json === "object" ? (json as { progress?: unknown }).progress : undefined;
                if (!done) {
                  if (typeof p === "number" && Number.isFinite(p)) i.onProgress(Math.min(1, Math.max(0, p)));
                  else if (!indeterminate) (indeterminate = true), i.onProgress(null);
                }
              } catch {
                // R4: sin `/progress` → indeterminado, no es error.
                if (!done && !indeterminate) (indeterminate = true), i.onProgress(null);
              }
              if (!done) poll();
            }, progressMs);
          };
          const onAbort = () => interrupt();
          i.signal.addEventListener("abort", onAbort, { once: true });
          poll();
          try {
            const res = expectOk(await http.request({ url: localUrl("/sdapi/v1/txt2img"), method: "POST",
              headers: { "content-type": "application/json" }, body, destination: "loopback",
              maxBytes: ASSET_LIMITS.generationJsonBytes, timeoutMs: ASSET_LIMITS.localMs, signal: i.signal }));
            const json = parseJson(res);
            const images = json && typeof json === "object" ? (json as { images?: unknown }).images : undefined;
            if (!Array.isArray(images) || !images.length) throw new AssetError("provider");
            return decodeImage(images[0]);
          } catch (e) {
            if (i.signal.aborted) throw new AssetError("canceled");
            // El reloj total del local es el de `http`; un fallo de tiempo aquí también interrumpe el servidor.
            if (e instanceof AssetError && e.code === "timeout") interrupt();
            throw e;
          } finally {
            done = true;
            if (timer) clearTimeout(timer);
            i.signal.removeEventListener("abort", onAbort);
          }
        },
      }
    : null;

  // ── OpenAI images ──
  const openaiCfg = config.openai;
  const openai: ImageProvider | null = openaiCfg
    ? {
        id: "openai",
        async generate(i) {
          if (i.signal.aborted) throw new AssetError("canceled");
          if (!cloudWindow.take()) throw new AssetError("rate");
          const [width, height] = ASSET_SIZES[i.size].openai;
          i.onProgress(null);
          const res = expectOk(await http.request({
            url: via(new URL("https://api.openai.com/v1/images/generations")),
            method: "POST",
            headers: { authorization: `Bearer ${openaiCfg.key}`, "content-type": "application/json" },
            body: JSON.stringify({ model: openaiCfg.model, prompt: i.prompt, n: 1, size: `${width}x${height}`, output_format: "webp", quality: "medium" }),
            destination: cloudDestination,
            maxBytes: ASSET_LIMITS.generationJsonBytes,
            timeoutMs: ASSET_LIMITS.cloudMs,
            signal: i.signal,
          }));
          const json = parseJson(res);
          const data = json && typeof json === "object" ? (json as { data?: unknown }).data : undefined;
          const first = Array.isArray(data) ? (data[0] as { b64_json?: unknown } | undefined) : undefined;
          if (!first || typeof first !== "object") throw new AssetError("provider");
          return decodeImage(first.b64_json);
        },
      }
    : null;

  // ── Unsplash ──
  const unsplashCfg = config.unsplash;
  const apiHeaders = () => ({ authorization: `Client-ID ${unsplashCfg!.key}`, "accept-version": "v1" });

  async function unsplashApi(url: URL, signal: AbortSignal, counted = true): Promise<unknown> {
    if (counted && !unsplashWindow.take()) throw new AssetError("rate");
    const res = expectOk(await http.request({ url: via(url), method: "GET", headers: apiHeaders(), destination: cloudDestination,
      maxBytes: ASSET_LIMITS.jsonBytes, timeoutMs: ASSET_LIMITS.stockMs, signal }));
    return parseJson(res);
  }

  /** Bytes de una URL de `images.unsplash.com` ya validada (no cuenta en el límite de la API). */
  async function unsplashImage(url: URL, maxBytes: number, signal: AbortSignal): Promise<GeneratedImage> {
    const res = expectOk(await http.request({ url: via(url), method: "GET", headers: { accept: "image/*" },
      destination: cloudDestination, maxBytes, timeoutMs: ASSET_LIMITS.stockMs, signal }));
    return checkImage(res.body);
  }

  const stock: StockProvider | null = unsplashCfg
    ? {
        async search(i) {
          if (i.signal.aborted) throw new AssetError("canceled");
          const page = Number.isInteger(i.page) && i.page >= 1 && i.page <= 500 ? i.page : 1;
          const url = new URL("https://api.unsplash.com/search/photos");
          url.searchParams.set("query", i.query);
          url.searchParams.set("page", String(page));
          url.searchParams.set("per_page", String(ASSET_LIMITS.perPage));
          url.searchParams.set("content_filter", "high");
          if (i.orientation === "landscape" || i.orientation === "portrait" || i.orientation === "squarish")
            url.searchParams.set("orientation", i.orientation);
          const json = await unsplashApi(url, i.signal);
          if (!json || typeof json !== "object") throw new AssetError("provider");
          const { results, total, total_pages } = json as { results?: unknown; total?: unknown; total_pages?: unknown };
          if (!Array.isArray(results)) throw new AssetError("provider");
          const parsed = results.slice(0, ASSET_LIMITS.perPage).map(parseUnsplashPhoto).filter((p): p is ParsedPhoto => !!p && !!p.small);
          const withThumbs = await Promise.all(
            parsed.map(async (p) => {
              const thumbUrl = new URL(p.small!.href);
              thumbUrl.searchParams.set("w", "400");
              try {
                const img = await unsplashImage(thumbUrl, ASSET_LIMITS.thumbBytes, i.signal);
                return { ...p.photo, thumb: img.bytes };
              } catch {
                return null;
              }
            }),
          );
          if (i.signal.aborted) throw new AssetError("canceled");
          const int = (v: unknown, max: number) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? Math.min(v, max) : 0);
          return {
            results: withThumbs.filter((r): r is StockPhoto & { thumb: Uint8Array } => r !== null),
            total: int(total, 10_000_000),
            pages: int(total_pages, 10_000),
          };
        },
        async fetchPhoto(photoId, signal) {
          if (typeof photoId !== "string" || !PHOTO_ID_RE.test(photoId)) throw new AssetError("rejected");
          if (signal.aborted) throw new AssetError("canceled");
          const parsed = parseUnsplashPhoto(await unsplashApi(new URL(`https://api.unsplash.com/photos/${photoId}`), signal));
          // Una respuesta de otra foto (o sin URL válida) no se usa.
          if (!parsed || parsed.photo.photoId !== photoId || !parsed.regular) throw new AssetError("provider");
          const img = await unsplashImage(parsed.regular, ASSET_LIMITS.imageBytes, signal);
          // Guías de Unsplash: avisar de la descarga. Si falla (o no cabe en el límite), la inserción sigue.
          try {
            if (unsplashWindow.take()) await unsplashApi(parsed.download, signal, false);
          } catch {
            /* sin reintento */
          }
          if (signal.aborted) throw new AssetError("canceled");
          return { photo: parsed.photo, bytes: img.bytes, width: img.width, height: img.height };
        },
      }
    : null;

  async function localStatus(): Promise<ProviderStatus> {
    const label = "Local";
    if (!config.local) return disabledStatus(label, LOCAL_CONFIG_REASON);
    if ("problem" in config.local) return disabledStatus(label, config.local.problem);
    const origin = config.local.origin.origin;
    try {
      const res = await http.request({ url: localUrl("/sdapi/v1/progress"), method: "GET", headers: {}, destination: "loopback",
        maxBytes: ASSET_LIMITS.jsonBytes, timeoutMs: STATUS_PROBE_MS });
      if (res.status === 200) return { available: true, label, origin };
    } catch {
      /* no responde */
    }
    return { available: false, label, reason: `El servidor local no responde en ${origin}`, origin };
  }

  return {
    async status() {
      const model = await deps.modelStatus().catch(() => disabledStatus("Quitar fondo", "Instala el modelo con `npm run models:bg` y recarga"));
      if (!config.enabled) {
        const off = "La generación de assets está desactivada (JAV_ASSETS=0)";
        return {
          enabled: false,
          local: disabledStatus("Local", off),
          openai: disabledStatus("OpenAI", off),
          unsplash: disabledStatus("Unsplash", off),
          backgroundModel: { ...model, available: false, reason: off },
        };
      }
      return {
        enabled: true,
        local: await localStatus(),
        openai: openaiCfg ? { available: true, label: "OpenAI" } : disabledStatus("OpenAI", OPENAI_CONFIG_REASON),
        unsplash: unsplashCfg ? { available: true, label: "Unsplash" } : disabledStatus("Unsplash", UNSPLASH_CONFIG_REASON),
        backgroundModel: model,
      };
    },
    image(id) {
      if (!config.enabled) return null;
      return id === "local" ? local : id === "openai" ? openai : null;
    },
    stock: config.enabled ? stock : null,
  };
}

/**
 * Proveedores que siguen a la configuración actual (Ajustes › Proveedores de imágenes): al cambiar, se construyen
 * de nuevo con los mismos límites por hora. Quien ya tiene un adaptador (un trabajo en curso) lo conserva con la
 * clave con la que empezó; lo siguiente usa la nueva.
 */
export function createLiveAssetProviders(current: () => AssetConfig, http: AssetHttp, deps: AssetProvidersDeps): AssetProviders {
  const windows = deps.windows ?? createAssetRateWindows(deps.now);
  let config: AssetConfig | null = null;
  let built: AssetProviders | null = null;
  const get = (): AssetProviders => {
    const next = current();
    if (next !== config || !built) {
      config = next;
      built = createAssetProviders(next, http, { ...deps, windows });
    }
    return built;
  };
  return {
    status: () => get().status(),
    image: (id) => get().image(id),
    get stock() {
      return get().stock;
    },
  };
}
