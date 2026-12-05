// Red de la vista de captura integrada (spec 066 · D11, D13, C9; F4-T1). Es el **único** oyente de
// `webRequest.onBeforeRequest` de la sesión de captura: Electron solo admite uno por evento y por sesión, así que
// toda la política de red de la vista vive aquí y nadie más registra ese evento en esa sesión.
//
// La decisión es la misma que la del navegador con ventana (`core/web/livePolicy.ts`, que usa `server/web/liveNet.ts`
// sobre CDP); aquí solo se pone lo que la política no sabe:
// - Quién pide: `initiator: null` **solo** en la navegación del marco principal que pidió la persona y que el
//   proceso principal anunció con `userNavigation(url)` (un solo uso, 10 s, sin `initiatorOrigin`: el navegador la
//   empezó él). Lo demás lleva la clase del documento que lo pide, la más estricta de lo que se sepa
//   (`initiatorOrigin`, el marco y, en una redirección, el destino anterior). Sin datos, `public`.
//   `setWindowOpenHandler` (F4-T3) carga el `window.open` en la misma vista: es una navegación del marco principal
//   sin `initiatorOrigin` (la empieza `loadURL`) y el `frame.url` que se va no cuenta. Por eso la vista la anuncia
//   con `openedNavigation(url, openers)`: un solo uso, 10 s, con los orígenes de **todos** los marcos de la vista
//   (`framesInSubtree[].origin`; el que llamó a `window.open` es uno de ellos, y no se sabe cuál). Cuenta la clase
//   más estricta de esos orígenes; sin anuncio o sin orígenes, **`public`** (falla cerrado).
// - Una página `jav-local://` es de clase **`public`** (la más estricta): sus subrecursos no llegan a loopback ni a
//   la red privada. `jav-local://` solo vale con el token de la carpeta abierta y pedido por la persona o por una
//   página de esa misma carpeta. `file:` siempre bloqueado.
// - El origen del editor y todo puerto de Jav en cualquier host local se bloquean (`jav`), también por WebSocket.
// - DNS inyectado (`lookup`, sin red en pruebas) con la misma caché y el mismo fallo cerrado que `liveNet`: 2 s,
//   60 s, ≤ 512 nombres, los fallos no se guardan y un nombre sin direcciones queda bloqueado.
// - El registro solo recibe códigos (`captureNet:…`), nunca la URL ni el host: pueden llevar tokens o texto.
//
// No importa `electron` en tiempo de ejecución (solo formas estructurales): se prueba con `node --test`.
import type { CaptureBlockKind } from "../src/core/editorProtocol.ts";
import { decideLive, decideResolved, type LiveContext, type LiveRequest, type LiveRequestKind } from "../src/core/web/livePolicy.ts";
import { type AddressClass, canonicalIp, classifyIp, hostClass } from "../src/core/web/urlPolicy.ts";

export const CAPTURE_NET_LIMITS = Object.freeze({
  lookupMs: 2000,
  dnsTtlMs: 60_000,
  dnsMaxNames: 512,
  /** Vida del anuncio de una navegación de la persona (y del de un `window.open` cargado en la vista). */
  userNavMs: 10_000,
  /** Orígenes distintos de un anuncio de `window.open`; con más, el anuncio cuenta como `public`. */
  maxOpeners: 64,
  /** Navegaciones cuya clase se recuerda para sus redirecciones (las más antiguas se olvidan). */
  maxRedirects: 2000,
  /** Nombres que se resuelven para decidir una sola petición (documento y destino). */
  maxRounds: 3,
  blockEveryMs: 1000,
});

export const CAPTURE_NET_FILTER = Object.freeze({ urls: Object.freeze(["<all_urls>"]) });
export const JAV_LOCAL_SCHEME = "jav-local";

/** Lo que se usa de `WebFrameMain` (puede estar destruido: leerlo puede lanzar). */
export interface CaptureFrameLike {
  readonly url: string;
  readonly parent: CaptureFrameLike | null;
}

