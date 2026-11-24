// Cliente de red de los assets (spec 034 · D2). La red saliente es SSRF por diseño: aquí se decide adónde se
// conecta (destinos fijos que construyen los adaptadores, nunca una URL de cliente), con qué IP (DNS una vez y
// fijado con `pinnedLookup` de la 025) y con qué topes. Sin redirecciones, sin descompresión, sin cookies.
// No reutiliza `fetcher.ts` porque aquí hace falta POST JSON con autorización; sí su política de IPs.
import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { networkInterfaces } from "node:os";
import { ASSET_LIMITS, AssetError } from "../../core/assets/assets.ts";
import {
  type AddressClass,
  canonicalIp,
  classifyIp,
  hostClass,
  isLocalhostName,
  portProblem,
} from "../../core/web/urlPolicy.ts";
import { type FetchTimers, pinnedLookup } from "../web/fetcher.ts";
import type { PinnedAddress, ResolveFn, ResolvedAddress } from "../web/netPolicy.ts";

export interface AssetRequest {
  url: URL;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
  destination: "loopback" | "public";
  maxBytes: number;
  timeoutMs: number;
  /** Tope de espera de cabeceras para esta petición. Las generaciones no responden hasta terminar: usan su `timeoutMs`. */
  headersMs?: number;
  signal?: AbortSignal;
}

export interface AssetResponse {
  status: number;
  /** Sin parámetros y en minúsculas ("" si no vino). */
  contentType: string;
  body: Uint8Array;
}

export interface AssetHttpOptions {
  /** Puertos de Jav además de los fijos (se leen en cada petición). */
  javPorts: () => Iterable<number>;
  /** Inyectable en pruebas. Por defecto `dns.lookup(host, { all: true, verbatim: true })`. */
  resolve?: ResolveFn;
  /** IPs de la máquina (cuentan como loopback). Por defecto `os.networkInterfaces()`. */
  selfAddresses?: () => Iterable<string>;
  /** Solo pruebas: reloj inyectado. */
  timers?: FetchTimers;
  /** Solo pruebas: tope de espera de cabeceras (por defecto `ASSET_LIMITS.headersMs`). */
  headersMs?: number;
}

export interface AssetHttp {
  request(r: AssetRequest): Promise<AssetResponse>;
}

export const ASSET_HTTP_LIMITS = { resolveMs: 3000, userAgent: "JavDesign/1" } as const;

/** Cabeceras que pone el cliente y que un adaptador no puede pisar ni añadir. */
const RESERVED_HEADERS = new Set([
  "host", "cookie", "referer", "accept-encoding", "content-length", "transfer-encoding", "connection",
  "proxy-authorization", "user-agent", "te", "upgrade",
]);

const realTimers: FetchTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

const defaultResolve: ResolveFn = (host) => lookup(host, { all: true, verbatim: true });

function defaultSelfAddresses(): string[] {
  return Object.values(networkInterfaces()).flatMap((list) => (list ?? []).map((i) => i.address));
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e: unknown) => (clearTimeout(timer), reject(e)),
    );
  });
}

function networkError(err: NodeJS.ErrnoException): AssetError {
  return new AssetError(err.code === "ETIMEDOUT" ? "timeout" : "network");
}

