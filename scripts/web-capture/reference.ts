/**
 * Captura de referencia de un fixture (spec 066 · F0-T3, D14). Una pestaña de Chrome aislada con el mismo
 * lanzador que el importador (`launchChrome`: headless, CDP por pipe, perfil temporal 0700 que se borra siempre,
 * todo el tráfico, loopback incluido, al sumidero de proxy y DNS anulado), el binario de `scripts/benchmark/chrome.ts` (nunca el perfil de
 * la persona), el mismo viewport y agente de usuario que el dispositivo del manifiesto y `Page.captureScreenshot`
 * con recorte. Devuelve también las cajas de las regiones `data-capture-region`, en coordenadas de página y
 * relativas al recorte, y los errores de JS de la página (una corrida con errores no cuenta como aprobada).
 *
 * Scroll y elementos fijos (decisión de F0, medida con `estado-vivo`, que hace `scrollTo(0, 500)`): la referencia de
 * **página entera** (`clip: "page"` o una caja) representa el documento con el scroll de página en (0, 0), es decir,
 * con `position: fixed`, la capa superior (`<dialog>` modal, popover) y su `::backdrop` donde se ven sin scroll. Es lo
 * que produce el importador: v1 llama a `window.scrollTo(0, 0)` antes de medir (`extract.ts`) y v2 debe dar el mismo
 * resultado con o sin scroll previo (criterio de aceptación de la fase 1). Si se capturara en el scroll del fixture,
 * `Page.captureScreenshot` con `captureBeyondViewport` pinta lo fijo y el `::backdrop` relativos a ese scroll (en
 * `estado-vivo`, el fondo cubre y = 500…1400 y el diálogo cae en y = 869) mientras Jav los coloca en y = 0…900 y
 * y = 369: las regiones `dialogo`/`sombra`/`popover` puntuarían por el desplazamiento y no por la fidelidad. Por eso,
 * tras el estado vivo, se vuelve a (0, 0) con `scrollTo` desde el mundo aislado (el scroll interno de los contenedores
 * no cambia), se mide y se captura en ese mismo sistema de coordenadas; `fixtureScroll` guarda el scroll que dejó el
 * fixture. «Lo visible» (`clip: "viewport"`, fase 2) conserva el scroll del fixture: ahí lo fijo sí se ve donde la
 * persona lo ve en ese scroll.
 *
 * Red: como en el importador, cada petición se pausa (`Fetch.requestPaused`). Solo GET/HEAD al origen exacto del
 * servidor de fixtures se cargan, desde este proceso y a 127.0.0.1, y se entregan con `Fetch.fulfillRequest`; todo
 * lo demás se bloquea y se cuenta en `blocked`.
 *
 * Solo herramientas de desarrollo; nada de aquí entra en el producto.
 */
import { request as httpRequest } from "node:http";
import { WEB_DEVICES, type WebDevice, webUserAgent } from "../../src/core/web/devices.ts";
import { WEB_LIMITS } from "../../src/core/web/webTree.ts";
import { type CdpClient, type CdpParams, createCdp } from "../../src/server/web/cdp.ts";
import { type ChromeProcess, launchChrome } from "../../src/server/web/chrome.ts";
import { findChrome } from "../benchmark/chrome.ts";
import { FIXTURE_HOST, type FixtureServer } from "./fixtureServer.ts";

export interface ReferenceBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ReferenceRegion {
  /** Valor de `data-capture-region`. */
  name: string;
  /** Caja en px de página (como `WebBox` del árbol). */
  page: ReferenceBox;
  /** Caja relativa al recorte de la captura (lo que usa la puntuación por región). */
  clip: ReferenceBox;
}

export type ReferenceClip = "page" | "viewport" | ReferenceBox;

