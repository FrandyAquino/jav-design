// Red de los proveedores por API (Sprint 7 · R3). Destino que decide la persona en Ajustes, así que se aplica la
// misma política que en assets e importar web (sin refactorizarlas): DNS una vez y fijado (`pinnedLookup` de la 025),
// http solo hacia este equipo y https hacia Internet, nunca la red local, 0.0.0.0, link-local ni reservadas, nunca un
// puerto de Jav en loopback, sin credenciales en la URL, sin redirecciones, sin cookies ni `Referer`, sin proxy del
// entorno (`agent: false`) y con topes de bytes y de tiempo. La respuesta llega en trozos de texto (SSE).
import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { networkInterfaces } from "node:os";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import type { Transform } from "node:stream";
import type { ApiDestination } from "../../../core/agents/apiProfiles.ts";
import { canonicalIp, classifyIp, hostClass, isLocalhostName, portProblem, type AddressClass } from "../../../core/web/urlPolicy.ts";
import { pinnedLookup } from "../../web/fetcher.ts";
import type { PinnedAddress, ResolveFn, ResolvedAddress } from "../../web/netPolicy.ts";

export interface StreamRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
  destination: ApiDestination["kind"];
  signal: AbortSignal;
  /** Bytes (descomprimidos) que se aceptan de una respuesta. */
  maxBytes: number;
  /** Espera máxima de cabeceras y entre trozos. */
  idleMs: number;
}

/** Fallo de red o del servidor con un motivo fijo (nunca la URL ni cabeceras). `body`: cuerpo de un error HTTP. */
export class ApiHttpError extends Error {
  constructor(
    readonly reason: "network" | "dns" | "refused" | "tls" | "timeout" | "redirect" | "tooBig" | "canceled" | "status" | "policy" | "encoding",
    message: string,
    readonly status = 0,
    readonly body = "",
  ) {
    super(message);
    this.name = "ApiHttpError";
  }
}

export const API_HTTP_MESSAGES = {
  network: "no se pudo conectar con el proveedor",
  dns: "no se encontró el servidor del proveedor",
  refused: "el servidor del proveedor rechazó la conexión (¿está encendido?)",
  tls: "el certificado del proveedor no es válido",
  timeout: "el proveedor tardó demasiado en responder",
  redirect: "el proveedor respondió con una redirección; Jav no la sigue (revisa la URL base)",
  tooBig: "la respuesta del proveedor es demasiado grande",
  canceled: "cancelado",
  policy: "esa dirección no está permitida para un proveedor (red local, reservada o un puerto de Jav)",
  encoding: "el proveedor respondió con una compresión desconocida",
} as const;

export interface ApiHttp {
  /** Envía la petición y entrega cada trozo de texto del cuerpo; resuelve al terminar. Lanza `ApiHttpError`. */
  stream(r: StreamRequest, onText: (text: string) => void): Promise<void>;
}

export interface ApiHttpOptions {
  javPorts: () => Iterable<number>;
  resolve?: ResolveFn;
  selfAddresses?: () => Iterable<string>;
}

const RESERVED = new Set(["host", "cookie", "referer", "content-length", "transfer-encoding", "connection", "proxy-authorization", "user-agent", "accept-encoding", "te", "upgrade"]);
const ERROR_BODY_MAX = 32 * 1024;

const defaultResolve: ResolveFn = (host) => lookup(host, { all: true, verbatim: true });
const defaultSelf = () => Object.values(networkInterfaces()).flatMap((l) => (l ?? []).map((i) => i.address));

function codeReason(err: NodeJS.ErrnoException): ApiHttpError {
  const code = String(err.code ?? "");
  if (code === "ECONNREFUSED") return new ApiHttpError("refused", API_HTTP_MESSAGES.refused);
  if (code === "ENOTFOUND") return new ApiHttpError("dns", API_HTTP_MESSAGES.dns);
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY|HOSTNAME|ALTNAME/i.test(code)) return new ApiHttpError("tls", API_HTTP_MESSAGES.tls);
  if (code === "ETIMEDOUT") return new ApiHttpError("timeout", API_HTTP_MESSAGES.timeout);
  return new ApiHttpError("network", API_HTTP_MESSAGES.network);
}

