// Orquestador de una importación de web (spec 025 · D1, D5, D6, D7, S5, S7, S8). Una a la vez en todo el
// servidor; reloj total de 45 s; cada petición del navegador se pausa (`Fetch.requestPaused`), la decide la
// política, la carga el servidor (`fetcher`) y se entrega con `Fetch.fulfillRequest`. Pase lo que pase (éxito,
// error, cancelación, tiempo agotado o apagado), el `finally` mata el grupo de procesos y borra el perfil.
import { type WebImportStep } from "../../core/editorProtocol.ts";
import { oneLine } from "../../core/model/text.ts";
import { CUSTOM_WEB_HEIGHT, MAX_WEB_WIDTH, MIN_WEB_WIDTH, WEB_DEVICES, webUserAgent } from "../../core/web/devices.ts";
import { type WebUrlProblem, WebUrlError, webUrlMessage } from "../../core/web/urlPolicy.ts";
import { WEB_LIMITS } from "../../core/web/webTree.ts";
import { type CdpClient, type CdpParams, CdpClosedError, createCdp } from "./cdp.ts";
import { type ChromeProcess, CHROME_MISSING_MESSAGE, type LaunchOptions, findChrome, launchChrome } from "./chrome.ts";
import { eagerExpression, extractExpression, probeExpression, type SelectorProbe } from "./extract.ts";
import { type FetchBlockReason, createFetchBudget, createFetcher } from "./fetcher.ts";
import { type FaceSource, FONT_CAPTURE_LIMITS, resolveFonts } from "./fonts.ts";
import type { NetPolicy, PageState } from "./netPolicy.ts";
import {
  type CapturedImage,
  type WebCapture,
  type WebCaptureRequest,
  type WebImportCode,
  WEB_IMPORT_TIMEOUT_MS,
  WebImportError,
  type WebImporter,
} from "./types.ts";

const MB = 1024 * 1024;

export const IMPORTER_LIMITS = {
  totalMs: WEB_IMPORT_TIMEOUT_MS,
  launchMs: 10_000,
  navMs: 20_000,
  idleMs: 800,
  settleMs: 5000,
  selectorMs: 5000,
  selectorPollMs: 200,
  extractMs: 5000,
  /** Cuánto espera una importación nueva a que termine de limpiarse la anterior ya cancelada. */
  cancelWaitMs: 5000,
  /** Bytes de imágenes guardadas en memoria (respuestas `Image` y `data:` decodificadas). */
  maxImageBytes: 12 * MB,
  /** Una imagen `data:` decodificada. */
  maxDataImage: 3 * MB,
} as const;

export type ImporterLimits = { -readonly [K in keyof typeof IMPORTER_LIMITS]: number };

export const WEB_BUSY_ERROR = "Ya hay una importación de web en curso; espera a que termine.";

export interface WebImporterOptions {
  policy: NetPolicy;
  /** `CHROME_PATH` del entorno del servidor (main.ts); nunca de un parámetro. */
  chromePath?: string;
  /** Inyectable en pruebas. Por defecto `findChrome` con `CHROME_PATH` + rutas conocidas. */
  findChrome?: () => string | null;
  /** Carpeta de los perfiles temporales (`jav-web-*`). */
  tmpRoot?: string;
  limits?: Partial<ImporterLimits>;
  launch?: (options: LaunchOptions) => Promise<ChromeProcess>;
}

const HTML_TYPES = new Set(["text/html", "application/xhtml+xml"]);

const err = (code: WebImportCode, message: string) => new WebImportError(code, message);
const crashed = () => err("crashed", "el navegador se cerró inesperadamente");
const tooComplex = () => err("tooComplex", "la página es demasiado compleja para importarla");

