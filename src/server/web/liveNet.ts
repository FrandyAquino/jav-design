// Red del navegador de captura en vivo sobre CDP (spec 066 · D11, C6; F2-T5).
//
// Aquí navega la persona, con sus cookies: la red **no** pasa por el `fetcher` (rompería la sesión). Cada petición
// se pausa con `Fetch.enable` en modo **decidir** y sale tal cual (`Fetch.continueRequest`, sin tocarla) o se corta
// (`Fetch.failRequest {BlockedByClient}`). La decisión es la de `core/web/livePolicy.ts` (pura); aquí solo se pone
// lo que la política no sabe: qué clase tiene el documento que pide (el «initiator»), la resolución DNS (inyectada,
// con tope de tiempo y caché) y el orden de los mensajes CDP para que nada se escape antes de estar interceptado.
//
// - Auto-attach a nivel de **navegador** con `waitForDebuggerOnStart`: una pestaña nueva (⌘T, `window.open`) o un
//   service worker que despierta sin página (push, sync) nace **pausado**; `Fetch.enable` (y el auto-attach
//   recursivo de su sesión) se envían **antes** de `Runtime.runIfWaitingForDebugger`. Si `Fetch.enable` falla, el
//   destino no se reanuda nunca (y una pestaña se cierra): falla cerrado.
// - `initiator: null` solo en la navegación del marco principal que inicia la persona (barra de direcciones, la
//   apertura de la última página). Las demás llevan la clase del documento que las inicia: redirecciones (la del
//   destino anterior), navegaciones del renderer (`Page.frameRequestedNavigation`: `location =`, enlaces,
//   formularios), peticiones con `Referer` o que no son `GET`, la primera navegación de una ventana con `opener`
//   (`window.open`) y cualquier navegación de una pestaña con subtipo (prerender). Una clase que no se conoce es
//   `public`: la que menos puede pedir.
// - El registro solo recibe **códigos** (`liveNet:…`), nunca la URL ni el host: pueden llevar tokens o texto.
// - WebSocket no pasa por `Fetch`: la defensa real del servidor de Jav sigue siendo el Host y el Origin exactos
//   (`server/http/access.ts`, 421 y cierre), que no se debilitan.
import type { CaptureBlockKind } from "../../core/editorProtocol.ts";
import { decideLive, decideResolved, type LiveContext, type LiveRequest, type LiveRequestKind } from "../../core/web/livePolicy.ts";
import { type AddressClass, canonicalIp, classifyIp, hostClass } from "../../core/web/urlPolicy.ts";
import type { CdpClient, CdpParams } from "./cdp.ts";

export const LIVE_NET_LIMITS = Object.freeze({
  /** Tope de una resolución DNS: después, el nombre cuenta como no resuelto (bloqueado). */
  lookupMs: 2000,
  /** Vida y tamaño de la caché de nombres resueltos. Los fallos no se guardan. */
  dnsTtlMs: 60_000,
  dnsMaxNames: 512,
  /** `onBlock` agrupado: como mucho un aviso por este intervalo. */
  blockEveryMs: 1000,
  /** Marcos y peticiones que se recuerdan (los más antiguos se olvidan). */
  maxFrames: 4000,
  maxRequests: 2000,
  /** Lo que espera un subrecurso a que su marco confirme una navegación ya permitida (la carrera commit/petición). */
  pendingNavMs: 1000,
});

export interface LiveNet {
  /** Sesiones CDP de iframes de otro proceso ya con `Fetch.enable`, por `frameId`. */
  frameSessions(): ReadonlyMap<string, string>;
  onFrameSession(fn: (frameId: string, sessionId: string) => void): () => void;
  dispose(): void;
}

export interface LiveNetDeps {
  /** Resolución DNS inyectada (en pruebas, falsa: sin red). Devuelve las IPs del nombre. */
  lookup: (host: string) => Promise<string[]>;
  /** Aviso agrupado (≤ 1 por `blockEveryMs`); `jav` gana a `other` dentro de un mismo grupo. */
  onBlock(kind: CaptureBlockKind): void;
  /** Solo códigos fijos, nunca URLs, hosts ni texto de la página. */
  log(code: string): void;
}