export function createAssetHttp(o: AssetHttpOptions): AssetHttp {
  const resolve = o.resolve ?? defaultResolve;
  const timers = o.timers ?? realTimers;
  const headersLimit = o.headersMs ?? ASSET_LIMITS.headersMs;

  /** Direcciones fijadas para el destino, todas de la clase pedida; lanza si no. */
  async function pin(url: URL, destination: AssetRequest["destination"]): Promise<PinnedAddress[]> {
    const self = new Set<string>();
    for (const ip of (o.selfAddresses ?? defaultSelfAddresses)()) {
      const c = canonicalIp(ip);
      if (c) self.add(c);
    }
    const effective = (ip: string): AddressClass => {
      const cls = classifyIp(ip);
      if (cls !== "public" && cls !== "private") return cls;
      const c = canonicalIp(ip);
      return c !== null && self.has(c) ? "loopback" : cls;
    };
    const host = url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname;
    let found: ResolvedAddress[];
    if (isLocalhostName(host)) {
      // Nunca por DNS: un resolvedor podría decir que «localhost» es otra máquina.
      found = [{ address: "127.0.0.1", family: 4 }, { address: "::1", family: 6 }];
    } else if (hostClass(host) !== null) {
      if (canonicalIp(host) === null) throw new AssetError("network");
      found = [{ address: host, family: host.includes(":") ? 6 : 4 }];
    } else {
      try {
        found = await withTimeout(resolve(host), ASSET_HTTP_LIMITS.resolveMs);
      } catch {
        throw new AssetError("network");
      }
    }
    const addresses: PinnedAddress[] = [];
    for (const a of found) {
      if (!a || typeof a.address !== "string" || canonicalIp(a.address) === null) throw new AssetError("network");
      // Una sola IP de otra clase invalida el nombre entero (un DNS envenenado que mezcle 127.0.0.1 no elige).
      if (effective(a.address) !== destination) throw new AssetError("network");
      addresses.push({ address: a.address, family: a.address.includes(":") ? 6 : 4 });
    }
    if (!addresses.length) throw new AssetError("network");
    return addresses;
  }

  function buildHeaders(r: AssetRequest): Record<string, string> {
    const out: Record<string, string> = {
      "user-agent": ASSET_HTTP_LIMITS.userAgent,
      accept: "application/json",
      "accept-encoding": "identity",
    };
    for (const [rawName, value] of Object.entries(r.headers)) {
      const name = rawName.toLowerCase();
      if (!/^[a-z0-9-]{1,64}$/.test(name) || RESERVED_HEADERS.has(name)) throw new AssetError("provider");
      if (typeof value !== "string" || /[\r\n\0]/.test(value) || value.length > 4096) throw new AssetError("provider");
      out[name] = value;
    }
    if (r.body !== undefined) out["content-length"] = String(Buffer.byteLength(r.body));
    return out;
  }

  async function request(r: AssetRequest): Promise<AssetResponse> {
    if (r.signal?.aborted) throw new AssetError("canceled");
    const url = r.url;
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) throw new AssetError("network");
    // La nube solo por https; el local solo por http (no hay certificados en loopback).
    if (r.destination === "public" && url.protocol !== "https:") throw new AssetError("network");
    const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
    if (portProblem(port, r.destination, new Set(o.javPorts()))) throw new AssetError("network");
    const headers = buildHeaders(r);
    const addresses = await pin(url, r.destination);
    if (r.signal?.aborted) throw new AssetError("canceled");
    const pinned = new Set(addresses.map((a) => canonicalIp(a.address)));
    const allowedIp = (ip: string) => pinned.has(canonicalIp(ip));

    return new Promise<AssetResponse>((resolvePromise, reject) => {
      const handles: unknown[] = [];
      let settled = false;
      let res: IncomingMessage | null = null;
      const finish = (result: AssetResponse | AssetError) => {
        if (settled) return;
        settled = true;
        for (const h of handles) timers.clearTimeout(h);
        r.signal?.removeEventListener("abort", onAbort);
        if (result instanceof AssetError) {
          req.destroy();
          res?.destroy();
          reject(result);
        } else resolvePromise(result);
      };
      const onAbort = () => finish(new AssetError("canceled"));
      const send = url.protocol === "https:" ? httpsRequest : httpRequest;
      // `agent: false`: conexión propia, sin sockets reutilizados ni proxy del entorno.
      const req = send({
        hostname: url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname,
        port,
        path: `${url.pathname}${url.search}`,
        method: r.method,
        headers,
        agent: false,
        lookup: pinnedLookup(addresses, allowedIp),
      });
      req.on("socket", (socket) => {
        socket.once("connect", () => {
          if (!socket.remoteAddress || !allowedIp(socket.remoteAddress)) finish(new AssetError("network"));
        });
      });
      req.on("error", (err: NodeJS.ErrnoException) => finish(networkError(err)));
      handles.push(timers.setTimeout(() => finish(new AssetError("timeout")), Math.min(r.headersMs ?? headersLimit, r.timeoutMs)));
      handles.push(timers.setTimeout(() => finish(new AssetError("timeout")), r.timeoutMs));
      r.signal?.addEventListener("abort", onAbort, { once: true });

      req.on("response", (response) => {
        res = response;
        if (settled) return void response.destroy();
        timers.clearTimeout(handles[0]);
        const status = response.statusCode ?? 0;
        // Ninguna redirección se sigue: el destino lo fija Jav, no el proveedor.
        if (status >= 300 && status < 400) return finish(new AssetError("provider"));
        const encoding = String(response.headers["content-encoding"] ?? "").trim().toLowerCase();
        if (encoding !== "" && encoding !== "identity") return finish(new AssetError("provider"));
        const declared = Number(response.headers["content-length"]);
        if (Number.isFinite(declared) && declared > r.maxBytes) return finish(new AssetError("tooBig"));
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          if (settled) return;
          size += chunk.length;
          if (size > r.maxBytes) return finish(new AssetError("tooBig"));
          chunks.push(chunk);
        });
        response.on("error", (err: NodeJS.ErrnoException) => finish(networkError(err)));
        // Un `content-length` mayor que lo recibido cierra antes de tiempo: se trata como red caída.
        response.on("aborted", () => finish(new AssetError("network")));
        response.on("end", () => {
          if (!response.complete) return finish(new AssetError("network"));
          const contentType = String(response.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
          finish({ status, contentType, body: new Uint8Array(Buffer.concat(chunks)) });
        });
      });
      if (r.body !== undefined) req.write(r.body);
      req.end();
    });
  }

  return { request };
}