/** Motivo de fallo del documento principal (o de su cadena de redirecciones). */
function documentError(reason: FetchBlockReason, url: string, redirects: number): WebImportError | null {
  switch (reason) {
    case "aborted":
      return null;
    case "redirects":
      return err("redirect", "la página redirige demasiadas veces");
    case "dns": {
      let host = "";
      try {
        host = new URL(url).hostname;
      } catch {
        /* sin host */
      }
      return err("dns", `no se encontró el servidor «${oneLine(host, 253)}»`);
    }
    case "refused":
    case "network":
    case "pin":
      return err("refused", "no responde nada en esa dirección (¿está arrancado tu servidor?)");
    case "tls":
      return err("tls", "el certificado HTTPS de la página no es válido");
    case "timeout":
      return err("navTimeout", "la página tardó más de 10 s en responder");
    case "tooBig":
    case "budget":
      return err("tooBig", "la página pesa más de 5 MB");
    case "encoding":
      return err("notHtml", "esa dirección no es una página HTML");
    default:
      // Bloqueo de la política: en la primera petición es un problema de la URL; después, de una redirección.
      if (redirects === 0 && isUrlProblem(reason)) return err("url", webUrlMessage(reason));
      return err("redirect", "la página redirige a una dirección no permitida");
  }
}

const URL_PROBLEMS = new Set<string>([
  "empty", "invalid", "tooLong", "scheme", "credentials", "port", "badPort", "javPort", "unspecified", "private", "forbidden", "escalation",
]);
const isUrlProblem = (r: string): r is WebUrlProblem => URL_PROBLEMS.has(r);

const stripHash = (u: string) => {
  const i = u.indexOf("#");
  return i === -1 ? u : u.slice(0, i);
};

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const rec = (v: unknown): CdpParams => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as CdpParams) : {});

function deviceOf(req: WebCaptureRequest): { width: number; height: number; mobile: boolean; ua: "desktop" | "mobile" } {
  if (typeof req.width === "number" && Number.isFinite(req.width)) {
    const width = Math.round(Math.min(MAX_WEB_WIDTH, Math.max(MIN_WEB_WIDTH, req.width)));
    return { width, height: CUSTOM_WEB_HEIGHT, mobile: false, ua: "desktop" };
  }
  const d = WEB_DEVICES[req.device] ?? WEB_DEVICES.desktop;
  return { width: d.width, height: d.height, mobile: d.mobile, ua: d.userAgent };
}