/** Filtro del auto-attach: todo lo que puede pedir algo a la red. */
const ATTACH_FILTER = [{ type: "page" }, { type: "iframe" }, { type: "worker" }, { type: "service_worker" }, { type: "shared_worker" }];
/** Dentro de una sesión (pestaña, iframe, worker): sus hijos. */
const CHILD_FILTER = [{ type: "iframe" }, { type: "worker" }, { type: "service_worker" }, { type: "shared_worker" }];
const FETCH_PATTERNS = { patterns: [{ urlPattern: "*", requestStage: "Request" }] };
const WORKER_TYPES = new Set(["worker", "service_worker", "shared_worker"]);
const FRAME_TYPES = new Set(["page", "iframe"]);

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const stripHash = (u: string) => {
  const i = u.indexOf("#");
  return i === -1 ? u : u.slice(0, i);
};
const rec = (v: unknown): CdpParams => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as CdpParams) : {});

/** Cuánto puede pedir un documento de esa clase: pública < privada < loopback. Lo demás nunca es un documento válido. */
const RANK: Record<AddressClass, number> = { public: 0, linkLocal: 0, unspecified: 0, reserved: 0, private: 1, loopback: 2 };
const least = (a: AddressClass, b: AddressClass): AddressClass => (RANK[b] < RANK[a] ? b : a);

interface PendingNav {
  /** URL permitida (sin fragmento): si el marco confirma otra, su clase se calcula de nuevo. */
  url: string;
  cls: AddressClass;
  timer: ReturnType<typeof setTimeout>;
  waiters: Array<() => void>;
}

interface FrameInfo {
  parent: string | null;
  cls: AddressClass;
  committed: boolean;
  /** `Page.frameRequestedNavigation` visto y aún no consumido: la siguiente navegación la inicia el documento. */
  rendererNav: boolean;
  pending: PendingNav | null;
}

interface SessionInfo {
  type: string;
  targetId: string;
  /** Clase del `opener` (ventana de `window.open`): vale hasta la primera navegación confirmada. */
  openerClass: AddressClass | null;
  /** Pestaña con subtipo (prerender…): nunca la navega la persona. */
  untrusted: boolean;
  /** Clase de un worker (la de su script y la de quien lo creó, la menor). */
  workerClass: AddressClass;
}

