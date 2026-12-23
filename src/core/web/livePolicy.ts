// Red del navegador de captura en vivo (spec 066 · D11, C6; F2-T2). Pura: decide sin DNS. La usan el servidor
// (`server/web/liveNet.ts`, por `Fetch`) y el escritorio (`desktop/captureNet.ts`, fase 4).
//
// A diferencia de importar por URL (025), aquí navega la persona: páginas públicas, `localhost` y la red privada
// valen como **destino de navegación**. Lo que nunca vale: los puertos de Jav en loopback, en las IPs propias y en
// la red privada (también a través de un nombre que resuelve allí), link-local, `0.0.0.0`/`::`, las reservadas,
// `BAD_PORTS` y los esquemas que no son red (`file:`, `javascript:`, `chrome:`…). Y un documento no puede pedir
// nada a una clase «más interna» que la suya (sin escalada de pública a local: `classAllowed`).
import type { CaptureBlockKind } from "../editorProtocol.ts";
import { type AddressClass, BAD_PORTS, canonicalIp, classAllowed, classifyIp, hostClass } from "./urlPolicy.ts";

export type LiveRequestKind = "navigation" | "subresource" | "worker" | "websocket";

export interface LiveRequest {
  url: string;
  kind: LiveRequestKind;
  /**
   * Clase del documento que la pide. `null` solo en la navegación que inicia la persona (barra de direcciones);
   * las que no origina ella (`location =`, redirecciones, `window.open`) llevan la clase del documento, nunca `null`.
   */
  initiator: AddressClass | null;
}

/**
 * `javPorts`: los puertos donde escucha **este** Jav (servidor real y, en `npm run dev`, Vite); sin lista fija.
 * `ownIps` se relee en cada decisión (cambio de VPN o wifi), como `netPolicy.selfAddresses`.
 */
export interface LiveContext {
  javPorts: ReadonlySet<number>;
  ownIps(): ReadonlySet<string>;
}

export type LiveDecision =
  | { allow: true }
  | { allow: false; reason: CaptureBlockKind }
  /** Nombre que hay que resolver antes de decidir (puerto de Jav o escalada posible). */
  | { resolve: string };

type Final = Exclude<LiveDecision, { resolve: string }>;

const ALLOW: Final = Object.freeze({ allow: true });
const BLOCK_JAV: Final = Object.freeze({ allow: false, reason: "jav" });
const BLOCK_OTHER: Final = Object.freeze({ allow: false, reason: "other" });

/** Esquemas de red. `ws(s)` siempre cuenta como `websocket`, venga como venga. */
const NET_SCHEMES = new Set(["http:", "https:", "ws:", "wss:"]);
/** Esquemas sin red que una página usa de subrecurso o de worker (nunca como navegación de nivel superior). */
const INLINE_SCHEMES = new Set(["data:", "blob:"]);

/** Lo que se sabe sin mirar la clase del destino: esquema, puerto y forma del host. */
type Parsed = { final: Final } | { host: string; port: number; kind: LiveRequestKind; javPort: boolean };

