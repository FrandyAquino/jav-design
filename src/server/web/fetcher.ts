// Cargador de las peticiones que permite la política (spec 025 · D6). Chrome nunca sale a la red: el servidor
// carga cada petición aquí y se la entrega con `Fetch.fulfillRequest`. Así los topes de bytes y tiempo son de
// verdad, la conexión va a la IP fijada (no a lo que diga el DNS en ese momento) y las cabeceras se construyen.
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import type { LookupFunction } from "node:net";
import type { Readable, Transform } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { canonicalIp } from "../../core/web/urlPolicy.ts";
import type { AllowedRequest, BlockReason, NetRequest, NetSession, PageState, PinnedAddress } from "./netPolicy.ts";

const MB = 1024 * 1024;

export const FETCH_LIMITS = {
  maxBody: 8 * MB,
  maxDocument: 5 * MB,
  maxTotal: 40 * MB,
  headersMs: 5000,
  totalMs: 10_000,
} as const;

export interface FetchLimits {
  maxBody: number;
  maxDocument: number;
  headersMs: number;
  totalMs: number;
}

/** Bytes descomprimidos de toda la importación (se comparte entre peticiones). */
export interface FetchBudget {
  used: number;
  readonly limit: number;
}

export function createFetchBudget(limit: number = FETCH_LIMITS.maxTotal): FetchBudget {
  return { used: 0, limit };
}

export interface FetchHeader {
  name: string;
  value: string;
}

export interface FetchedResponse {
  status: number;
  statusText: string;
  /** Solo la lista blanca de D6, con `location` absoluta. Forma de `Fetch.fulfillRequest`. */
  headers: FetchHeader[];
  body: Uint8Array;
  /** `content-type` sin parámetros, en minúsculas ("" si no vino). */
  contentType: string;
  kind: AllowedRequest["kind"];
}

export type FetchBlockReason =
  | BlockReason
  | "refused" | "tls" | "timeout" | "tooBig" | "budget" | "encoding" | "network" | "aborted" | "pin";

export type FetchResult = FetchedResponse | { blocked: FetchBlockReason };

/** Temporizadores inyectables: las pruebas de tiempo usan un reloj falso. */
export interface FetchTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface FetcherOptions {
  policy: NetSession;
  budget: FetchBudget;
  userAgent: string;
  signal?: AbortSignal;
  limits?: Partial<FetchLimits>;
  timers?: FetchTimers;
}

export interface Fetcher {
  load(req: NetRequest, page: PageState): Promise<FetchResult>;
}

/** Cabeceras que pueden llegar a Chrome. Nada de cookies, HSTS, alt-svc, link (precargas) ni refresh. */
const RESPONSE_HEADERS = new Set([
  "content-type",
  "content-language",
  "location",
  "access-control-allow-origin",
  "timing-allow-origin",
  "content-security-policy",
]);

const ACCEPT: Record<string, string> = {
  Document: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  Stylesheet: "text/css,*/*;q=0.1",
  Image: "image/avif,image/webp,image/apng,image/png,image/svg+xml,image/*,*/*;q=0.8",
  Font: "*/*",
  Media: "*/*",
  Script: "*/*",
};

const realTimers: FetchTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

/** `lookup` que solo devuelve las IPs fijadas (y vuelve a comprobar su clase): el nombre ya no se resuelve. */
export function pinnedLookup(addresses: readonly PinnedAddress[], check: (ip: string) => boolean): LookupFunction {
  return (_hostname, options, callback) => {
    const family = typeof options === "object" && options ? options.family : undefined;
    const wanted = family === 4 || family === 6 ? family : 0;
    const list = addresses.filter((a) => (wanted === 0 || a.family === wanted) && check(a.address));
    const cb = callback as (err: NodeJS.ErrnoException | null, address: string | { address: string; family: number }[], family?: number) => void;
    if (!list.length) {
      const err: NodeJS.ErrnoException = new Error("Sin dirección permitida");
      err.code = "ENOTFOUND";
      cb(err, "", 0);
      return;
    }
    if (typeof options === "object" && options && options.all) cb(null, list.map((a) => ({ address: a.address, family: a.family })));
    else cb(null, list[0]!.address, list[0]!.family);
  };
}

function failureOf(err: NodeJS.ErrnoException): FetchBlockReason {
  const code = String(err.code ?? "");
  if (code === "ECONNREFUSED") return "refused";
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY|HOSTNAME|ALTNAME/i.test(code)) return "tls";
  if (code === "ENOTFOUND") return "dns";
  return "network";
}

function decoderFor(encoding: string): Transform | null | "bad" {
  const e = encoding.trim().toLowerCase();
  if (e === "" || e === "identity") return null;
  if (e === "gzip" || e === "x-gzip") return createGunzip();
  if (e === "deflate") return createInflate();
  if (e === "br") return createBrotliDecompress();
  return "bad";
}

function filterHeaders(res: IncomingMessage, base: URL): FetchHeader[] {
  const out: FetchHeader[] = [];
  const raw = res.rawHeaders;
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const name = raw[i]!.toLowerCase();
    if (!RESPONSE_HEADERS.has(name)) continue;
    let value = raw[i + 1]!;
    if (name === "location") {
      // Absoluta y solo http(s): Chrome vuelve a pedirla y la política la decide otra vez.
      try {
        const next = new URL(value, base);
        if (next.protocol !== "http:" && next.protocol !== "https:") continue;
        value = next.href;
      } catch {
        continue;
      }
    }
    out.push({ name, value });
  }
  return out;
}