export async function attachLiveNet(client: CdpClient, ctx: LiveContext, deps: LiveNetDeps): Promise<LiveNet> {
  let disposed = false;
  const sessions = new Map<string, SessionInfo>();
  const frames = new Map<string, FrameInfo>();
  const reqClass = new Map<string, AddressClass>();
  const iframeSessions = new Map<string, string>();
  const frameListeners = new Set<(frameId: string, sessionId: string) => void>();
  const unsubscribe: Array<() => void> = [];
  const attaching = new Set<Promise<void>>();

  const log = (code: string) => {
    try {
      deps.log(code);
    } catch {
      // El registro nunca para la red.
    }
  };

  // ── Avisos agrupados ──────────────────────────────────────────────────────────────────────────────────────
  let lastBlock = -Infinity;
  let queued: CaptureBlockKind | null = null;
  let blockTimer: ReturnType<typeof setTimeout> | null = null;
  const emit = (kind: CaptureBlockKind) => {
    lastBlock = Date.now();
    try {
      deps.onBlock(kind);
    } catch {
      // Un fallo del aviso no cambia la decisión.
    }
  };
  const block = (kind: CaptureBlockKind) => {
    log(`liveNet:block:${kind}`);
    if (disposed) return;
    const since = Date.now() - lastBlock;
    if (blockTimer === null && since >= LIVE_NET_LIMITS.blockEveryMs) return emit(kind);
    queued = queued === "jav" || kind === "jav" ? "jav" : "other";
    if (blockTimer !== null) return;
    blockTimer = setTimeout(() => {
      blockTimer = null;
      const k = queued;
      queued = null;
      if (k && !disposed) emit(k);
    }, Math.max(0, LIVE_NET_LIMITS.blockEveryMs - since));
    blockTimer.unref?.();
  };

  // ── DNS: tope de tiempo, caché acotada, fallo = sin direcciones (bloqueado) ─────────────────────────────────
  const dns = new Map<string, { at: number; addresses: string[] }>();
  const inflight = new Map<string, Promise<string[]>>();
  const cached = (host: string): string[] | null => {
    const hit = dns.get(host);
    if (!hit) return null;
    if (Date.now() - hit.at > LIVE_NET_LIMITS.dnsTtlMs) {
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
        log("liveNet:dnsTimeout");
        done([]);
      }, LIVE_NET_LIMITS.lookupMs);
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
            dns.set(host, { at: Date.now(), addresses });
            while (dns.size > LIVE_NET_LIMITS.dnsMaxNames) dns.delete(dns.keys().next().value!);
          } else log("liveNet:dnsEmpty");
          done(addresses);
        },
        () => {
          clearTimeout(timer);
          log("liveNet:dnsFail");
          done([]);
        },
      );
    }).finally(() => inflight.delete(host));
    inflight.set(host, p);
    return p;
  };

  // ── Clase de una URL (la del documento o worker que la carga) ───────────────────────────────────────────────
  const ownSet = (): Set<string> => {
    const out = new Set<string>();
    try {
      for (const ip of ctx.ownIps()) {
        const c = canonicalIp(ip);
        if (c) out.add(c);
      }
    } catch {
      // Sin IPs propias legibles: ninguna cuenta como loopback por ser propia (la política las bloquea igual).
    }
    return out;
  };
  const ipClass = (ip: string, own: ReadonlySet<string>): AddressClass => {
    const cls = classifyIp(ip);
    if (cls !== "public" && cls !== "private") return cls;
    const c = canonicalIp(ip);
    return c !== null && own.has(c) ? "loopback" : cls;
  };
  const addressesClass = (addresses: readonly string[]): AddressClass => {
    const own = ownSet();
    let out: AddressClass = "loopback";
    for (const a of addresses) out = least(out, canonicalIp(a) === null ? "public" : ipClass(a, own));
    return addresses.length ? out : "public";
  };
  /** `inherit` = clase del padre/opener (para `about:blank`/`about:srcdoc`). Un nombre sin caché cuenta como pública. */
  const classOfUrl = (url: string, inherit: AddressClass, addresses?: readonly string[]): AddressClass => {
    if (/^blob:/i.test(url)) return classOfUrl(url.slice(5), "public", addresses);
    if (/^about:(blank|srcdoc)([?#]|$)/i.test(url)) return inherit;
    if (!/^(https?|wss?):/i.test(url)) return "public";
    let host: string;
    try {
      host = new URL(url).hostname;
    } catch {
      return "public";
    }
    const literal = hostClass(host);
    if (literal !== null) return canonicalIp(host) === null ? literal : ipClass(host, ownSet());
    const list = addresses ?? cached(host.toLowerCase().replace(/\.+$/, ""));
    return list ? addressesClass(list) : "public";
  };
  const nameOf = (url: string): string | null => {
    const inner = /^blob:/i.test(url) ? url.slice(5) : url;
    if (!/^(https?|wss?):/i.test(inner)) return null;
    try {
      const host = new URL(inner).hostname;
      return hostClass(host) === null ? host.toLowerCase().replace(/\.+$/, "") : null;
    } catch {
      return null;
    }
  };

  // ── Marcos ──────────────────────────────────────────────────────────────────────────────────────────────────
  const settle = (f: FrameInfo) => {
    const p = f.pending;
    if (!p) return;
    f.pending = null;
    clearTimeout(p.timer);
    for (const w of p.waiters) w();
  };
  const frameOf = (frameId: string, parent: string | null, cls: AddressClass): FrameInfo => {
    let f = frames.get(frameId);
    if (!f) {
      f = { parent, cls, committed: false, rendererNav: false, pending: null };
      frames.set(frameId, f);
      while (frames.size > LIVE_NET_LIMITS.maxFrames) {
        const oldest = frames.keys().next().value!;
        settle(frames.get(oldest)!);
        frames.delete(oldest);
      }
    }
    return f;
  };
  const mainClassOf = (s: SessionInfo | undefined): AddressClass => {
    if (!s) return "public";
    if (WORKER_TYPES.has(s.type)) return s.workerClass;
    const f = frames.get(s.targetId);
    if (f?.committed) return f.cls;
    return s.openerClass ?? f?.cls ?? "public";
  };
  const parentClassOf = (f: FrameInfo | undefined, s: SessionInfo | undefined): AddressClass => {
    const parent = f?.parent ? frames.get(f.parent) : undefined;
    return parent ? parent.cls : mainClassOf(s);
  };
  /** Un subrecurso cuyo marco tiene una navegación permitida sin confirmar espera a que se confirme (con tope). */
  const settled = (frameId: string): Promise<void> => {
    const p = frames.get(frameId)?.pending;
    if (!p) return Promise.resolve();
    return new Promise<void>((r) => p.waiters.push(r));
  };
  const markPending = (frameId: string, parent: string | null, url: string, cls: AddressClass) => {
    const f = frameOf(frameId, parent, "public");
    const waiters = f.pending?.waiters ?? [];
    if (f.pending) clearTimeout(f.pending.timer);
    const timer = setTimeout(() => {
      // La navegación no se confirmó (204, descarga, cancelada): el marco conserva su clase de antes.
      if (f.pending === pending) settle(f);
    }, LIVE_NET_LIMITS.pendingNavMs);
    timer.unref?.();
    const pending: PendingNav = { url: stripHash(url), cls, timer, waiters };
    f.pending = pending;
  };

  // ── Decisión de una petición pausada ────────────────────────────────────────────────────────────────────────
  const hasReferer = (headers: unknown): boolean => Object.keys(rec(headers)).some((k) => k.toLowerCase() === "referer");

  const requestOf = async (s: SessionInfo | undefined, p: CdpParams, url: string): Promise<{ req: LiveRequest; frameId: string; main: boolean } | null> => {
    const resourceType = str(p.resourceType);
    const frameId = str(p.frameId);
    if (s && WORKER_TYPES.has(s.type)) return { req: { url, kind: "worker", initiator: s.workerClass }, frameId, main: false };
    if (resourceType !== "Document") {
      // `Fetch.requestPaused` no trae WebSocket (su defensa es el Host/Origin del servidor de Jav, D11); la rama
      // queda por si Chrome empezara a pausarlos: entonces se decidirían como `websocket`, nunca como subrecurso.
      const kind: LiveRequestKind = resourceType === "WebSocket" ? "websocket" : "subresource";
      if (frameId) await settled(frameId);
      if (disposed) return null;
      const f = frameId ? frames.get(frameId) : undefined;
      return { req: { url, kind, initiator: f ? f.cls : mainClassOf(s) }, frameId, main: false };
    }
    const f = frameId ? frames.get(frameId) : undefined;
    const main = s !== undefined && s.type === "page" && frameId === s.targetId && !f?.parent;
    if (!main) return { req: { url, kind: "navigation", initiator: parentClassOf(f, s) }, frameId, main };
    const request = rec(p.request);
    const redirected = str(p.redirectedRequestId);
    let initiator: AddressClass | null = null;
    if (redirected) initiator = reqClass.get(redirected) ?? "public";
    else if (s.untrusted || (s.openerClass !== null && !f?.committed)) initiator = mainClassOf(s);
    else if (f?.rendererNav || hasReferer(request.headers) || (str(request.method) || "GET").toUpperCase() !== "GET") initiator = mainClassOf(s);
    if (f) f.rendererNav = false;
    return { req: { url, kind: "navigation", initiator }, frameId, main };
  };

  const fail = (sid: string, requestId: string) => client.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, sid).catch(() => {});

  const onPaused = async (p: CdpParams, sid: string | undefined) => {
    if (disposed || !sid) return;
    const requestId = str(p.requestId);
    if (!requestId) return;
    try {
      const url = str(rec(p.request).url);
      const s = sessions.get(sid);
      const built = await requestOf(s, p, url);
      if (!built || disposed) return;
      const { req, frameId, main } = built;
      let decision = decideLive(req, ctx);
      let addresses: string[] | undefined;
      if ("resolve" in decision) {
        addresses = await resolve(decision.resolve);
        if (disposed) return;
        decision = decideResolved(req, addresses, ctx);
      }
      if (!decision.allow) {
        await fail(sid, requestId);
        return block(decision.reason);
      }
      if (str(p.resourceType) === "Document" && !WORKER_TYPES.has(s?.type ?? "")) {
        const cls = classOfUrl(url, req.initiator ?? "public", addresses);
        reqClass.set(requestId, cls);
        while (reqClass.size > LIVE_NET_LIMITS.maxRequests) reqClass.delete(reqClass.keys().next().value!);
        if (frameId) markPending(frameId, main ? null : (frames.get(frameId)?.parent ?? null), url, cls);
      }
      await client.send("Fetch.continueRequest", { requestId }, sid).catch(() => {});
    } catch {
      // Cualquier sorpresa corta la petición: falla cerrado.
      log("liveNet:error");
      await fail(sid, requestId);
    }
  };

  // ── Eventos de marcos ───────────────────────────────────────────────────────────────────────────────────────
  const onFrameNavigated = (p: CdpParams, sid: string | undefined) => {
    if (disposed || !sid) return;
    const frame = rec(p.frame);
    const frameId = str(frame.id);
    if (!frameId) return;
    const s = sessions.get(sid);
    const parentId = str(frame.parentId) || null;
    const f = frameOf(frameId, parentId, "public");
    if (parentId) f.parent = parentId;
    const url = str(frame.url);
    const inherit = parentId ? parentClassOf(f, s) : (s?.openerClass ?? f.cls);
    f.cls = f.pending && f.pending.url === stripHash(url) ? f.pending.cls : classOfUrl(url, inherit);
    f.committed = true;
    f.rendererNav = false;
    settle(f);
    if (s && s.type === "page" && !parentId) mainSchemeGuard(sid, url);
  };

  /** El marco principal en un esquema que no es red (`file:`, `data:`…): vuelve a `about:blank` con un aviso. */
  const mainSchemeGuard = (sid: string, url: string) => {
    if (/^https?:/i.test(url) || /^about:blank([?#]|$)/i.test(url)) return;
    // La página de error de Chrome tras un bloqueo (ya avisado) no tiene contenido de la página.
    if (/^chrome-error:/i.test(url)) return;
    const newTab = /^(chrome:\/\/(newtab|new-tab-page)\/?|chrome-search:)/i.test(url);
    void client.send("Page.navigate", { url: "about:blank" }, sid).catch(() => {});
    if (newTab) return log("liveNet:newTab");
    log("liveNet:scheme");
    block("other");
  };

  const onFrameAttached = (p: CdpParams) => {
    if (disposed) return;
    const frameId = str(p.frameId);
    const parent = str(p.parentFrameId);
    if (!frameId || !parent) return;
    const f = frameOf(frameId, parent, frames.get(parent)?.cls ?? "public");
    f.parent = parent;
  };
  const onFrameDetached = (p: CdpParams) => {
    const frameId = str(p.frameId);
    // `swap`: el marco pasa a otro proceso (iframe de otro origen) y sigue vivo.
    if (!frameId || str(p.reason) === "swap") return;
    const f = frames.get(frameId);
    if (f) settle(f);
    frames.delete(frameId);
  };
  const onRequestedNavigation = (p: CdpParams) => {
    const f = frames.get(str(p.frameId));
    if (f) f.rendererNav = true;
  };

  // ── Destinos que se adjuntan ────────────────────────────────────────────────────────────────────────────────
  const attach = async (p: CdpParams, parentSid: string | undefined) => {
    const sid = str(p.sessionId);
    const info = rec(p.targetInfo);
    const type = str(info.type);
    const targetId = str(info.targetId);
    if (!sid || !targetId) return;
    const parent = parentSid ? sessions.get(parentSid) : undefined;
    const openerId = str(info.openerFrameId) || str(info.openerId);
    const s: SessionInfo = {
      type,
      targetId,
      openerClass: type === "page" && openerId ? (frames.get(openerId)?.cls ?? "public") : null,
      untrusted: type === "page" && str(info.subtype) !== "",
      workerClass: "public",
    };
    if (WORKER_TYPES.has(type)) {
      // El worker está pausado: su script se resuelve aquí si es un nombre (caché fría tras un push o un sync).
      const url = str(info.url);
      const name = nameOf(url);
      const addresses = name ? await resolve(name) : undefined;
      const own = classOfUrl(url, parent ? mainClassOf(parent) : "public", addresses);
      s.workerClass = parent ? least(own, mainClassOf(parent)) : own;
    }
    if (disposed) return;
    sessions.set(sid, s);
    if (FRAME_TYPES.has(type)) frameOf(targetId, null, s.openerClass ?? (parent ? mainClassOf(parent) : "public"));

    try {
      await client.send("Fetch.enable", FETCH_PATTERNS, sid);
    } catch {
      // Sin intercepción no se reanuda nunca. Una pestaña se cierra; un worker o un iframe quedan pausados.
      log("liveNet:fetchEnable");
      if (type === "page") await client.send("Target.closeTarget", { targetId }).catch(() => {});
      return;
    }
    if (FRAME_TYPES.has(type)) await client.send("Page.enable", {}, sid).catch(() => log("liveNet:pageEnable"));
    await client
      .send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: CHILD_FILTER }, sid)
      .catch(() => log("liveNet:autoAttach"));
    if (disposed) return;
    if (type === "iframe") {
      iframeSessions.set(targetId, sid);
      for (const fn of [...frameListeners]) {
        try {
          fn(targetId, sid);
        } catch {
          // Un oyente que falla no para la red.
        }
      }
    }
    await client.send("Runtime.runIfWaitingForDebugger", {}, sid).catch(() => {});
  };

  const onAttached = (p: CdpParams, parentSid: string | undefined) => {
    if (disposed) return;
    const job = attach(p, parentSid).catch(() => log("liveNet:attach"));
    attaching.add(job);
    void job.finally(() => attaching.delete(job));
  };
  const onDetached = (p: CdpParams) => {
    const sid = str(p.sessionId);
    const s = sessions.get(sid);
    if (!s) return;
    sessions.delete(sid);
    if (s.type === "iframe" && iframeSessions.get(s.targetId) === sid) iframeSessions.delete(s.targetId);
    if (s.type === "page") {
      const f = frames.get(s.targetId);
      if (f) settle(f);
      frames.delete(s.targetId);
    }
  };

  unsubscribe.push(
    client.on("Fetch.requestPaused", (p, sid) => void onPaused(p, sid)),
    client.on("Target.attachedToTarget", onAttached),
    client.on("Target.detachedFromTarget", onDetached),
    client.on("Page.frameNavigated", onFrameNavigated),
    client.on("Page.frameAttached", onFrameAttached),
    client.on("Page.frameDetached", onFrameDetached),
    client.on("Page.frameRequestedNavigation", onRequestedNavigation),
  );

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const off of unsubscribe) off();
    if (blockTimer !== null) clearTimeout(blockTimer);
    blockTimer = null;
    for (const f of frames.values()) settle(f);
    frames.clear();
    sessions.clear();
    reqClass.clear();
    iframeSessions.clear();
    frameListeners.clear();
    dns.clear();
  };

  try {
    await client.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: ATTACH_FILTER });
    // Chrome anuncia los destinos que ya existían antes de responder: se espera a que tengan su `Fetch.enable`.
    await Promise.allSettled([...attaching]);
  } catch (e) {
    dispose();
    throw e;
  }

  return {
    frameSessions: () => new Map(iframeSessions),
    onFrameSession(fn) {
      frameListeners.add(fn);
      return () => frameListeners.delete(fn);
    },
    dispose,
  };
}
