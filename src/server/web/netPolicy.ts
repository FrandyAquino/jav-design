// Política de red de una importación de web (spec 025 · D4, D6). Cada petición del navegador pasa por `decide`
// antes de que el servidor la cargue. Los nombres se resuelven una sola vez por importación y la conexión usa
// esas IPs (fetcher.ts): un DNS que cambie de respuesta a mitad (rebinding) no consigue nada.
import { lookup } from "node:dns/promises";
import { networkInterfaces } from "node:os";
import {
  type AddressClass,
  type WebTarget,
  type WebUrlProblem,
  WebUrlError,
  canonicalIp,
  classAllowed,
  classProblem,
  classifyIp,
  hostClass,
  isLocalhostName,
  parseWebUrl,
  portProblem,
} from "../../core/web/urlPolicy.ts";
import { WebImportError } from "./types.ts";

export interface ResolvedAddress {
  address: string;
  family: number;
}
export type ResolveFn = (host: string) => Promise<ResolvedAddress[]>;

export interface PinnedAddress {
  address: string;
  family: 4 | 6;
}

export interface NetPolicyOptions {
  /** Puertos de Jav además de los fijos: JAV_PORT, JAV_DEV_PORT y el real (se lee en cada decisión). */
  javPorts: () => Iterable<number>;
  /** IPs de las interfaces de la máquina (se tratan como loopback). Por defecto, `os.networkInterfaces()`. */
  selfAddresses?: () => Iterable<string>;
  /** `JAV_WEB_IMPORT_PRIVATE=1`: lo lee main.ts del entorno del servidor, nunca de un parámetro. */
  allowPrivate: boolean;
  /** Inyectable en pruebas. Por defecto `dns.lookup(host, { all: true, verbatim: true })`. */
  resolve?: ResolveFn;
  resolveTimeoutMs?: number;
  maxRequests?: number;
}

export const NET_LIMITS = {
  resolveMs: 3000,
  maxRequests: 400,
  maxRedirects: 5,
} as const;

/** Petición pausada por `Fetch.requestPaused` (lo que importa de ella). */
export interface NetRequest {
  url: string;
  method: string;
  /** `Network.ResourceType` de CDP: Document, Stylesheet, Image, Script, XHR… */
  resourceType: string;
  /** Marco que la pide: el principal o un iframe. */
  frame: "main" | "child";
}

/** Estado de la página que lleva el importador. */
export interface PageState {
  /** Origen del documento principal ya recibido (respuesta final, no 3xx); null mientras se carga. */
  origin: string | null;
  /** Redirecciones del documento principal seguidas hasta ahora. */
  redirects: number;
}

export type BlockReason =
  | WebUrlProblem
  | "method" | "type" | "crossOrigin" | "navigation" | "iframe" | "redirects" | "limit" | "dns";

export interface AllowedRequest {
  url: URL;
  method: "GET" | "HEAD";
  resourceType: string;
  /** El documento principal tiene sus propios topes (5 MB) y define el origen de la página. */
  kind: "document" | "subresource";
  /** Nombre o IP sin corchetes (para la cabecera Host y el SNI). */
  host: string;
  port: number;
  cls: AddressClass;
  /** IPs fijadas y ya validadas: la conexión solo puede ir a una de ellas. */
  addresses: PinnedAddress[];
}

export type NetDecision = { allow: true; request: AllowedRequest } | { allow: false; reason: BlockReason };

export interface NetSession {
  target: WebTarget;
  /** Clase efectiva del destino (las IPs propias cuentan como loopback). */
  cls: AddressClass;
  addresses: PinnedAddress[];
  allowPrivate: boolean;
  decide(req: NetRequest, page: PageState): Promise<NetDecision>;
  /** Peticiones vistas por `decide` (bloqueadas incluidas). */
  requests(): number;
}

export interface NetPolicy {
  /** Antes de lanzar Chrome: sintaxis, puertos, resolución y clases. Lanza `WebUrlError` o `WebImportError("dns")`. */
  checkTarget(raw: string): Promise<NetSession>;
}

type Pin = { cls: AddressClass; addresses: PinnedAddress[] } | { problem: WebUrlProblem } | { dns: true };

const SAME_ORIGIN_TYPES = new Set(["Script", "XHR", "Fetch", "EventSource", "Manifest", "Other"]);
const THIRD_PARTY_TYPES = new Set(["Stylesheet", "Image", "Font", "Media"]);

function defaultSelfAddresses(): string[] {
  return Object.values(networkInterfaces()).flatMap((list) => (list ?? []).map((i) => i.address));
}

/** IPs propias de la máquina, leídas en cada llamada (spec 066 · F2-T5: `ownIps` de la red en vivo). */
export const selfAddresses = defaultSelfAddresses;

const defaultResolve: ResolveFn = (host) => lookup(host, { all: true, verbatim: true });

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e: unknown) => (clearTimeout(timer), reject(e)),
    );
  });
}