function parse(req: LiveRequest, ctx: LiveContext): Parsed {
  // El esquema se lee antes de `new URL`: un `data:` enorme no hace falta parsearlo entero.
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(req.url)?.[1]?.toLowerCase();
  if (!scheme) return { final: BLOCK_OTHER };
  const proto = `${scheme}:`;
  if (INLINE_SCHEMES.has(proto)) return { final: req.kind === "navigation" ? BLOCK_OTHER : ALLOW };
  if (proto === "about:") {
    // `about:blank`/`about:srcdoc` no van a la red (la pestaña vacía y los iframes `srcdoc`).
    return { final: /^about:(blank|srcdoc)([?#]|$)/i.test(req.url) ? ALLOW : BLOCK_OTHER };
  }
  if (!NET_SCHEMES.has(proto)) return { final: BLOCK_OTHER };
  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    return { final: BLOCK_OTHER };
  }
  if (!url.hostname) return { final: BLOCK_OTHER };
  const kind: LiveRequestKind = proto === "ws:" || proto === "wss:" ? "websocket" : req.kind;
  const port = url.port ? Number(url.port) : proto === "https:" || proto === "wss:" ? 443 : 80;
  if (!Number.isInteger(port) || port < 1 || port > 65535 || BAD_PORTS.has(port)) return { final: BLOCK_OTHER };
  // Solo los puertos donde Jav escucha de verdad: la persona abre su propia app en 5173 (Vite) o 4574.
  const javPort = ctx.javPorts.has(port);
  return { host: url.hostname, port, kind, javPort };
}

/** IPs propias en forma canónica (se leen en cada decisión). */
function ownSet(ctx: LiveContext): Set<string> {
  const out = new Set<string>();
  for (const ip of ctx.ownIps()) {
    const c = canonicalIp(ip);
    if (c) out.add(c);
  }
  return out;
}

/** Clase efectiva de una IP: una IP propia de la máquina cuenta como loopback (salvo las que nunca se permiten). */
function effectiveClass(ip: string, own: ReadonlySet<string>): AddressClass {
  const cls = classifyIp(ip);
  if (cls !== "public" && cls !== "private") return cls;
  const c = canonicalIp(ip);
  return c !== null && own.has(c) ? "loopback" : cls;
}

/** Decisión para una dirección ya clasificada. */
function decideClass(cls: AddressClass, req: LiveRequest, javPort: boolean): Final {
  if (cls === "unspecified" || cls === "linkLocal" || cls === "reserved") return BLOCK_OTHER;
  // En una IP pública, un 4573 es de otra máquina; en loopback, propias y privadas puede ser Jav.
  if (javPort && cls !== "public") return BLOCK_JAV;
  // La persona navega donde quiera (pública, localhost, privada). Lo que pide un documento, sin escalada.
  if (req.initiator === null && req.kind === "navigation") return ALLOW;
  return classAllowed(cls, req.initiator ?? "public", true) ? ALLOW : BLOCK_OTHER;
}

/**
 * Decisión sin red. Un nombre (cualquiera: puerto de Jav, navegación, subrecurso o worker) devuelve `{resolve}`: quien llama resuelve (con su tope de tiempo) y llama a `decideResolved`.
 */
export function decideLive(req: LiveRequest, ctx: LiveContext): LiveDecision {
  const p = parse(req, ctx);
  if ("final" in p) return p.final;
  const eff: LiveRequest = p.kind === req.kind ? req : { ...req, kind: p.kind };
  const literal = hostClass(p.host);
  if (literal !== null) {
    const ip = canonicalIp(p.host);
    // `localhost`/`*.localhost` no son IPs literales: siempre loopback, nunca por DNS.
    const cls = ip === null ? literal : effectiveClass(p.host, ownSet(ctx));
    return decideClass(cls, eff, p.javPort);
  }
  // Todo nombre se resuelve (navegación, subrecurso o worker, también desde loopback): un nombre puede acabar en
  // link-local (`metadata.google.internal` → 169.254.169.254), `0.0.0.0` o una reservada. La caché DNS de `liveNet`
  // absorbe el coste; `decideResolved` decide con las direcciones.
  return { resolve: p.host.toLowerCase().replace(/\.+$/, "") };
}

/**
 * Decisión con las IPs ya resueltas del nombre. Sin direcciones (DNS que falla) → bloqueado. Una sola dirección
 * prohibida bloquea el nombre entero: no se elige «la buena».
 */
export function decideResolved(req: LiveRequest, addresses: readonly string[], ctx: LiveContext): Final {
  const p = parse(req, ctx);
  if ("final" in p) return p.final;
  if (!addresses.length) return BLOCK_OTHER;
  const eff: LiveRequest = p.kind === req.kind ? req : { ...req, kind: p.kind };
  const own = ownSet(ctx);
  let worst: Final = ALLOW;
  for (const a of addresses) {
    if (typeof a !== "string" || canonicalIp(a) === null) return BLOCK_OTHER;
    const d = decideClass(effectiveClass(a, own), eff, p.javPort);
    if (!d.allow) {
      if (d.reason === "jav") return d;
      worst = d;
    }
  }
  return worst;
}
