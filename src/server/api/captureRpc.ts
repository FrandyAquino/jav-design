import { PAGE_PARTIAL_REASONS, type PageCoverage, type PagePreparationProgress } from "../../core/web/pageCoverage.ts";
import { EDITOR_SIGNATURE } from "../../core/agents/signature.ts";
import {
  CAPTURE_DELAYS,
  CAPTURE_ERROR_CODES,
  CAPTURE_OUTPUTS,
  CAPTURE_REGIONS,
  LIVE_CAPTURE_LIMITS,
  type CaptureDelay,
  type CaptureErrorCode,
  type CaptureOutput,
  type CaptureRegionKind,
  type CaptureStep,
} from "../../core/editorProtocol.ts";
import { CAPTURE_WARNING_CODES, CAPTURE_WARNINGS } from "../../core/web/captureCopy.ts";
import { WEB_LIMITS, type WebNode } from "../../core/web/webTree.ts";
import { CaptureError, captureErrorMessage, NOT_OWNER_MESSAGE, type LiveCaptureResult, type LiveCaptureSession } from "../web/captureSource.ts";
import { pinWebFrame, WebCommitError, type RasterCommit, type WebCommit } from "./webCommit.ts";
import { IMPORT_WEB_RESULT_KEYS, type ImportWebResult } from "./webRpc.ts";

/**
 * «Capturar web» (spec 066 · fase 2, F2-T8): orquesta una captura del navegador en vivo hasta el lote. Solo la usa
 * el manejador del WS del editor (`capture:*`, F2-T9): **no** se registra en el objeto `rpc` de `POST /api/rpc`, ni
 * en el MCP, ni en `core/agents/tools.ts` (D12, C8). Firma siempre «Tú»; el documento y la página llegan fijados
 * por quien llama (los del socket dueño en el momento de `take`) y no cambian aunque la persona cambie de
 * documento durante la captura.
 *
 * Errores: siempre un `CaptureError` con su texto fijo (`captureCopy`); nunca el `message` de Chrome, del worker,
 * de la sesión ni del lote (podría citar texto de la página).
 *
 * Escalado (spec 066 · D7, F3-T6): la captura pide el carril de importación (`lane`, efectivo solo con el carril
 * encendido) y, salvo que la persona lo apague (`componentize: false`), agrupa repeticiones en componentes; el
 * resultado añade `components` (`CAPTURE_RESULT_KEYS`). `IMPORT_WEB_RESULT_KEYS` y `web:imported` no cambian.
 */

type Params = Record<string, unknown>;

/** Etiqueta del lote en el feed y en el historial (un ⌘Z). */
export const CAPTURE_WEB_LABEL = "Capturar web" as const;
/** Alias del host cuando no tiene una forma de host válida (nunca texto de la página). */
const HOST_FALLBACK = "web";
const HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*(?::\d{1,5})?$|^\[[0-9a-f:.]{2,45}\](?::\d{1,5})?$/;
const MAX_HOST_CHARS = 253 + 6;

export interface CaptureTakeRequest {
  operationId?: string;
  targetKey?: string;
  paneId?: number;
  prepareOffscreen?: boolean;
  region: CaptureRegionKind;
  delayMs: CaptureDelay;
  /** Agrupar repeticiones en componentes (F3-T6). Ausente = `true` (D7: activado por defecto). */
  componentize?: boolean;
  /** «Como imagen»: una imagen fija de la región en vez de capas. Ausente = capas. */
  output?: CaptureOutput;
  /** Frame web vivo: con «Como imagen», la imagen pasa a ser el relleno de este frame (un paso de deshacer). */
  fillFrame?: string;
  /** Dirección guardada con la que se abrió la web viva: el frame tiene que conservarla. Obligatoria con `fillFrame`. */
  fillFrameUrl?: string;
}

/**
 * Claves del resumen de `capture:done` (F3-T6): las de «Importar web» más `components` (repeticiones agrupadas:
 * componentes + instancias; 0 si no hubo). Vive aquí y no en `core`: `IMPORT_WEB_RESULT_KEYS` es de `server/api`.
 */