/** Lo que se usa de `OnBeforeRequestListenerDetails` de Electron. */
export interface CaptureRequestDetails {
  id: number;
  url: string;
  resourceType: string;
  /** Origen del documento que inició la petición; ausente si la empezó el navegador (`loadURL`). `"null"` = opaco. */
  initiatorOrigin?: string;
  frame?: CaptureFrameLike | null;
}

export type CaptureNetListener = (details: CaptureRequestDetails, callback: (response: { cancel?: boolean }) => void) => void;

/** Lo que se usa de `Session` de Electron. */
export interface CaptureNetSession {
  readonly webRequest: {
    onBeforeRequest(filter: { urls: string[] }, listener: CaptureNetListener | null): void;
  };
}

export interface CaptureNetContext {
  /** `javPorts` con el puerto real; `ownIps` se relee en cada decisión. */
  live: LiveContext;
  /** Origen exacto del editor (`http://127.0.0.1:4573`): bloqueado siempre, con su puerto como puerto de Jav. */
  editorOrigin: string;
  /** Token de la carpeta abierta (`jav-local://<token>/`); `null` sin carpeta. */
  folderToken: string | null;
  /** URL (sin fragmento) de la navegación que pidió la persona y que esta petición consume; `null` si no hay. */
  userNavigation: string | null;
  /** Clase del destino anterior si esta petición es una redirección de una navegación ya permitida. */
  redirectClass?: AddressClass;
  /**
   * `window.open` que la vista carga en sí misma (F4-T3) y que esta petición consume: URL (sin fragmento) y orígenes
   * de los marcos que pudieron abrirla. `null`/ausente si no hay.
   */
  openedNavigation?: OpenedNavigation | null;
  /** Direcciones ya conocidas de un nombre (caché o esta petición); `[]` = no resolvió; `null` = falta resolverlo. */
  addressesOf(host: string): readonly string[] | null;
}

export interface OpenedNavigation {
  url: string;
  /** Orígenes serializados (`frame.origin`; `"null"` = opaco). Vacío = nadie conocido → `public`. */
  openers: readonly string[];
}

export type CaptureNetDecision = { allow: true } | { allow: false; reason: CaptureBlockKind } | { resolve: string };

export interface CaptureNetDeps {
  lookup: (host: string) => Promise<string[]>;
  onBlock?: (kind: CaptureBlockKind) => void;
  /** Solo códigos fijos, nunca URLs, hosts ni texto de la página. */
  log?: (code: string) => void;
  now?: () => number;
}

export interface CaptureNet {
  /** La persona pidió esta URL (barra de direcciones, «Abrir carpeta», última página): la próxima navegación del marco principal a ella es suya. */
  userNavigation(url: string): void;
  setFolderToken(token: string | null): void;
  /**
   * La vista carga en sí misma un `window.open` (F4-T3): la próxima navegación del marco principal a `url` sin
   * `initiatorOrigin` lleva la clase más estricta de `openers` (orígenes de los marcos de la vista). Un solo uso, 10 s;
   * un anuncio nuevo sustituye al anterior.
   */
  openedNavigation(url: string, openers: readonly string[]): void;
  /** Quita el oyente. Las peticiones en curso terminan con su decisión. */
  dispose(): void;
}

const ALLOW = Object.freeze({ allow: true as const });
const BLOCK_JAV = Object.freeze({ allow: false as const, reason: "jav" as const });
const BLOCK_OTHER = Object.freeze({ allow: false as const, reason: "other" as const });

/** Cuánto puede pedir un documento de esa clase: pública < privada < loopback (como `liveNet`). */
const RANK: Record<AddressClass, number> = { public: 0, linkLocal: 0, unspecified: 0, reserved: 0, private: 1, loopback: 2 };
const least = (a: AddressClass, b: AddressClass): AddressClass => (RANK[b] < RANK[a] ? b : a);

export const stripHash = (u: string): string => {
  const i = u.indexOf("#");
  return i === -1 ? u : u.slice(0, i);
};
const normName = (host: string) => host.toLowerCase().replace(/\.+$/, "");
const schemeOf = (url: string) => /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase() ?? null;