export interface ReferenceOptions {
  server: FixtureServer;
  fixture: { file: string; device: WebDevice; query?: string };
  /** `page` (por defecto): ancho del viewport × alto de la página, hasta `WEB_LIMITS.maxPageHeight`. */
  clip?: ReferenceClip;
  chromePath?: string;
  tmpRoot?: string;
  /** Espera tras `load` y `document.fonts.ready`, como el reposo del importador (800 ms). */
  settleMs?: number;
  navMs?: number;
  /** Espera máxima a `data-capture-ready="1"`; sin la marca, la captura falla (corrida incompleta). */
  readyMs?: number;
  /**
   * Scroll de página al capturar. Por defecto `origin` (0, 0) para página entera y `fixture` (el que dejó el fixture)
   * para `viewport`; ver la nota de la cabecera. Explícito solo para medir la diferencia.
   */
  pageScroll?: "origin" | "fixture";
  signal?: AbortSignal;
}

export interface ReferenceCapture {
  url: string;
  device: WebDevice;
  viewport: { width: number; height: number };
  /** Tamaño de la página medido tras el reposo y scroll con el que se midió y capturó. */
  page: { width: number; height: number; scrollX: number; scrollY: number };
  /** Scroll de página que dejó el estado vivo del fixture (antes de volver a (0, 0) en página entera). */
  fixtureScroll: { x: number; y: number };
  /** Scroll usado para la captura (ver la cabecera). */
  pageScroll: "origin" | "fixture";
  /** Caras de `document.fonts` con su estado al capturar (todas deben estar `loaded`). */
  fonts: { family: string; status: string }[];
  clip: ReferenceBox;
  png: Uint8Array;
  regions: ReferenceRegion[];
  /** Excepciones y `console.error` de la página (recortados). */
  jsErrors: string[];
  /** Peticiones de la página que no iban al servidor de fixtures (bloqueadas). */
  blocked: number;
  chromeVersion: string;
  ms: { launch: number; load: number; settle: number; screenshot: number; total: number };
}

export const REFERENCE_LIMITS = {
  /** Mensajes CDP: una captura de página entera en base64 pasa de los 16 MB del importador. */
  maxMessage: 96 * 1024 * 1024,
  launchMs: 10_000,
  navMs: 20_000,
  settleMs: 800,
  readyMs: 5000,
  readyPollMs: 50,
  evalMs: 5000,
  maxRegions: 64,
  maxFonts: 16,
  maxRegionName: 80,
  maxErrors: 20,
  maxErrorChars: 300,
  /** Respuesta del servidor de fixtures entregada a Chrome. */
  maxBody: 16 * 1024 * 1024,
  fetchMs: 10_000,
} as const;

interface Loaded {
  status: number;
  headers: { name: string; value: string }[];
  body: Buffer;
}

/** Carga una ruta del servidor de fixtures desde este proceso (127.0.0.1, sin proxy ni redirecciones). */
function loadFixture(port: number, path: string, method: "GET" | "HEAD"): Promise<Loaded> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: FIXTURE_HOST, port, path, method, headers: { host: `${FIXTURE_HOST}:${port}` }, timeout: REFERENCE_LIMITS.fetchMs }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => {
        size += c.byteLength;
        if (size > REFERENCE_LIMITS.maxBody) req.destroy(new Error("respuesta demasiado grande"));
        else chunks.push(c);
      });
      res.on("end", () => {
        const headers: { name: string; value: string }[] = [];
        for (const name of ["content-type", "cache-control"]) {
          const value = res.headers[name];
          if (typeof value === "string") headers.push({ name, value });
        }
        resolve({ status: res.statusCode ?? 502, headers, body: Buffer.concat(chunks) });
      });
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("tiempo agotado")));
    req.on("error", reject);
    req.end();
  });
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const rec = (v: unknown): CdpParams => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as CdpParams) : {});
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`referencia: ${what} tardó más de ${ms} ms`)), ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

/**
 * Medida en el mundo aislado: no comparte prototipos con la página y no la muta. Autocontenida (se envía como
 * texto). Coordenadas de página = caja del viewport + desplazamiento.
 */