export function createFetcher(options: FetcherOptions): Fetcher {
  const limits: FetchLimits = { ...FETCH_LIMITS, ...options.limits };
  const timers = options.timers ?? realTimers;
  const { budget, policy, signal } = options;
  const userAgent = options.userAgent.replace(/[\r\n]+/g, " ").slice(0, 512);

  function fetchAllowed(r: AllowedRequest): Promise<FetchResult> {
    return new Promise<FetchResult>((resolve) => {
      if (signal?.aborted) return resolve({ blocked: "aborted" });
      const pinned = new Set(r.addresses.map((a) => canonicalIp(a.address)));
      const allowedIp = (ip: string) => pinned.has(canonicalIp(ip));
      const handles: unknown[] = [];
      let settled = false;
      let stream: Readable | null = null;
      // Bytes de esta respuesta ya apuntados en `budget.used` mientras llegan: varias descargas en paralelo
      // nunca tienen más de `budget.limit` en memoria a la vez. Si la respuesta se bloquea o se aborta, se
      // devuelven (solo cuentan en el total las respuestas buenas).
      let reserved = 0;

      const finish = (result: FetchResult) => {
        if (settled) return;
        settled = true;
        for (const h of handles) timers.clearTimeout(h);
        signal?.removeEventListener("abort", onAbort);
        if ("blocked" in result) {
          budget.used -= reserved;
          reserved = 0;
          req.destroy();
          stream?.destroy();
        }
        resolve(result);
      };
      const onAbort = () => finish({ blocked: "aborted" });

      const headers: Record<string, string> = {
        "User-Agent": userAgent,
        Accept: ACCEPT[r.resourceType] ?? "*/*",
        "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
        "Accept-Encoding": "gzip, deflate, br",
      };
      const send = r.url.protocol === "https:" ? httpsRequest : httpRequest;
      // `agent: false`: conexión propia sin reutilizar sockets de otro destino ni proxy del entorno.
      const req = send({
        hostname: r.host,
        port: r.port,
        path: `${r.url.pathname}${r.url.search}`,
        method: r.method,
        headers,
        agent: false,
        lookup: pinnedLookup(r.addresses, allowedIp),
      });

      req.on("socket", (socket) => {
        // Defensa en profundidad: quien limita el destino es `pinnedLookup` (solo entrega IPs fijadas). Esto solo
        // corta la respuesta si el otro extremo resultara no ser una de ellas; no impide la conexión ni el envío.
        socket.once("connect", () => {
          if (!socket.remoteAddress || !allowedIp(socket.remoteAddress)) finish({ blocked: "pin" });
        });
      });
      req.on("error", (err: NodeJS.ErrnoException) => finish({ blocked: failureOf(err) }));

      handles.push(timers.setTimeout(() => finish({ blocked: "timeout" }), limits.headersMs));
      handles.push(timers.setTimeout(() => finish({ blocked: "timeout" }), limits.totalMs));
      signal?.addEventListener("abort", onAbort, { once: true });

      req.on("response", (res) => {
        if (settled) return void res.destroy();
        timers.clearTimeout(handles[0]);
        const max = r.kind === "document" ? limits.maxDocument : limits.maxBody;
        const status = res.statusCode ?? 0;
        const empty = r.method === "HEAD" || status === 204 || status === 304 || (status >= 100 && status < 200);
        const decoder = empty ? null : decoderFor(String(res.headers["content-encoding"] ?? ""));
        if (decoder === "bad") return finish({ blocked: "encoding" });
        const declared = Number(res.headers["content-length"]);
        if (!decoder && Number.isFinite(declared) && declared > max) return finish({ blocked: "tooBig" });

        const chunks: Buffer[] = [];
        let raw = 0;
        let size = 0;
        const overflow = (next: number): FetchBlockReason | null =>
          size > max || raw > max ? "tooBig" : budget.used + next > budget.limit ? "budget" : null;
        res.on("data", (chunk: Buffer) => {
          raw += chunk.length;
          if (raw > max) finish({ blocked: "tooBig" });
        });
        res.on("error", (err: NodeJS.ErrnoException) => finish({ blocked: failureOf(err) }));
        const body: Readable = decoder ? res.pipe(decoder) : res;
        stream = body;
        // La descompresión es en flujo y se corta al pasar el tope: una bomba gzip nunca se infla entera.
        body.on("data", (chunk: Buffer) => {
          if (settled || empty) return;
          size += chunk.length;
          const over = overflow(chunk.length);
          if (over) return finish({ blocked: over });
          budget.used += chunk.length;
          reserved += chunk.length;
          chunks.push(chunk);
        });
        body.on("error", () => finish({ blocked: "encoding" }));
        body.on("end", () => {
          const type = String(res.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
          finish({
            status,
            statusText: (res.statusMessage ?? "").replace(/[\r\n]+/g, " ").slice(0, 200),
            headers: filterHeaders(res, r.url),
            body: empty ? new Uint8Array(0) : new Uint8Array(Buffer.concat(chunks)),
            contentType: type,
            kind: r.kind,
          });
        });
      });
      req.end();
    });
  }

  return {
    async load(req, page) {
      if (signal?.aborted) return { blocked: "aborted" };
      const decision = await policy.decide(req, page);
      if (!decision.allow) return { blocked: decision.reason };
      return fetchAllowed(decision.request);
    },
  };
}