export const CAPTURE_RESULT_KEYS = Object.freeze([...IMPORT_WEB_RESULT_KEYS, "components"] as const);
export type CaptureResult = ImportWebResult & { components: number };

/** Documento y página fijados para toda la captura. */
export interface CaptureTarget {
  docId: string;
  pageId: string;
}

export interface CaptureGhost {
  /** Coordenadas del mundo: las mismas que usará el lote. */
  x: number;
  y: number;
  /** Tamaño en px CSS (= unidades del lienzo). */
  w: number;
  h: number;
  /** JPEG en base64 (≤ `LIVE_CAPTURE_LIMITS.ghostChars`). */
  data: string;
}

export interface CaptureTakeHooks {
  signal: AbortSignal;
  assertCurrent?(): void;
  onCountdown?(seconds: number): void;
  onGhost?(ghost: CaptureGhost): void;
  onStep?(step: CaptureStep): void;
  onPageProgress?(progress: PagePreparationProgress): void;
}

/** La toma ya terminó. Solo el WS dueño puede decidir sobre estos datos ya capturados. */
export class CapturePagePartial extends Error {
  constructor(
    readonly coverage: PageCoverage,
    readonly paneIds: readonly number[],
    readonly accept: (hooks: CaptureTakeHooks) => Promise<CaptureResult>,
  ) { super("Página disponible en parte"); }
}