const MEASURE = `(() => {
  const sx = window.scrollX, sy = window.scrollY;
  const de = document.documentElement, b = document.body;
  const w = Math.max(de.scrollWidth, b ? b.scrollWidth : 0, de.clientWidth);
  const h = Math.max(de.scrollHeight, b ? b.scrollHeight : 0, de.clientHeight);
  const regions = [];
  for (const el of document.querySelectorAll("[data-capture-region]")) {
    if (regions.length >= ${REFERENCE_LIMITS.maxRegions}) break;
    const r = el.getBoundingClientRect();
    regions.push({ name: String(el.getAttribute("data-capture-region") || "").slice(0, ${REFERENCE_LIMITS.maxRegionName}), x: r.left + sx, y: r.top + sy, width: r.width, height: r.height });
  }
  const fonts = [];
  for (const face of document.fonts) {
    if (fonts.length >= ${REFERENCE_LIMITS.maxFonts}) break;
    fonts.push({ family: String(face.family).replace(/^["']|["']$/g, "").slice(0, ${REFERENCE_LIMITS.maxRegionName}), status: String(face.status) });
  }
  return JSON.stringify({ w, h, sx, sy, regions, fonts });
})()`;

const SCROLL = `JSON.stringify({ x: window.scrollX, y: window.scrollY })`;

/** Vuelve al origen sin animación (aunque la página pida `scroll-behavior: smooth`) y espera dos fotogramas. */
const TO_ORIGIN = `new Promise((r) => {
  window.scrollTo({ left: 0, top: 0, behavior: "instant" });
  requestAnimationFrame(() => requestAnimationFrame(() => r(window.scrollX === 0 && window.scrollY === 0)));
})`;

/** Cada fixture pone `data-capture-ready="1"` en `<html>` cuando aplicó su estado vivo (F0-T1). */
const READY = `document.documentElement.getAttribute("data-capture-ready") === "1"`;

const SETTLE = `document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))`;

function clipOf(clip: ReferenceClip, viewport: { width: number; height: number }, page: { width: number; height: number }): ReferenceBox {
  if (clip === "viewport") return { x: 0, y: 0, width: viewport.width, height: viewport.height };
  if (clip === "page") return { x: 0, y: 0, width: viewport.width, height: Math.min(Math.max(1, Math.ceil(page.height)), WEB_LIMITS.maxPageHeight) };
  const ok = [clip.x, clip.y, clip.width, clip.height].every((v) => Number.isFinite(v)) && clip.width > 0 && clip.height > 0;
  if (!ok) throw new Error("referencia: recorte no válido");
  return { x: clip.x, y: clip.y, width: Math.min(clip.width, 16_384), height: Math.min(clip.height, WEB_LIMITS.maxPageHeight) };
}