export function createNetPolicy(options: NetPolicyOptions): NetPolicy {
  const resolve = options.resolve ?? defaultResolve;
  const resolveMs = options.resolveTimeoutMs ?? NET_LIMITS.resolveMs;
  const maxRequests = options.maxRequests ?? NET_LIMITS.maxRequests;
  const allowPrivate = options.allowPrivate;
  const ports = () => new Set(options.javPorts());

  async function checkTarget(raw: string): Promise<NetSession> {
    const target = parseWebUrl(raw, ports());
    // Se leen por importación: una interfaz nueva (VPN, wifi) cuenta desde la siguiente.
    const self = new Set<string>();
    for (const ip of (options.selfAddresses ?? defaultSelfAddresses)()) {
      const c = canonicalIp(ip);
      if (c) self.add(c);
    }
    const pins = new Map<string, Promise<Pin>>();

    /** Clase de una IP concreta; una IP propia de la máquina es loopback (salvo las que nunca se permiten). */
    const effective = (ip: string): AddressClass => {
      const cls = classifyIp(ip);
      if (cls !== "public" && cls !== "private") return cls;
      const c = canonicalIp(ip);
      return c !== null && self.has(c) ? "loopback" : cls;
    };

    async function resolvePin(host: string): Promise<Pin> {
      let found: ResolvedAddress[];
      if (isLocalhostName(host)) {
        // Nunca por DNS: un resolvedor podría decir que «localhost» es otra máquina.
        found = [{ address: "127.0.0.1", family: 4 }, { address: "::1", family: 6 }];
      } else if (hostClass(host) !== null) {
        if (canonicalIp(host) === null) return { problem: "forbidden" };
        found = [{ address: host, family: host.includes(":") ? 6 : 4 }];
      } else {
        try {
          found = await withTimeout(resolve(host), resolveMs);
        } catch {
          return { dns: true };
        }
      }
      const addresses: PinnedAddress[] = [];
      const classes = new Set<AddressClass>();
      for (const a of found) {
        if (!a || typeof a.address !== "string" || canonicalIp(a.address) === null) return { problem: "forbidden" };
        const cls = effective(a.address);
        classes.add(cls);
        // Una sola IP prohibida invalida el nombre entero: no se elige «la buena».
        if (!classAllowed(cls, cls, allowPrivate)) return { problem: classProblem(cls) ?? "forbidden" };
        addresses.push({ address: a.address, family: a.address.includes(":") ? 6 : 4 });
      }
      if (!addresses.length) return { dns: true };
      // Un nombre que mezcla clases (pública + loopback) dejaría elegir a la conexión cuál usar.
      if (classes.size > 1) return { problem: "forbidden" };
      return { cls: [...classes][0]!, addresses };
    }

    const pinHost = (host: string): Promise<Pin> => {
      const key = host.toLowerCase().replace(/\.+$/, "");
      let pin = pins.get(key);
      if (!pin) {
        pin = resolvePin(key);
        pins.set(key, pin);
      }
      return pin;
    };

    const first = await pinHost(target.host);
    if ("dns" in first) throw new WebImportError("dns", `no se encontró el servidor «${target.host}»`);
    if ("problem" in first) throw new WebUrlError(first.problem);
    const portIssue = portProblem(target.port, first.cls, ports());
    if (portIssue) throw new WebUrlError(portIssue);
    const targetCls = first.cls;

    let count = 0;

    async function decide(req: NetRequest, page: PageState): Promise<NetDecision> {
      count += 1;
      const block = (reason: BlockReason): NetDecision => ({ allow: false, reason });
      if (count > maxRequests) return block("limit");
      let url: URL;
      try {
        url = new URL(req.url);
      } catch {
        return block("invalid");
      }
      if (url.protocol !== "http:" && url.protocol !== "https:") return block("scheme");
      if (url.username || url.password) return block("credentials");
      const method = req.method.toUpperCase();
      if (method !== "GET" && method !== "HEAD") return block("method");

      let kind: AllowedRequest["kind"];
      let reference: AddressClass;
      if (req.resourceType === "Document") {
        if (req.frame !== "main") return block("iframe");
        if (page.origin !== null) return block("navigation");
        if (page.redirects > NET_LIMITS.maxRedirects) return block("redirects");
        kind = "document";
        // Una redirección no puede subir de clase: una web pública no te lleva a tu localhost.
        reference = targetCls;
      } else {
        if (page.origin === null) return block("crossOrigin");
        if (SAME_ORIGIN_TYPES.has(req.resourceType)) {
          if (url.origin !== page.origin) return block("crossOrigin");
        } else if (!THIRD_PARTY_TYPES.has(req.resourceType)) return block("type");
        kind = "subresource";
        const pagePin = await pinHost(hostOf(new URL(page.origin)));
        if (!("cls" in pagePin)) return block("forbidden");
        reference = pagePin.cls;
      }

      const host = hostOf(url);
      const pin = await pinHost(host);
      if ("dns" in pin) return block("dns");
      if ("problem" in pin) return block(pin.problem);
      if (!classAllowed(pin.cls, reference, allowPrivate)) return block("escalation");
      const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
      const portIssue = portProblem(port, pin.cls, ports());
      if (portIssue) return block(portIssue);
      return {
        allow: true,
        request: { url, method, resourceType: req.resourceType, kind, host, port, cls: pin.cls, addresses: pin.addresses },
      };
    }

    return {
      target,
      cls: first.cls,
      addresses: first.addresses,
      allowPrivate,
      decide,
      requests: () => count,
    };
  }

  return { checkTarget };
}

function hostOf(url: URL): string {
  const h = url.hostname;
  return h.startsWith("[") ? h.slice(1, -1) : h;
}