function decoder(encoding: string): Transform | null | "bad" {
  const e = encoding.trim().toLowerCase();
  if (e === "" || e === "identity") return null;
  if (e === "gzip" || e === "x-gzip") return createGunzip();
  if (e === "deflate") return createInflate();
  if (e === "br") return createBrotliDecompress();
  return "bad";
}

export function createApiHttp(o: ApiHttpOptions): ApiHttp {
  const resolve = o.resolve ?? defaultResolve;

  async function pin(url: URL, destination: StreamRequest["destination"]): Promise<PinnedAddress[]> {
    const self = new Set<string>();
    for (const ip of (o.selfAddresses ?? defaultSelf)()) {
      const c = canonicalIp(ip);
      if (c) self.add(c);
    }
    const effective = (ip: string): AddressClass => {
      const c = canonicalIp(ip);
      return c !== null && self.has(c) ? "loopback" : classifyIp(ip);
    };
    const host = url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname;
    let found: ResolvedAddress[];
    if (isLocalhostName(host)) found = [{ address: "127.0.0.1", family: 4 }, { address: "::1", family: 6 }];
    else if (hostClass(host) !== null) {
      if (canonicalIp(host) === null) throw new ApiHttpError("policy", API_HTTP_MESSAGES.policy);
      found = [{ address: host, family: host.includes(":") ? 6 : 4 }];
    } else {
      try {
        found = await resolve(host);
      } catch {
        throw new ApiHttpError("dns", API_HTTP_MESSAGES.dns);
      }
    }
    const want: AddressClass = destination === "loopback" ? "loopback" : "public";
    const out: PinnedAddress[] = [];
    for (const a of found) {
      if (!a || typeof a.address !== "string" || canonicalIp(a.address) === null) throw new ApiHttpError("policy", API_HTTP_MESSAGES.policy);
      // Una sola IP de otra clase invalida el nombre entero (un DNS que mezcle 127.0.0.1 con una pública no elige).
      if (effective(a.address) !== want) throw new ApiHttpError("policy", API_HTTP_MESSAGES.policy);
      out.push({ address: a.address, family: a.address.includes(":") ? 6 : 4 });
    }
    if (!out.length) throw new ApiHttpError("dns", API_HTTP_MESSAGES.dns);
    return out;
  }

  async function stream(r: StreamRequest, onText: (text: string) => void): Promise<void> {
    if (r.signal.aborted) throw new ApiHttpError("canceled", API_HTTP_MESSAGES.canceled);
    let url: URL;
    try {
      url = new URL(r.url);
    } catch {
      throw new ApiHttpError("policy", API_HTTP_MESSAGES.policy);
    }
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || url.hash) throw new ApiHttpError("policy", API_HTTP_MESSAGES.policy);
    if (r.destination === "remote" && url.protocol !== "https:") throw new ApiHttpError("policy", API_HTTP_MESSAGES.policy);
    const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
    if (portProblem(port, r.destination === "loopback" ? "loopback" : "public", new Set(o.javPorts()))) throw new ApiHttpError("policy", API_HTTP_MESSAGES.policy);
    const headers: Record<string, string> = { "user-agent": "JavDesign/1", "accept-encoding": "gzip, deflate, br" };
    for (const [raw, value] of Object.entries(r.headers)) {
      const name = raw.toLowerCase();
      if (!/^[a-z0-9-]{1,64}$/.test(name) || RESERVED.has(name) || /[\r\n\0]/.test(value) || value.length > 8192) throw new ApiHttpError("policy", API_HTTP_MESSAGES.policy);
      headers[name] = value;
    }
    headers["content-length"] = String(Buffer.byteLength(r.body));
    const addresses = await pin(url, r.destination);
    if (r.signal.aborted) throw new ApiHttpError("canceled", API_HTTP_MESSAGES.canceled);
    const pinned = new Set(addresses.map((a) => canonicalIp(a.address)));
    const allowed = (ip: string) => pinned.has(canonicalIp(ip));

    await new Promise<void>((done, fail) => {
      let settled = false;
      let res: IncomingMessage | null = null;
      let timer: NodeJS.Timeout | undefined;
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => finish(new ApiHttpError("timeout", API_HTTP_MESSAGES.timeout)), r.idleMs);
      };
      const finish = (err?: ApiHttpError) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        r.signal.removeEventListener("abort", onAbort);
        if (err) {
          req.destroy();
          res?.destroy();
          fail(err);
        } else done();
      };
      const onAbort = () => finish(new ApiHttpError("canceled", API_HTTP_MESSAGES.canceled));
      const send = url.protocol === "https:" ? httpsRequest : httpRequest;
      const req = send({
        hostname: url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname,
        port,
        path: `${url.pathname}${url.search}`,
        method: "POST",
        headers,
        agent: false,
        lookup: pinnedLookup(addresses, allowed),
      });
      req.on("socket", (socket) => {
        socket.once("connect", () => {
          if (!socket.remoteAddress || !allowed(socket.remoteAddress)) finish(new ApiHttpError("policy", API_HTTP_MESSAGES.policy));
        });
      });
      req.on("error", (err: NodeJS.ErrnoException) => finish(codeReason(err)));
      r.signal.addEventListener("abort", onAbort, { once: true });
      arm();
      req.on("response", (response) => {
        res = response;
        if (settled) return void response.destroy();
        const status = response.statusCode ?? 0;
        if (status >= 300 && status < 400) return finish(new ApiHttpError("redirect", API_HTTP_MESSAGES.redirect, status));
        const dec = decoder(String(response.headers["content-encoding"] ?? ""));
        if (dec === "bad") return finish(new ApiHttpError("encoding", API_HTTP_MESSAGES.encoding, status));
        const ok = status >= 200 && status < 300;
        const limit = ok ? r.maxBytes : ERROR_BODY_MAX;
        const source = dec ? response.pipe(dec) : response;
        const text = new TextDecoder("utf-8");
        let size = 0;
        let errorBody = "";
        dec?.on("error", () => finish(new ApiHttpError("encoding", API_HTTP_MESSAGES.encoding, status)));
        source.on("data", (chunk: Buffer) => {
          if (settled) return;
          arm();
          size += chunk.length;
          if (size > limit) {
            if (!ok) return finish(new ApiHttpError("status", `HTTP ${status}`, status, errorBody));
            return finish(new ApiHttpError("tooBig", API_HTTP_MESSAGES.tooBig, status));
          }
          const s = text.decode(chunk, { stream: true });
          if (ok) {
            try {
              onText(s);
            } catch (err) {
              settled = true;
              clearTimeout(timer);
              r.signal.removeEventListener("abort", onAbort);
              req.destroy();
              response.destroy();
              fail(err);
            }
          } else errorBody += s;
        });
        response.on("aborted", () => finish(new ApiHttpError("network", API_HTTP_MESSAGES.network, status)));
        response.on("error", (err: NodeJS.ErrnoException) => finish(codeReason(err)));
        source.on("end", () => {
          if (settled) return;
          const tail = text.decode();
          if (!ok) return finish(new ApiHttpError("status", `HTTP ${status}`, status, errorBody + tail));
          try {
            if (tail) onText(tail);
          } catch (err) {
            settled = true;
            clearTimeout(timer);
            r.signal.removeEventListener("abort", onAbort);
            return fail(err);
          }
          finish();
        });
      });
      req.end(r.body);
    });
  }

  return { stream };
}