export interface CaptureRpcDeps {
  session: Pick<LiveCaptureSession, "take" | "captureGuard" | "validateSelection" | "takeImage">;
  /** `createWebCommit(...)` con el `batch`, los adjuntos y las fuentes de `createRpc`. */
  commit: WebCommit;
  /** «Como imagen»: `createRasterCommit(...)`. Sin él, pedir imagen falla con `convert`. */
  commitRaster?: RasterCommit;
  /** Lector del documento: fija la dirección del frame web que recibirá la imagen. Sin él, `fillFrame` se rechaza. */
  docOf?: Parameters<typeof pinWebFrame>[0];
  /** El `findSpace` de `createRpc`. */
  findSpace: (p: Params) => Promise<unknown>;
  /** false con `JAV_WEB_IMPORT=0` (lo lee main.ts del entorno del servidor). */
  enabled: boolean;
  /** Registro del servidor: solo códigos del catálogo, nunca mensajes ni texto de la página. */
  log?: (code: string) => void;
  /** Espera de la cuenta atrás (inyectable en pruebas). Debe rechazar si `signal` se aborta. */
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** Fallo de una captura tal como se envía al editor: texto fijo y código. */
export interface CaptureFailure {
  error: string;
  code: CaptureErrorCode;
}

const isCode = (v: unknown): v is CaptureErrorCode => typeof v === "string" && (CAPTURE_ERROR_CODES as readonly string[]).includes(v);

/**
 * Cualquier error → `CaptureError` con texto fijo. Un `CaptureError` se reconstruye desde su código (un `message`
 * cambiado después no pasa); lo cancelado → `canceled`; el lote → `batch`; cualquier otra cosa → `convert`.
 */
export function captureErrorOf(err: unknown, aborted = false): CaptureError {
  if (err instanceof CaptureError && isCode(err.code)) return new CaptureError(err.code);
  if (aborted) return new CaptureError("canceled");
  if (err instanceof WebCommitError && err.code === "batch") return new CaptureError("batch");
  return new CaptureError("convert");
}

/**
 * Texto para el editor. `notOwner` no tiene texto en `captureCopy` (la barra de otro socket no tiene navegador):
 * se filtra con el texto neutro `NOT_OWNER_MESSAGE`, nunca con el código crudo ni con un `message` ajeno.
 */
export function captureFailureOf(err: unknown, aborted = false): CaptureFailure {
  const { code } = captureErrorOf(err, aborted);
  return { error: captureErrorMessage(code) ?? NOT_OWNER_MESSAGE, code };
}

/** Host de la pestaña saneado: forma de host (minúsculas, sin ruta, query ni credenciales) o «web». */
export function captureHostOf(host: unknown): string {
  if (typeof host !== "string" || host.length === 0 || host.length > MAX_HOST_CHARS) return HOST_FALLBACK;
  const h = host.toLowerCase();
  return HOST_RE.test(h) ? h : HOST_FALLBACK;
}

/** «{host} · Captura {w}×{h}»: lo construye Jav, nunca con el título de la página. */
export function captureName(host: string, w: number, h: number): string {
  const n = (v: number) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
  return `${captureHostOf(host)} · Captura ${n(w)}×${n(h)}`;
}

const defaultWait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const base64Len = (bytes: number) => 4 * Math.ceil(bytes / 3);

export function createCaptureRpc(deps: CaptureRpcDeps) {
  const { session, commit, commitRaster, findSpace, enabled } = deps;
  const wait = deps.wait ?? defaultWait;
  const log = (code: string) => {
    try {
      deps.log?.(code);
    } catch {
      // El registro nunca para una captura.
    }
  };
  const safe = <A extends unknown[]>(fn: ((...a: A) => void) | undefined, ...args: A) => {
    try {
      fn?.(...args);
    } catch {
      // Un fallo al avisar al editor no para la captura.
    }
  };

  async function run(owner: symbol, req: CaptureTakeRequest, target: CaptureTarget, hooks: CaptureTakeHooks): Promise<CaptureResult> {
    const { signal } = hooks;
    if (!enabled) throw new CaptureError("disabled");
    if (!CAPTURE_REGIONS.includes(req?.region) || !CAPTURE_DELAYS.includes(req?.delayMs)) throw new CaptureError("convert");
    if (req.componentize !== undefined && typeof req.componentize !== "boolean") throw new CaptureError("convert");
    if (req.output !== undefined && !CAPTURE_OUTPUTS.includes(req.output)) throw new CaptureError("convert");
    // Paneles y propuestas de página parcial son del camino por capas.
    if (req.output === "image" && (req.paneId !== undefined || req.prepareOffscreen)) throw new CaptureError("convert");
    const componentize = req.componentize !== false;
    if (typeof target?.docId !== "string" || !target.docId || typeof target.pageId !== "string" || !target.pageId) throw new CaptureError("convert");
    const { docId, pageId } = target;
    const region = req.region;
    const sourceGuard = session.captureGuard?.(owner);
    const assertCurrent = () => {
      signal.throwIfAborted();
      hooks.assertCurrent?.();
      sourceGuard?.();
    };
    assertCurrent();

    // Cuenta atrás por segundos: cancelable sin tocar Chrome.
    for (let s = Math.round(req.delayMs / 1000); s > 0; s--) {
      signal.throwIfAborted();
      safe(hooks.onCountdown, s);
      await wait(1000, signal);
    }
    assertCurrent();

    let last: CaptureStep | null = null;
    const step = (s: CaptureStep) => {
      if (s === last || signal.aborted) return;
      last = s;
      safe(hooks.onStep, s);
    };

    if (req.output === "image") return runImage(owner, req, target, hooks, step, assertCurrent);

    // Sitio y captura en paralelo: el fantasma sale en cuanto los dos están listos, sin esperar a la conversión.
    let space: { x: number; y: number } | null = null;
    let shot: { jpeg: Uint8Array; cssW: number; cssH: number } | null = null;
    let ghostDone = false;
    const flushGhost = () => {
      if (ghostDone || !space || !shot || signal.aborted) return;
      ghostDone = true;
      const { jpeg, cssW, cssH } = shot;
      shot = null;
      if (!(jpeg instanceof Uint8Array) || jpeg.byteLength === 0 || base64Len(jpeg.byteLength) > LIVE_CAPTURE_LIMITS.ghostChars) return;
      if (!finite(cssW) || !finite(cssH) || cssW <= 0 || cssH <= 0) return;
      safe(hooks.onGhost, { x: space.x, y: space.y, w: cssW, h: cssH, data: Buffer.from(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength).toString("base64") });
    };

    const spaceP = (async () => {
      let x = 0;
      let y = 0;
      try {
        const res = (await findSpace({ docId, page: pageId })) as { x?: unknown; y?: unknown };
        if (finite(res?.x)) x = res.x;
        if (finite(res?.y)) y = res.y;
      } catch {
        // Sin sitio (documento recién borrado…): el lote dirá si el destino existe.
        log("capture:findSpace");
      }
      space = { x, y };
      flushGhost();
      return space;
    })();

    let result: LiveCaptureResult;
    try {
      [result] = await Promise.all([
        session.take(owner, { region, paneId: req.paneId, prepareOffscreen: req.prepareOffscreen, ...(req.operationId ? { operationId: req.operationId } : {}), ...(req.targetKey ? { targetKey: req.targetKey } : {}) }, {
          signal,
          onStep: step,
          onPageProgress: progress => safe(hooks.onPageProgress, progress),
          onGhost: (g) => {
            if (ghostDone || shot) return;
            shot = { jpeg: g.jpeg, cssW: g.cssW, cssH: g.cssH };
            flushGhost();
          },
        }),
        spaceP,
      ]);
    } finally {
      // Con los dos listos el fantasma ya salió (o no cabía); uno que llegue después de un fallo no se enseña.
      ghostDone = true;
    }
    const at = await spaceP;
    assertCurrent();

    const host = captureHostOf(result.host);
    const tree = result.tree;
    const extent = region === "element" ? tree?.root?.box : tree?.viewport;
    const w = finite(extent?.w) ? extent.w : result.viewport?.w ?? 0;
    const h = region === "page" && finite(tree?.page?.h) ? Math.min(tree.page.h, WEB_LIMITS.maxPageHeight) : finite(extent?.h) ? extent.h : result.viewport?.h ?? 0;
    const notes = Array.isArray(result.notes) ? [...new Set(result.notes)].filter((n) => CAPTURE_WARNING_CODES.includes(n)) : [];

    const page = region === "page" ? result.page : undefined;
    const images = result.images instanceof Map ? result.images : new Map();
    let coverage: PageCoverage | undefined;
    if (page) {
      const reasons = new Set(page.coverage.reasons);
      let unavailable = 0;
      const stack: WebNode[] = [tree.root];
      while (stack.length) {
        const node = stack.pop()!;
        if (node.k === "box") stack.push(...node.children);
        if (node.k === "image" && !images.has(node.image)) unavailable++;
        if ("style" in node && node.style.bgImage !== undefined && !images.has(node.style.bgImage)) unavailable++;
      }
      const missingImages = Math.max(page.coverage.missingImages, unavailable - page.coverage.pendingImages);
      if (missingImages || page.coverage.pendingImages) reasons.add("images");
      if (Object.values(tree.counts.cut).some(Boolean)) reasons.add("limit");
      coverage = { ...page.coverage, missingImages, reasons: [...reasons] };
    }

    async function insert(commitHooks: CaptureTakeHooks): Promise<CaptureResult> {
      const assertCommitCurrent = () => {
        commitHooks.signal.throwIfAborted();
        commitHooks.assertCurrent?.();
        sourceGuard?.();
      };
      assertCommitCurrent();
      let placement = at;
      if (commitHooks !== hooks) {
        const spot = await findSpace({ docId, page: pageId }).catch(() => null) as { x?: unknown; y?: unknown } | null;
        if (finite(spot?.x) && finite(spot?.y)) placement = { x: spot.x, y: spot.y };
        assertCommitCurrent();
      }
      let components = 0;
      const summary = await commit(
        {
          tree,
          images,
          fonts: Array.isArray(result.fonts) ? result.fonts : [],
          name: page ? `${host.slice(0, 90)} · ${coverage?.reasons.length ? "Página parcial" : "Página entera"}` : captureName(host, w, h),
          fullPage: !!page,
          label: CAPTURE_WEB_LABEL,
          element: region === "element",
          placement: { docId, page: pageId, parentId: null, x: placement.x, y: placement.y },
          agent: EDITOR_SIGNATURE,
          embedFonts: true,
          preserveImageAlt: true,
          origin: host,
          blocked: Number.isInteger(result.blocked) && result.blocked > 0 ? result.blocked : 0,
          device: "desktop",
          extraWarnings: [
            ...(coverage?.reasons.map(reason => PAGE_PARTIAL_REASONS[reason]) ?? []),
            ...notes.filter((n) => n !== "imageTooLarge" || !result.resourceWarnings?.length).map((n) => CAPTURE_WARNINGS[n]),
          ],
          ...(result.resourceWarnings?.length ? { resourceWarnings: result.resourceWarnings } : {}),
          lane: true,
          componentize,
          host,
        },
        {
          signal: commitHooks.signal,
          assertCurrent: assertCommitCurrent,
          verifySelection: req.targetKey && session.validateSelection ? () => session.validateSelection!(owner, req.targetKey!) : undefined,
          operationId: req.operationId,
          onImages: () => commitHooks.onStep?.("images"),
          onInsert: () => commitHooks.onStep?.("insert"),
          onComponents: (k) => {
            components = Number.isInteger(k) && k > 0 ? k : 0;
          },
        },
      );
      return { ...summary, components };
    }

    if (page && coverage?.reasons.length) throw new CapturePagePartial(coverage, page.paneIds, insert);
    return insert(hooks);
  }

  /** «Como imagen»: misma cuenta atrás, guardas y destino que las capas; sin fantasma ni conversión. */
  async function runImage(owner: symbol, req: CaptureTakeRequest, target: CaptureTarget, hooks: CaptureTakeHooks, step: (s: CaptureStep) => void, assertCurrent: () => void): Promise<CaptureResult> {
    if (!session.takeImage || !commitRaster) throw new CaptureError("convert");
    const { signal } = hooks;
    const { docId, pageId } = target;
    // Los píxeles son de la dirección que el frame tiene ahora: si otra persona la cambia durante la toma, no se guardan.
    const fillFrameWeb = req.fillFrame ? await pinWebFrame(deps.docOf, target, req.fillFrame, req.fillFrameUrl) : undefined;
    assertCurrent();
    const [shot, spot] = await Promise.all([
      session.takeImage(owner, { region: req.region, ...(req.operationId ? { operationId: req.operationId } : {}), ...(req.targetKey ? { targetKey: req.targetKey } : {}) }, {
        signal,
        onStep: step,
        onGhost: () => {},
      }),
      findSpace({ docId, page: pageId }).catch(() => null) as Promise<{ x?: unknown; y?: unknown } | null>,
    ]);
    assertCurrent();
    const { raster } = shot;
    const host = captureHostOf(shot.host);
    const summary = await commitRaster(
      {
        tiles: raster.tiles,
        w: raster.w,
        h: raster.h,
        name: `${captureName(host, raster.w, raster.h)} · Imagen`,
        label: CAPTURE_WEB_LABEL,
        placement: { docId, page: pageId, x: finite(spot?.x) ? spot.x : 0, y: finite(spot?.y) ? spot.y : 0 },
        ...(req.fillFrame ? { fillFrame: req.fillFrame, fillFrameWeb } : {}),
        agent: EDITOR_SIGNATURE,
        origin: host,
        device: "desktop",
        extraWarnings: [
          ...(raster.truncated ? ["La imagen se recortó: la región pasaba de los topes de una imagen del lienzo."] : []),
          ...(raster.innerPane ? ["La página desplaza un panel interno: la imagen muestra solo su parte visible. Para la página completa, importa como capas."] : []),
        ],
      },
      {
        signal,
        assertCurrent,
        verifySelection: req.targetKey && session.validateSelection ? () => session.validateSelection!(owner, req.targetKey!) : undefined,
        operationId: req.operationId,
        onImages: () => step("images"),
        onInsert: () => step("insert"),
      },
    );
    return { ...summary, components: 0 };
  }

  return {
    /**
     * Una captura completa. Resuelve con el resumen (`CAPTURE_RESULT_KEYS`) o rechaza **siempre** con un
     * `CaptureError` de texto fijo.
     */
    async take(owner: symbol, req: CaptureTakeRequest, target: CaptureTarget, hooks: CaptureTakeHooks): Promise<CaptureResult> {
      try {
        return await run(owner, req, target, hooks);
      } catch (e) {
        if (e instanceof CapturePagePartial) throw e;
        const err = captureErrorOf(e, hooks.signal.aborted);
        if (!(e instanceof CaptureError)) log(`capture:${err.code}`);
        throw err;
      }
    },
  };
}

export type CaptureRpc = ReturnType<typeof createCaptureRpc>;