export async function captureReference(options: ReferenceOptions): Promise<ReferenceCapture> {
  const { server, fixture } = options;
  const spec = WEB_DEVICES[fixture.device];
  if (!spec) throw new Error(`dispositivo desconocido: ${String(fixture.device)}`);
  const url = server.url(fixture.file, fixture.query);
  // Solo el servidor de fixtures: nunca otra URL (y Chrome manda lo demás al sumidero).
  if (!url.startsWith(`${server.origin}/`)) throw new Error("referencia: la URL no es del servidor de fixtures");
  const chromePath = options.chromePath ?? findChrome();
  const viewport = { width: spec.width, height: spec.height };
  const navMs = options.navMs ?? REFERENCE_LIMITS.navMs;
  const settleMs = options.settleMs ?? REFERENCE_LIMITS.settleMs;

  const t0 = performance.now();
  let chrome: ChromeProcess | null = null;
  let cdp: CdpClient | null = null;
  const onAbort = () => {
    cdp?.close();
    void chrome?.kill();
  };
  options.signal?.throwIfAborted();
  options.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    chrome = await within(launchChrome({ chromePath, size: viewport, ...(options.tmpRoot ? { tmpRoot: options.tmpRoot } : {}) }), REFERENCE_LIMITS.launchMs, "el arranque");
    const client = createCdp(chrome.input, chrome.output, { maxMessage: REFERENCE_LIMITS.maxMessage });
    cdp = client;
    const send = (method: string, params: CdpParams = {}, sessionId?: string) => client.send(method, params, sessionId);

    const version = await within(send("Browser.getVersion"), REFERENCE_LIMITS.launchMs, "Browser.getVersion");
    const chromeVersion = /\/([\d.]+)/.exec(str(version.product))?.[1] ?? "";
    await send("Browser.setDownloadBehavior", { behavior: "deny" });
    let targetId = "";
    const deadline = Date.now() + REFERENCE_LIMITS.launchMs;
    while (!targetId) {
      const list = await send("Target.getTargets");
      const infos = Array.isArray(list.targetInfos) ? list.targetInfos : [];
      targetId = str(rec(infos.find((t) => rec(t).type === "page")).targetId);
      if (targetId) break;
      if (Date.now() > deadline) throw new Error("referencia: Chrome no abrió ninguna pestaña");
      await delay(50);
    }
    const sessionId = str((await send("Target.attachToTarget", { targetId, flatten: true })).sessionId);
    if (!sessionId) throw new Error("referencia: no se pudo adjuntar la pestaña");
    const launched = performance.now();

    const jsErrors: string[] = [];
    const pushError = (text: string) => {
      if (jsErrors.length < REFERENCE_LIMITS.maxErrors) jsErrors.push(text.slice(0, REFERENCE_LIMITS.maxErrorChars));
    };
    client.on("Runtime.exceptionThrown", (p, sid) => {
      if (sid !== sessionId) return;
      const d = rec(p.exceptionDetails);
      pushError(str(rec(d.exception).description) || str(d.text) || "excepción");
    });
    client.on("Runtime.consoleAPICalled", (p, sid) => {
      if (sid !== sessionId || p.type !== "error") return;
      const args = Array.isArray(p.args) ? p.args : [];
      pushError(args.map((a) => str(rec(a).value) || str(rec(a).description)).join(" ") || "console.error");
    });
    client.on("Page.javascriptDialogOpening", (_p, sid) => {
      if (sid === sessionId) client.send("Page.handleJavaScriptDialog", { accept: false }, sessionId).catch(() => {});
    });
    let blocked = 0;
    client.on("Fetch.requestPaused", (p, sid) => {
      if (sid !== sessionId) return;
      const requestId = str(p.requestId);
      if (!requestId) return;
      const r = rec(p.request);
      const method = str(r.method).toUpperCase();
      let target: URL | null = null;
      try {
        target = new URL(str(r.url));
      } catch {
        target = null;
      }
      const fail = () => client.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, sessionId).catch(() => {});
      if (!target || target.origin !== server.origin || (method !== "GET" && method !== "HEAD")) {
        blocked += 1;
        return void fail();
      }
      void loadFixture(server.port, `${target.pathname}${target.search}`, method)
        .then((res) =>
          client.send(
            "Fetch.fulfillRequest",
            { requestId, responseCode: res.status, responseHeaders: res.headers, body: res.body.toString("base64") },
            sessionId,
          ),
        )
        .catch(fail);
    });

    let loaded!: () => void;
    const loadFired = new Promise<void>((r) => (loaded = r));
    client.on("Page.loadEventFired", (_p, sid) => {
      if (sid === sessionId) loaded();
    });

    await send("Page.enable", {}, sessionId);
    await send("Runtime.enable", {}, sessionId);
    await send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] }, sessionId);
    const frames = await send("Page.getFrameTree", {}, sessionId);
    const frameId = str(rec(rec(frames.frameTree).frame).id);
    // Igual que el importador: escala 1, mismo alto de ventana (100vh y `fixed` como en el dispositivo) y mismo UA.
    await send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: spec.mobile }, sessionId);
    await send("Emulation.setUserAgentOverride", { userAgent: webUserAgent(spec.userAgent, chromeVersion), acceptLanguage: "es-ES,es;q=0.9,en;q=0.8" }, sessionId);

    const nav = await within(send("Page.navigate", { url }, sessionId), navMs, "la navegación");
    if (str(nav.errorText)) throw new Error(`referencia: no cargó ${fixture.file} (${str(nav.errorText).slice(0, 80)})`);
    await within(loadFired, navMs, "el evento load");
    const loadDone = performance.now();

    const world = await send("Page.createIsolatedWorld", { frameId, worldName: "jav-reference", grantUniveralAccess: false }, sessionId);
    const contextId = num(world.executionContextId);
    if (!contextId) throw new Error("referencia: sin mundo aislado");
    const evaluate = async (expression: string, awaitPromise: boolean): Promise<unknown> => {
      const out = await within(
        send("Runtime.evaluate", { expression, contextId, returnByValue: true, awaitPromise, timeout: REFERENCE_LIMITS.evalMs, silent: true }, sessionId),
        REFERENCE_LIMITS.evalMs + 1000,
        "la evaluación",
      );
      if (out.exceptionDetails) throw new Error("referencia: la medida lanzó una excepción");
      return rec(out.result).value;
    };
    const readyDeadline = Date.now() + (options.readyMs ?? REFERENCE_LIMITS.readyMs);
    while ((await evaluate(READY, false)) !== true) {
      if (Date.now() > readyDeadline) throw new Error(`referencia: ${fixture.file} no marcó data-capture-ready`);
      await delay(REFERENCE_LIMITS.readyPollMs);
    }
    await evaluate(SETTLE, true);
    await delay(settleMs);
    const left = rec(JSON.parse(str(await evaluate(SCROLL, false)) || "{}"));
    const fixtureScroll = { x: num(left.x), y: num(left.y) };
    const pageScroll = options.pageScroll ?? (options.clip === "viewport" ? "fixture" : "origin");
    if (pageScroll === "origin" && (fixtureScroll.x !== 0 || fixtureScroll.y !== 0)) {
      if ((await evaluate(TO_ORIGIN, true)) !== true) throw new Error(`referencia: ${fixture.file} no volvió al scroll (0, 0)`);
    }
    const measured = rec(JSON.parse(str(await evaluate(MEASURE, false)) || "{}"));
    const settled = performance.now();

    const page = { width: num(measured.w), height: num(measured.h), scrollX: num(measured.sx), scrollY: num(measured.sy) };
    if (pageScroll === "origin" && (page.scrollX !== 0 || page.scrollY !== 0)) throw new Error("referencia: el scroll cambió antes de medir");
    const fonts = (Array.isArray(measured.fonts) ? measured.fonts : []).map((f) => ({ family: str(rec(f).family), status: str(rec(f).status) }));
    // Nunca se compara con la fuente de reserva: una cara declarada que no cargó deja la corrida incompleta.
    const unloaded = fonts.filter((f) => f.status !== "loaded");
    if (unloaded.length) throw new Error(`referencia: fuente sin cargar (${unloaded.map((f) => `${f.family}: ${f.status}`).join(", ").slice(0, 120)})`);
    const clip = clipOf(options.clip ?? "page", viewport, page);
    const shot = await within(
      send(
        "Page.captureScreenshot",
        { format: "png", clip: { ...clip, scale: 1 }, captureBeyondViewport: options.clip !== "viewport", fromSurface: true },
        sessionId,
      ),
      REFERENCE_LIMITS.evalMs * 4,
      "la captura",
    );
    const data = str(shot.data);
    if (!data) throw new Error("referencia: captura vacía");
    const png = new Uint8Array(Buffer.from(data, "base64"));
    const shotDone = performance.now();

    const regions: ReferenceRegion[] = (Array.isArray(measured.regions) ? measured.regions : []).map((r) => {
      const o = rec(r);
      const box = { x: num(o.x), y: num(o.y), width: num(o.width), height: num(o.height) };
      return { name: str(o.name), page: box, clip: { ...box, x: box.x - clip.x, y: box.y - clip.y } };
    });

    const round = (v: number) => Math.round(v * 10) / 10;
    return {
      url,
      device: fixture.device,
      viewport,
      page,
      fixtureScroll,
      pageScroll,
      fonts,
      clip,
      png,
      regions,
      jsErrors,
      blocked,
      chromeVersion,
      ms: {
        launch: round(launched - t0),
        load: round(loadDone - launched),
        settle: round(settled - loadDone),
        screenshot: round(shotDone - settled),
        total: round(shotDone - t0),
      },
    };
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
    cdp?.close();
    await chrome?.kill().catch(() => {});
  }
}