/** `data:image/…;base64,…` decodificada, o null si no es una imagen o pasa del tope. */
function decodeDataImage(url: string, max: number): CapturedImage | null {
  const m = /^data:(image\/[a-z0-9.+-]{1,40});base64,([A-Za-z0-9+/=\s]*)$/i.exec(url);
  if (!m) return null;
  const b64 = m[2]!.replace(/\s+/g, "");
  if (Math.floor((b64.length * 3) / 4) > max + 3) return null;
  const bytes = Buffer.from(b64, "base64");
  if (bytes.length === 0 || bytes.length > max) return null;
  return { bytes: new Uint8Array(bytes), contentType: m[1]!.toLowerCase() };
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function createWebImporter(options: WebImporterOptions): WebImporter {
  const limits: ImporterLimits = { ...IMPORTER_LIMITS, ...options.limits };
  const locate =
    options.findChrome ??
    (() =>
      findChrome(
        {
          CHROME_PATH: options.chromePath,
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          ProgramFiles: process.env.ProgramFiles,
          "ProgramFiles(x86)": process.env["ProgramFiles(x86)"],
          LOCALAPPDATA: process.env.LOCALAPPDATA,
        },
        process.platform,
      ));
  const launch = options.launch ?? launchChrome;
  let running = false;
  let disposed = false;
  let current: { done: Promise<unknown>; abort: (e: WebImportError) => void; aborted: () => boolean; idle: Promise<void> } | null = null;

  /**
   * Si la importación en curso ya está abortada (cancelada o fuera de tiempo) y solo le queda limpiar, espera
   * (≤ `cancelWaitMs`) a que suelte el candado. true si quedó libre; nunca hay dos Chrome ni dos perfiles a la vez.
   */
  async function waitForAborted(): Promise<boolean> {
    const job = current;
    if (!job || !job.aborted()) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((r) => (timer = setTimeout(r, limits.cancelWaitMs)));
    await Promise.race([job.idle, timeout]).finally(() => clearTimeout(timer));
    return !running && !disposed;
  }

  async function run(
    req: WebCaptureRequest,
    hooks: { onStep?: (s: WebImportStep) => void; signal?: AbortSignal },
    ctrl: AbortController,
    aborted: Promise<never>,
    abortWith: (e: WebImportError) => void,
  ): Promise<WebCapture> {
    const guard = <T>(p: Promise<T>): Promise<T> => Promise.race([p, aborted]);
    const within = <T>(p: Promise<T>, ms: number, onTimeout: () => WebImportError): Promise<T> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const t = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(onTimeout()), ms);
      });
      return guard(Promise.race([p, t])).finally(() => clearTimeout(timer));
    };
    const step = (s: WebImportStep) => {
      try {
        hooks.onStep?.(s);
      } catch {
        /* un oyente roto no para la importación */
      }
    };

    let session;
    try {
      session = await guard(options.policy.checkTarget(req.url));
    } catch (e) {
      if (e instanceof WebUrlError) throw err("url", webUrlMessage(e.problem));
      throw e;
    }
    const chromePath = locate();
    if (!chromePath) throw err("chromeMissing", CHROME_MISSING_MESSAGE);

    const device = deviceOf(req);
    const selector = typeof req.selector === "string" && req.selector.trim() ? req.selector.trim() : null;
    const shownSelector = selector ? oneLine(selector, 40) : "";

    let chrome: ChromeProcess | null = null;
    let cdp: CdpClient | null = null;
    let finished = false;
    let launching: Promise<ChromeProcess> | null = null;
    try {
      step("launch");
      launching = launch({ chromePath, size: { width: device.width, height: device.height }, ...(options.tmpRoot ? { tmpRoot: options.tmpRoot } : {}) });
      // Si se aborta mientras arranca, el proceso que llegue tarde también se mata (y su perfil se borra).
      launching.then((c) => (finished ? void c.kill() : undefined), () => {});
      chrome = await within(launching, limits.launchMs, crashed);
      const proc = chrome;
      void proc.exited.then(() => {
        if (!finished) abortWith(crashed());
      });
      const client = createCdp(proc.input, proc.output, {
        onFatal: (e: CdpClosedError) => {
          if (!finished) abortWith(e.reason === "tooBig" ? tooComplex() : crashed());
        },
      });
      cdp = client;
      const send = (method: string, params: CdpParams = {}, sessionId?: string) => guard(client.send(method, params, sessionId));

      const launchDeadline = Date.now() + limits.launchMs;
      const version = await within(send("Browser.getVersion"), limits.launchMs, crashed);
      const chromeVersion = /\/([\d.]+)/.exec(str(version.product))?.[1] ?? "";
      await send("Browser.setDownloadBehavior", { behavior: "deny" });

      // La pestaña que abrió Chrome al arrancar es la nuestra; cualquier otra página (popups) se cierra.
      let targetId = "";
      while (!targetId) {
        const list = await send("Target.getTargets");
        const infos = Array.isArray(list.targetInfos) ? list.targetInfos : [];
        targetId = str(rec(infos.find((t) => rec(t).type === "page")).targetId);
        if (targetId) break;
        if (Date.now() > launchDeadline) throw crashed();
        await guard(delay(50));
      }
      const closeOther = (info: CdpParams) => {
        if (info.type === "page" && str(info.targetId) && info.targetId !== targetId) {
          client.send("Target.closeTarget", { targetId: str(info.targetId) }).catch(() => {});
        }
      };
      client.on("Target.targetCreated", (p) => closeOther(rec(p.targetInfo)));
      client.on("Target.attachedToTarget", (p) => closeOther(rec(p.targetInfo)));
      await send("Target.setDiscoverTargets", { discover: true });
      const attached = await send("Target.attachToTarget", { targetId, flatten: true });
      const sessionId = str(attached.sessionId);
      if (!sessionId) throw crashed();

      await send("Page.enable", {}, sessionId);
      const frames = await send("Page.getFrameTree", {}, sessionId);
      const mainFrameId = str(rec(rec(frames.frameTree).frame).id);
      client.on("Page.javascriptDialogOpening", (_p, sid) => {
        if (sid === sessionId) client.send("Page.handleJavaScriptDialog", { accept: false }, sessionId).catch(() => {});
      });
      await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId).catch(() => ({}));
      await send("Emulation.setDeviceMetricsOverride", { width: device.width, height: device.height, deviceScaleFactor: 1, mobile: device.mobile }, sessionId);
      const userAgent = webUserAgent(device.ua, chromeVersion);
      await send("Emulation.setUserAgentOverride", { userAgent, acceptLanguage: "es-ES,es;q=0.9,en;q=0.8" }, sessionId);

      // ── Red ────────────────────────────────────────────────────────────────────────────────────
      const page: PageState = { origin: null, redirects: 0 };
      const fetcher = createFetcher({ policy: session, budget: createFetchBudget(), userAgent, signal: ctrl.signal });
      const imageCache = new Map<string, CapturedImage>();
      const imageNext = new Map<string, string>();
      let imageBytes = 0;
      // Fuentes y hojas con `@font-face` que cargó la página: de aquí salen las fuentes propias (nunca de otra petición).
      const fontFiles = new Map<string, Uint8Array>();
      const fontSheets: FaceSource[] = [];
      let fontBytes = 0;
      let sheetChars = 0;
      let blocked = 0;
      let pending = 0;
      let idleSince: number | null = Date.now();
      let frozen = false;
      let docError: WebImportError | null = null;
      const track = (delta: number) => {
        pending += delta;
        if (pending > 1) idleSince = null;
        else if (idleSince === null || delta > 0) idleSince = Date.now();
      };

      const failRequest = (requestId: string) =>
        client.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, sessionId).catch(() => {});

      client.on("Fetch.requestPaused", (p, sid) => {
        if (sid !== sessionId) return;
        const requestId = str(p.requestId);
        if (!requestId) return;
        // Después de la extracción no entra nada más: las imágenes salen solo de lo ya cargado.
        if (frozen || finished) return void failRequest(requestId);
        const r = rec(p.request);
        const url = str(r.url);
        const resourceType = str(p.resourceType) || "Other";
        const frame = str(p.frameId) === mainFrameId ? "main" : "child";
        const isDocument = resourceType === "Document" && frame === "main" && page.origin === null;
        track(1);
        void (async () => {
          try {
            const res = await fetcher.load({ url, method: str(r.method) || "GET", resourceType, frame }, page);
            if ("blocked" in res) {
              if (res.blocked !== "aborted") blocked += 1;
              if (isDocument) docError ??= documentError(res.blocked, url, page.redirects);
              return void (await failRequest(requestId));
            }
            const location = res.headers.find((h) => h.name === "location")?.value;
            const redirect = res.status >= 300 && res.status < 400 && location !== undefined;
            if (isDocument) {
              if (redirect) page.redirects += 1;
              else if (res.status >= 400) {
                docError ??= err("status", `la página respondió con el error ${res.status}`);
                return void (await failRequest(requestId));
              } else if (!HTML_TYPES.has(res.contentType)) {
                docError ??= err("notHtml", "esa dirección no es una página HTML");
                return void (await failRequest(requestId));
              } else page.origin = new URL(url).origin;
            }
            if (resourceType === "Image") {
              if (redirect) imageNext.set(stripHash(url), stripHash(location!));
              else if (res.status >= 200 && res.status < 300 && res.body.byteLength > 0 && imageBytes + res.body.byteLength <= limits.maxImageBytes) {
                imageBytes += res.body.byteLength;
                imageCache.set(stripHash(url), { bytes: res.body, contentType: res.contentType });
              }
            }
            const ok = res.status >= 200 && res.status < 300 && res.body.byteLength > 0;
            if (ok && resourceType === "Font" && fontFiles.size < FONT_CAPTURE_LIMITS.maxFiles && res.body.byteLength <= FONT_CAPTURE_LIMITS.maxFileBytes && fontBytes + res.body.byteLength <= FONT_CAPTURE_LIMITS.maxTotalBytes) {
              fontBytes += res.body.byteLength;
              fontFiles.set(stripHash(url), res.body);
            }
            if (ok && resourceType === "Stylesheet" && sheetChars + res.body.byteLength <= FONT_CAPTURE_LIMITS.maxCssChars) {
              const css = new TextDecoder().decode(res.body);
              if (/@font-face/i.test(css)) {
                sheetChars += css.length;
                fontSheets.push({ css, base: stripHash(url) });
              }
            }
            if (frozen || finished) return void (await failRequest(requestId));
            await client.send(
              "Fetch.fulfillRequest",
              { requestId, responseCode: res.status, responseHeaders: res.headers, body: Buffer.from(res.body).toString("base64") },
              sessionId,
            );
          } catch {
            /* canal cerrado o petición ya cancelada por Chrome */
          } finally {
            track(-1);
          }
        })();
      });
      await send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] }, sessionId);

      // ── Navegación ─────────────────────────────────────────────────────────────────────────────
      step("load");
      let loaded!: () => void;
      const loadFired = new Promise<void>((r) => (loaded = r));
      client.on("Page.loadEventFired", (_p, sid) => {
        if (sid === sessionId) loaded();
      });
      const navTimeout = () => err("navTimeout", "la página tardó más de 20 s en cargar");
      const navStart = Date.now();
      const nav = await within(send("Page.navigate", { url: session.target.href }, sessionId), limits.navMs, navTimeout);
      if (docError) throw docError;
      if (str(nav.errorText) || page.origin === null) throw docError ?? err("refused", "no responde nada en esa dirección (¿está arrancado tu servidor?)");
      await within(loadFired, Math.max(1, limits.navMs - (Date.now() - navStart)), navTimeout);

      // ── Espera ─────────────────────────────────────────────────────────────────────────────────
      step("settle");
      const world = await send("Page.createIsolatedWorld", { frameId: mainFrameId, worldName: "jav-import", grantUniveralAccess: false }, sessionId);
      const contextId = typeof world.executionContextId === "number" ? world.executionContextId : 0;
      if (!contextId) throw crashed();
      const evaluate = async (expression: string, timeout: number): Promise<unknown> => {
        const out = await within(
          send("Runtime.evaluate", { expression, contextId, returnByValue: true, awaitPromise: false, timeout, silent: true }, sessionId),
          timeout + 1000,
          tooComplex,
        );
        if (out.exceptionDetails) throw tooComplex();
        return rec(out.result).value;
      };
      await evaluate(eagerExpression(), 1000).catch((e: unknown) => {
        if (!(e instanceof WebImportError) || e.code !== "tooComplex") throw e;
      });
      const settleStart = Date.now();
      await guard(delay(Math.min(100, limits.idleMs)));
      while (Date.now() - settleStart < limits.settleMs) {
        if (pending <= 1 && idleSince !== null && Date.now() - idleSince >= limits.idleMs) break;
        await guard(delay(50));
      }
      if (selector) {
        const selStart = Date.now();
        let probe: SelectorProbe = "missing";
        for (;;) {
          const value = await evaluate(probeExpression(selector), 1000);
          probe = value === "ok" || value === "invalid" || value === "empty" ? value : "missing";
          if (probe === "ok") break;
          if (probe === "invalid") throw err("selectorInvalid", `el selector «${shownSelector}» no es válido`);
          if (Date.now() - selStart >= limits.selectorMs) break;
          await guard(delay(limits.selectorPollMs));
        }
        if (probe === "missing") throw err("selectorMissing", `ningún elemento coincide con «${shownSelector}»`);
        if (probe === "empty") throw err("selectorEmpty", `el elemento «${shownSelector}» no se ve (mide 0 × 0)`);
      }

      // ── Extracción ─────────────────────────────────────────────────────────────────────────────
      step("extract");
      frozen = true;
      const value = await evaluate(extractExpression(selector), limits.extractMs);
      if (typeof value !== "string" || value.length > WEB_LIMITS.maxJsonChars) throw tooComplex();
      let parsed: CdpParams;
      try {
        parsed = rec(JSON.parse(value));
      } catch {
        throw tooComplex();
      }
      if (parsed.error === "selectorInvalid") throw err("selectorInvalid", `el selector «${shownSelector}» no es válido`);
      if (parsed.error === "selectorMissing") throw err("selectorMissing", `ningún elemento coincide con «${shownSelector}»`);
      if (parsed.error === "selectorEmpty") throw err("selectorEmpty", `el elemento «${shownSelector}» no se ve (mide 0 × 0)`);

      // ── Imágenes: solo lo que la página cargó (o venía en `data:`), nunca una petición nueva ────────
      step("images");
      const images = new Map<number, CapturedImage>();
      const list = Array.isArray(parsed.images) ? parsed.images.slice(0, WEB_LIMITS.maxImages) : [];
      let total = 0;
      list.forEach((entry, index) => {
        if (typeof entry !== "string" || !entry) return;
        let image: CapturedImage | null | undefined;
        if (/^data:/i.test(entry)) image = decodeDataImage(entry, Math.min(limits.maxDataImage, limits.maxImageBytes - total));
        else {
          let key = stripHash(entry);
          for (let hop = 0; hop <= 5 && !imageCache.has(key) && imageNext.has(key); hop++) key = imageNext.get(key)!;
          image = imageCache.get(key);
        }
        if (!image || total + image.bytes.byteLength > limits.maxImageBytes) return;
        total += image.bytes.byteLength;
        images.set(index, image);
      });

      const faces: FaceSource[] = [];
      for (const f of Array.isArray(parsed.faces) ? parsed.faces.slice(0, FONT_CAPTURE_LIMITS.maxPageRules) : []) {
        const face = rec(f);
        if (typeof face.css === "string" && typeof face.base === "string") faces.push({ css: face.css, base: stripHash(face.base) });
      }
      const fonts = resolveFonts([...faces, ...fontSheets], fontFiles);

      return { tree: value, images, origin: page.origin, blocked, ...(fonts.length > 0 ? { fonts } : {}) };
    } catch (e) {
      // Errores de CDP, de spawn o del disco no llevan nada de la página, pero tampoco tienen copy: «se cerró».
      if (!(e instanceof WebImportError)) throw crashed();
      throw e;
    } finally {
      finished = true;
      cdp?.close();
      // Abortada mientras arrancaba: se espera (con tope) al proceso que llegue tarde y se mata aquí, para que
      // `done` no se resuelva con un Chrome vivo y la siguiente importación nunca conviva con él.
      const late = chrome ?? (launching ? await Promise.race([launching.catch(() => null), delay(limits.launchMs).then(() => null)]) : null);
      // Un fallo al matarlo no debe tapar el motivo real de la importación.
      await late?.kill().catch(() => {});
    }
  }

  return {
    // Una abortada que solo está limpiando no cuenta como ocupada: `capture` la espera.
    busy: () => running && !current?.aborted(),
    async capture(req, hooks = {}) {
      if (disposed) throw err("busy", WEB_BUSY_ERROR);
      if (running && !(await waitForAborted())) throw err("busy", WEB_BUSY_ERROR);
      if (running || disposed) throw err("busy", WEB_BUSY_ERROR);
      // Cancelada mientras esperaba a la anterior: no toma el candado.
      if (hooks.signal?.aborted) throw err("canceled", "importación cancelada");
      running = true;
      let markIdle!: () => void;
      const idle = new Promise<void>((r) => (markIdle = r));
      const ctrl = new AbortController();
      let abortError: WebImportError | null = null;
      let rejectAborted!: (e: WebImportError) => void;
      const aborted = new Promise<never>((_, reject) => (rejectAborted = reject));
      aborted.catch(() => {});
      const abortWith = (e: WebImportError) => {
        if (abortError) return;
        abortError = e;
        rejectAborted(e);
        ctrl.abort();
      };
      const cancel = () => abortWith(err("canceled", "importación cancelada"));
      const timer = setTimeout(() => abortWith(err("timeout", "la importación superó el tiempo máximo (45 s)")), limits.totalMs);
      if (hooks.signal?.aborted) cancel();
      hooks.signal?.addEventListener("abort", cancel, { once: true });
      const done = run(req, hooks, ctrl, aborted, abortWith);
      current = { done, abort: abortWith, aborted: () => abortError !== null, idle };
      try {
        const result = await done;
        // Un aborto que llegue con la captura ya hecha gana: cancelar es cancelar.
        if (abortError) throw abortError;
        return result;
      } catch (e) {
        throw abortError ?? e;
      } finally {
        clearTimeout(timer);
        hooks.signal?.removeEventListener("abort", cancel);
        current = null;
        running = false;
        markIdle();
      }
    },
    async dispose() {
      disposed = true;
      const job = current;
      if (!job) return;
      job.abort(err("canceled", "importación cancelada"));
      await job.done.catch(() => {});
    },
  };
}