function originOf(url: string): string | null {
  try {
    const o = new URL(url).origin;
    return o === "null" ? null : o;
  } catch {
    return null;
  }
}

/** Host de una URL `jav-local://<token>/…` (en minúsculas: Chromium baja a minúsculas el host de un esquema `standard`). */
function localToken(url: string): string | null {
  const m = /^jav-local:\/\/([^/?#]*)/i.exec(url);
  return m ? m[1]!.toLowerCase() : null;
}

function tokenMatches(url: string, token: string | null): boolean {
  const t = localToken(url);
  return token !== null && token !== "" && t !== null && t === token.toLowerCase();
}

/** `javPorts` con el puerto del editor (aunque quien construyó el contexto lo olvidara). */
const withEditor = new WeakMap<LiveContext, { origin: string; ctx: LiveContext }>();
function liveFor(ctx: CaptureNetContext): LiveContext {
  const hit = withEditor.get(ctx.live);
  if (hit && hit.origin === ctx.editorOrigin) return hit.ctx;
  let port = NaN;
  try {
    const u = new URL(ctx.editorOrigin);
    port = u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80;
  } catch {
    // Sin origen legible no se añade nada: los puertos fijos de Jav siguen en `livePolicy`.
  }
  const live: LiveContext =
    Number.isInteger(port) && !ctx.live.javPorts.has(port)
      ? { javPorts: new Set([...ctx.live.javPorts, port]), ownIps: () => ctx.live.ownIps() }
      : ctx.live;
  withEditor.set(ctx.live, { origin: ctx.editorOrigin, ctx: live });
  return live;
}

function ownSet(live: LiveContext): Set<string> {
  const out = new Set<string>();
  try {
    for (const ip of live.ownIps()) {
      const c = canonicalIp(ip);
      if (c) out.add(c);
    }
  } catch {
    // Sin IPs propias legibles: ninguna cuenta como loopback por ser propia (la política las bloquea igual).
  }
  return out;
}

function ipClass(ip: string, own: ReadonlySet<string>): AddressClass {
  const cls = classifyIp(ip);
  if (cls !== "public" && cls !== "private") return cls;
  const c = canonicalIp(ip);
  return c !== null && own.has(c) ? "loopback" : cls;
}

/**
 * Clase del documento de una URL (o de un origen). `jav-local`, `data:`, opacos y lo que no es red: `public`.
 * Un nombre sin direcciones conocidas → `{resolve}`; sin direcciones (no resolvió) → `public`.
 */
export function documentClass(url: string, ctx: CaptureNetContext): AddressClass | { resolve: string } {
  let u = url;
  if (/^blob:/i.test(u)) u = u.slice(5);
  if (!/^(https?|wss?):/i.test(u)) return "public";
  let host: string;
  try {
    host = new URL(u).hostname;
  } catch {
    return "public";
  }
  if (!host) return "public";
  const live = liveFor(ctx);
  const literal = hostClass(host);
  if (literal !== null) return canonicalIp(host) === null ? literal : ipClass(host, ownSet(live));
  const name = normName(host);
  const list = ctx.addressesOf(name);
  if (list === null) return { resolve: name };
  if (!list.length) return "public";
  const own = ownSet(live);
  let out: AddressClass = "loopback";
  for (const a of list) out = least(out, canonicalIp(a) === null ? "public" : ipClass(a, own));
  return out;
}

const isAboutLocal = (u: string) => /^about:(blank|srcdoc)([?#]|$)/i.test(u) || u === "";

function frameUrl(frame: CaptureFrameLike | null | undefined): { url: string; parent: CaptureFrameLike | null } | null {
  try {
    if (!frame) return null;
    return { url: String(frame.url ?? ""), parent: frame.parent ?? null };
  } catch {
    return null; // `WebFrameMain` destruido.
  }
}

/** URL del documento que hace la petición según el marco (un `about:blank`/`srcdoc` hereda del padre). */
function requestingDocument(details: CaptureRequestDetails): string | null {
  let f = frameUrl(details.frame);
  // En una navegación de un iframe, el marco que se adjunta es el que navega: quien la pide es su padre.
  if (f && details.resourceType === "subFrame") f = frameUrl(f.parent);
  for (let depth = 0; f && depth < 32; depth++) {
    if (!isAboutLocal(f.url)) return f.url;
    f = frameUrl(f.parent);
  }
  return null;
}

function kindOf(resourceType: string): LiveRequestKind {
  if (resourceType === "mainFrame" || resourceType === "subFrame") return "navigation";
  if (resourceType === "webSocket") return "websocket";
  return "subresource";
}

/** ¿Es la navegación que pidió la persona? Solo el marco principal, sin documento que la inicie y no una redirección. */
export function isUserNavigation(details: CaptureRequestDetails, ctx: Pick<CaptureNetContext, "userNavigation" | "redirectClass">): boolean {
  return (
    details.resourceType === "mainFrame" &&
    details.initiatorOrigin === undefined &&
    ctx.redirectClass === undefined &&
    ctx.userNavigation !== null &&
    stripHash(details.url) === ctx.userNavigation
  );
}

/** ¿Es el `window.open` anunciado? Mismas condiciones que la de la persona, con su propio anuncio. */
export function isOpenedNavigation(details: CaptureRequestDetails, ctx: Pick<CaptureNetContext, "openedNavigation" | "redirectClass">): boolean {
  const opened = ctx.openedNavigation;
  return (
    details.resourceType === "mainFrame" &&
    details.initiatorOrigin === undefined &&
    ctx.redirectClass === undefined &&
    opened !== null &&
    opened !== undefined &&
    stripHash(details.url) === opened.url
  );
}

/**
 * La interfaz de DevTools de la vista (F4-T8, medido con Electron 44). DevTools se abre en su propio `webContents`,
 * pero **en la misma sesión** que la vista: sus peticiones pasan por este oyente. Sin esto, la interfaz se cancelaba
 * (`ERR_BLOCKED_BY_CLIENT`), quedaba en blanco y la reconexión tras cerrarla (D13) nunca se daba.
 * Solo `devtools://devtools/…`: la carga del marco principal que empieza el navegador (sin `initiatorOrigin`, sin
 * redirección y sin ser un anuncio de la persona ni de un `window.open`: la vista solo navega a http(s) y
 * `jav-local`) y lo que pide la propia interfaz (`initiatorOrigin` `devtools://devtools`). Una página no puede
 * iniciar nada con ese origen ni navegar a `devtools:` (Chromium lo prohíbe y su petición llevaría su origen).
 */
export function isDevtoolsFrontend(details: CaptureRequestDetails, ctx: Pick<CaptureNetContext, "userNavigation" | "redirectClass" | "openedNavigation">): boolean {
  if (!/^devtools:\/\/devtools\//i.test(typeof details.url === "string" ? details.url : "")) return false;
  if (details.resourceType === "mainFrame") {
    return details.initiatorOrigin === undefined && ctx.redirectClass === undefined && !isUserNavigation(details, ctx) && !isOpenedNavigation(details, ctx);
  }
  return details.initiatorOrigin === "devtools://devtools";
}

/** Orígenes del anuncio que cuentan; demasiados o con forma rara → `["null"]` (opaco = `public`, falla cerrado). */
function openersOf(opened: OpenedNavigation): string[] {
  const list = Array.isArray(opened.openers) ? opened.openers : [];
  if (list.length > CAPTURE_NET_LIMITS.maxOpeners || list.some((o) => typeof o !== "string" || o.length > 2048)) return ["null"];
  return [...list];
}

/**
 * Clase del que pide (`null` = la persona). La más estricta de lo que se sepa; sin nada, `public`.
 * Un nombre sin resolver del documento → `{resolve}`.
 */
function initiatorOf(details: CaptureRequestDetails, ctx: CaptureNetContext): AddressClass | null | { resolve: string } {
  if (isUserNavigation(details, ctx)) return null;
  const candidates: string[] = [];
  const origin = details.initiatorOrigin;
  if (typeof origin === "string") candidates.push(origin === "null" ? "data:" : origin);
  // `window.open` cargado en la vista: cualquiera de sus marcos pudo abrirlo, cuenta el más estricto.
  if (isOpenedNavigation(details, ctx)) for (const o of openersOf(ctx.openedNavigation!)) candidates.push(o === "null" ? "data:" : o);
  // En el marco principal, `frame.url` es el documento que se va: solo cuenta si no es una navegación del navegador.
  // Una navegación del navegador no anunciada (p. ej. el `window.open` que F4-T3 carga con `loadURL`) se queda sin
  // candidatos y sale `public`: falla cerrado, nunca la clase del documento que se va.
  if (details.resourceType !== "mainFrame" || typeof origin === "string") {
    const doc = requestingDocument(details);
    if (doc !== null) candidates.push(doc);
  }
  let out: AddressClass | null = ctx.redirectClass ?? null;
  for (const c of candidates) {
    const cls = documentClass(c, ctx);
    if (typeof cls !== "string") return cls;
    out = out === null ? cls : least(out, cls);
  }
  return out ?? "public";
}

/**
 * Decisión pura de una petición de la vista de captura. `{resolve}` = falta un nombre (del documento o del destino):
 * quien llama lo resuelve (con su tope) y vuelve a llamar con `addressesOf` al día.
 */
export function decideRequest(details: CaptureRequestDetails, ctx: CaptureNetContext): CaptureNetDecision {
  const url = typeof details.url === "string" ? details.url : "";
  const scheme = schemeOf(url);
  if (scheme === null) return BLOCK_OTHER;

  if (scheme === JAV_LOCAL_SCHEME) {
    if (!tokenMatches(url, ctx.folderToken)) return BLOCK_OTHER;
    // Solo la persona («Abrir carpeta») o una página de la misma carpeta: una web no lee la carpeta aunque sepa el token.
    if (isUserNavigation(details, ctx)) return ALLOW;
    // Un `window.open` de la carpeta a la carpeta: solo si todos los marcos de la vista son de esa carpeta.
    if (isOpenedNavigation(details, ctx)) {
      const openers = openersOf(ctx.openedNavigation!);
      return openers.length > 0 && openers.every((o) => tokenMatches(o, ctx.folderToken)) ? ALLOW : BLOCK_OTHER;
    }
    const origin = details.initiatorOrigin;
    if (typeof origin !== "string" || !tokenMatches(origin, ctx.folderToken)) return BLOCK_OTHER;
    const doc = details.resourceType === "mainFrame" ? null : requestingDocument(details);
    return doc === null || tokenMatches(doc, ctx.folderToken) ? ALLOW : BLOCK_OTHER;
  }
  if (scheme === "file") return BLOCK_OTHER;
  if (scheme === "devtools") return isDevtoolsFrontend(details, ctx) ? ALLOW : BLOCK_OTHER;

  // El origen del editor, también por `ws:`/`blob:` (misma máquina, mismo puerto).
  const target = /^blob:/i.test(url) ? url.slice(5) : url;
  const editor = originOf(ctx.editorOrigin);
  if (editor !== null) {
    const o = originOf(target.replace(/^ws(s?):/i, "http$1:"));
    if (o !== null && o === editor) return BLOCK_JAV;
  }

  const initiator = initiatorOf(details, ctx);
  if (initiator !== null && typeof initiator !== "string") return initiator;
  const live = liveFor(ctx);
  const req: LiveRequest = { url, kind: kindOf(details.resourceType), initiator };
  const d = decideLive(req, live);
  if (!("resolve" in d)) return d;
  const list = ctx.addressesOf(d.resolve);
  if (list === null) return d;
  return decideResolved(req, list, live);
}

const installed = new WeakSet<object>();

/**
 * Registra el único oyente de red de la sesión de captura. Una segunda instalación en la misma sesión lanza: dos
 * oyentes se pisarían en silencio (Electron se queda con el último).
 */
export function installCaptureNet(session: CaptureNetSession, ctx: { live: LiveContext; editorOrigin: string }, deps: CaptureNetDeps): CaptureNet {
  if (installed.has(session)) throw new Error("captureNet: la sesión ya tiene su oyente de red");
  installed.add(session);
  const now = deps.now ?? Date.now;
  let disposed = false;
  let folderToken: string | null = null;
  let pendingNav: { url: string; at: number } | null = null;
  let pendingOpen: { nav: OpenedNavigation; at: number } | null = null;
  const redirects = new Map<number, AddressClass>();

  const log = (code: string) => {
    try {
      deps.log?.(code);
    } catch {
      // El registro nunca para la red.
    }
  };

  // ── Avisos agrupados (≤ 1 por segundo; `jav` gana a `other` dentro del grupo) ─────────────────────────────
  let lastBlock = -Infinity;
  let queued: CaptureBlockKind | null = null;
  let blockTimer: ReturnType<typeof setTimeout> | null = null;
  const emit = (kind: CaptureBlockKind) => {
    lastBlock = now();
    try {
      deps.onBlock?.(kind);
    } catch {
      // Un fallo del aviso no cambia la decisión.
    }
  };
  const block = (kind: CaptureBlockKind) => {
    log(`captureNet:block:${kind}`);
    if (disposed) return;
    const since = now() - lastBlock;
    if (blockTimer === null && since >= CAPTURE_NET_LIMITS.blockEveryMs) return emit(kind);
    queued = queued === "jav" || kind === "jav" ? "jav" : "other";
    if (blockTimer !== null) return;
    blockTimer = setTimeout(() => {
      blockTimer = null;
      const k = queued;
      queued = null;
      if (k && !disposed) emit(k);
    }, Math.max(0, CAPTURE_NET_LIMITS.blockEveryMs - since));
    blockTimer.unref?.();
  };

  // ── DNS: tope de tiempo, caché acotada, fallo = sin direcciones (bloqueado) ─────────────────────────────────
  const dns = new Map<string, { at: number; addresses: string[] }>();
  const inflight = new Map<string, Promise<string[]>>();
  const cached = (host: string): string[] | null => {
    const hit = dns.get(host);
    if (!hit) return null;
    if (now() - hit.at > CAPTURE_NET_LIMITS.dnsTtlMs) {
      dns.delete(host);
      return null;
    }
    return hit.addresses;
  };
  const resolve = (host: string): Promise<string[]> => {
    const hit = cached(host);
    if (hit) return Promise.resolve(hit);
    const running = inflight.get(host);
    if (running) return running;
    const p = new Promise<string[]>((done) => {
      const timer = setTimeout(() => {
        log("captureNet:dnsTimeout");
        done([]);
      }, CAPTURE_NET_LIMITS.lookupMs);
      timer.unref?.();
      let call: Promise<string[]>;
      try {
        call = Promise.resolve(deps.lookup(host));
      } catch (e) {
        call = Promise.reject(e);
      }
      call.then(
        (list) => {
          clearTimeout(timer);
          const addresses = Array.isArray(list) ? list.filter((a): a is string => typeof a === "string").slice(0, 64) : [];
          if (addresses.length) {
            dns.delete(host);
            dns.set(host, { at: now(), addresses });
            while (dns.size > CAPTURE_NET_LIMITS.dnsMaxNames) dns.delete(dns.keys().next().value!);
          } else log("captureNet:dnsEmpty");
          done(addresses);
        },
        () => {
          clearTimeout(timer);
          log("captureNet:dnsFail");
          done([]);
        },
      );
    }).finally(() => inflight.delete(host));
    inflight.set(host, p);
    return p;
  };

  const remember = (id: number, cls: AddressClass) => {
    redirects.delete(id);
    redirects.set(id, cls);
    while (redirects.size > CAPTURE_NET_LIMITS.maxRedirects) redirects.delete(redirects.keys().next().value!);
  };

  const decide = async (details: CaptureRequestDetails): Promise<boolean> => {
    const local = new Map<string, readonly string[]>();
    const redirectClass = typeof details.id === "number" ? redirects.get(details.id) : undefined;
    // El anuncio de la persona se gasta con la primera navegación del marco principal que case, decida lo que decida.
    let userNavigation: string | null = null;
    if (pendingNav && now() - pendingNav.at > CAPTURE_NET_LIMITS.userNavMs) pendingNav = null;
    if (pendingNav && isUserNavigation(details, { userNavigation: pendingNav.url, redirectClass })) {
      userNavigation = pendingNav.url;
      pendingNav = null;
    }
    let openedNavigation: OpenedNavigation | null = null;
    if (pendingOpen && now() - pendingOpen.at > CAPTURE_NET_LIMITS.userNavMs) pendingOpen = null;
    if (userNavigation === null && pendingOpen && isOpenedNavigation(details, { openedNavigation: pendingOpen.nav, redirectClass })) {
      openedNavigation = pendingOpen.nav;
      pendingOpen = null;
    }
    const ctxNow = (): CaptureNetContext => ({
      live: ctx.live,
      editorOrigin: ctx.editorOrigin,
      folderToken,
      userNavigation,
      redirectClass,
      openedNavigation,
      addressesOf: (host) => local.get(host) ?? cached(host),
    });
    for (let round = 0; round <= CAPTURE_NET_LIMITS.maxRounds; round++) {
      const c = ctxNow();
      const d = decideRequest(details, c);
      if ("resolve" in d) {
        // Límite conocido (C9 en jav-security): esta resolución es nuestra; Chromium vuelve a resolver el nombre al
        // conectar y un DNS con rebinding puede darle otra dirección (127.0.0.1). La defensa de Jav no depende de
        // esta caché: el servidor responde 421 a un `Host` que no es el suyo y exige el `Origin` exacto del editor
        // (`server/http/access.ts`), así que un nombre ajeno que acabe en loopback no habla con Jav.
        if (round === CAPTURE_NET_LIMITS.maxRounds || local.has(d.resolve)) break;
        local.set(d.resolve, await resolve(d.resolve));
        continue;
      }
      if (!d.allow) {
        block(d.reason);
        return false;
      }
      if (kindOf(details.resourceType) === "navigation" && typeof details.id === "number") {
        const cls = documentClass(details.url, c);
        remember(details.id, typeof cls === "string" ? cls : "public");
      }
      return true;
    }
    block("other");
    return false;
  };

  const listener: CaptureNetListener = (details, callback) => {
    let answered = false;
    const answer = (allow: boolean) => {
      if (answered) return;
      answered = true;
      try {
        callback(allow ? {} : { cancel: true });
      } catch {
        log("captureNet:callbackFail");
      }
    };
    try {
      decide(details).then(answer, () => {
        log("captureNet:error");
        answer(false);
      });
    } catch {
      log("captureNet:error");
      answer(false);
    }
  };

  session.webRequest.onBeforeRequest({ urls: [...CAPTURE_NET_FILTER.urls] }, listener);

  return {
    userNavigation(url: string) {
      pendingNav = typeof url === "string" && url ? { url: stripHash(url), at: now() } : null;
    },
    setFolderToken(token: string | null) {
      folderToken = typeof token === "string" && token ? token : null;
    },
    openedNavigation(url: string, openers: readonly string[]) {
      if (typeof url !== "string" || !url) {
        pendingOpen = null;
        return;
      }
      const list = Array.isArray(openers) ? [...new Set(openers)] : [];
      pendingOpen = { nav: { url: stripHash(url), openers: list }, at: now() };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (blockTimer !== null) clearTimeout(blockTimer);
      blockTimer = null;
      try {
        session.webRequest.onBeforeRequest({ urls: [...CAPTURE_NET_FILTER.urls] }, null);
      } finally {
        installed.delete(session);
      }
    },
  };
}
