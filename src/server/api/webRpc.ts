import { type WebImportStep } from "../../core/editorProtocol.ts";
import { coordParam, docIdParam } from "./params.ts";
import { oneLine } from "../../core/model/text.ts";
import { anyForm, EDITOR_SIGNATURE, isChatCaller, signatureOf } from "../../core/agents/signature.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { isNodeIdParam } from "../../core/model/safe.ts";
import { isWebDevice, MAX_WEB_WIDTH, MIN_WEB_WIDTH, WEB_DEVICES, type WebDevice } from "../../core/web/devices.ts";
import { JAV_FIXED_PORTS, MAX_URL_CHARS, normalizeUrlInput, parseWebUrl, WebUrlError, type WebTarget } from "../../core/web/urlPolicy.ts";
import { isValidatedWebTree, parseWebTree, WebTreeError, type WebTree } from "../../core/web/webTree.ts";
import { READ_ONLY_MESSAGE } from "./guards.ts";
import { WebImportError, type WebCapture, type WebImporter } from "../web/types.ts";
import type { WebLaneCaptureRequest } from "../web/importer.ts";
import { IMPORT_LANE_ENABLED } from "./batchGuard.ts";
import { createWebCommit, prefixedWebError, WEB_EMPTY, WEB_IMAGE_LIMITS, WEB_TOO_COMPLEX } from "./webCommit.ts";

/**
 * Importar una web (spec 025 · D9, D10, `jav_import_web` y WS `web:import`). Es SSRF por diseño y la página es
 * dato hostil, así que aquí van:
 * - **Quién** (D9): chat (`chat: true` o firma de un hilo, en todas sus formas Unicode), Crítico de solo lectura y
 *   firmas de grupo se rechazan **antes** de mirar nada más (ni si está activada, ni los parámetros, ni el
 *   importador). Solo `POST /api/rpc` y el WS del editor (firmado «Tú»): nunca `baseRpc`.
 * - **Qué vuelve** (D10): un resumen construido aquí con cifras, el host pedido y el origen sin ruta ni query.
 *   Nada de textos, títulos, fuentes, URLs ni mensajes de la página; los avisos son el catálogo de `webImport.ts`.
 * - **Cómo entra** (S9): imágenes solo por `sniffImage` + `attachments.save` (raster, con topes) → `attachment:`;
 *   SVG por contenido → vectores; una op `insert` por el `batch` del RPC (zod, `safe.ts`, zonas, firma, un ⌘Z).
 *   Ese tramo vive en `webCommit.ts` (spec 066 · F2-T8), compartido con «Capturar web».
 */

type Params = Record<string, unknown>;

export interface WebRpcDeps {
  importer: Pick<WebImporter, "busy" | "capture">;
  /** El `batch` de `createRpc` (mismos controles y un solo commit). */
  batch: (p: Params) => Promise<unknown>;
  /** El `findSpace` de `createRpc`: dónde cae el frame si no hay `x`/`y` ni `parentId`. */
  findSpace: (p: Params) => Promise<unknown>;
  attachments: { save(bytes: Uint8Array): Promise<{ id: string; width: number; height: number }> };
  runner: { isChatAgent(agent: string): boolean; readOnlyOf(agent: string): boolean; groupDocOf(agent: string): string | null };
  /** false con `JAV_WEB_IMPORT=0` (lo lee main.ts del entorno del servidor). */
  enabled: boolean;
  /** Puertos de Jav además de los fijos (JAV_PORT, JAV_DEV_PORT y el real): rechazo temprano sin red. */
  javPorts?: () => Iterable<number>;
  /**
   * Documento de destino (spec 066 · F3-T6): ids para componentizar sin choques y nombres de página para la página nueva
   * del carril. Solo se lee; sin él, los ids de componentes solo son únicos dentro de la importación.
   */
  docOf?: (docId?: string) => Promise<JavDocument>;
  /** Carril de importación encendido (por defecto `IMPORT_LANE_ENABLED`, veredicto de F3-T4). Inyectable en pruebas. */
  importLane?: boolean;
}

export interface ImportWebResult {
  id: string;
  name: string;
  origin: string;
  device: WebDevice;
  width: number;
  height: number;
  nodes: number;
  texts: number;
  images: number;
  svgs: number;
  placeholders: number;
  blocked: number;
  warnings: string[];
}

export interface WebImportInput {
  url: unknown;
  device?: unknown;
  width?: unknown;
  selector?: unknown;
  parentId?: unknown;
  x?: unknown;
  y?: unknown;
  docId?: unknown;
  agent: string;
  chat?: unknown;
  /**
   * Subir al documento las fuentes propias de la página que usen los textos. Solo lo pone el WS del editor (la
   * persona importa): las fuentes del documento solo las sube la persona (AGENTS.md). El MCP nunca lo pasa.
   */
  embedFonts?: boolean;
}

export interface WebImportHooks {
  onStep?: (step: WebImportStep) => void;
  signal?: AbortSignal;
  /**
   * Destino fijado por el servidor (WS del editor) antes de la primera espera: el documento y la página de la ventana
   * que pidió la importación. Nunca sale del mensaje del cliente. Con él, buscar sitio y confirmar el lote usan esa
   * identidad aunque otra ventana active otro documento o página mientras se carga la web (#15).
   */
  target?: { docId: string; pageId: string };
}

/** Etiqueta del lote en el feed y en el historial (un ⌘Z). */
export const IMPORT_WEB_LABEL = "Importar web" as const;
export const WEB_CHAT_MESSAGE = "Los agentes del chat de Jav no pueden importar webs; pídeselo a la persona o usa un agente externo.";
export const WEB_GROUP_MESSAGE = "Los agentes en paralelo no pueden importar webs.";
export const WEB_DISABLED_MESSAGE = "La importación de webs está desactivada (JAV_WEB_IMPORT=0).";
export const WEB_BUSY_MESSAGE = "Ya hay una importación de web en curso; espera a que termine.";
export const WEB_TARGET_GONE_MESSAGE = "El documento o la página donde empezó la importación ya no existe; no se ha insertado nada.";
const TOO_COMPLEX = WEB_TOO_COMPLEX;
const EMPTY = WEB_EMPTY;

/** Topes de imágenes (S7, S9): viven en `webCommit.ts`; se reexportan para no cambiar el contrato. */
export { WEB_IMAGE_LIMITS };
export const MAX_SELECTOR_CHARS = 200;
const SELECTOR_IN_NAME = 40;
const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const RESULT_KEYS = ["id", "name", "origin", "device", "width", "height", "nodes", "texts", "images", "svgs", "placeholders", "blocked", "warnings"] as const;

const prefixed = prefixedWebError;

function urlParam(v: unknown, javPorts: ReadonlySet<number>): WebTarget {
  if (typeof v !== "string") throw new Error(prefixed(new WebUrlError("empty").message));
  if (v.length > MAX_URL_CHARS) throw new Error(prefixed(new WebUrlError("tooLong").message));
  try {
    // «localhost:3000» → «http://localhost:3000/» antes de validar (parseWebUrl no normaliza).
    return parseWebUrl(normalizeUrlInput(v), javPorts);
  } catch (e) {
    if (e instanceof WebUrlError) throw new Error(prefixed(e.message));
    throw e;
  }
}

function deviceParam(v: unknown): WebDevice {
  if (v === undefined || v === null || v === "") return "desktop";
  if (!isWebDevice(v)) throw new Error('"device" debe ser "desktop", "tablet" o "mobile"');
  return v;
}

function widthParam(v: unknown): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v < MIN_WEB_WIDTH || v > MAX_WEB_WIDTH) {
    throw new Error(`"width" debe ser un entero entre ${MIN_WEB_WIDTH} y ${MAX_WEB_WIDTH}`);
  }
  return v;
}

function selectorParam(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new Error('"selector" debe ser texto');
  const s = v.trim();
  if (!s) return undefined;
  if (s.length > MAX_SELECTOR_CHARS) throw new Error(`"selector" admite como mucho ${MAX_SELECTOR_CHARS} caracteres`);
  if (CONTROL.test(s)) throw new Error('"selector" no puede llevar caracteres de control');
  return s;
}

function parentParam(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (!isNodeIdParam(v)) throw new Error('"parentId" no es un id de nodo válido');
  return v;
}

/** Origen sin ruta ni query (una redirección puede meter texto ahí): esquema://host[:puerto] en ASCII. */
function originOf(raw: unknown, fallback: string): string {
  if (typeof raw !== "string" || raw.length > MAX_URL_CHARS) return fallback;
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return fallback;
    return u.origin;
  } catch {
    return fallback;
  }
}

/** «<host pedido> · <Dispositivo> <ancho>» (+ « · <selector>»): lo construye Jav, nunca la página. */
export function webImportName(host: string, device: WebDevice, width: number, selector?: string): string {
  const base = `${host} · ${WEB_DEVICES[device].label} ${width}`;
  const sel = selector ? oneLine(selector, SELECTOR_IN_NAME) : "";
  return sel ? `${base} · ${sel}` : base;
}

export function createWebRpc(deps: WebRpcDeps) {
  const { importer, findSpace, runner, enabled } = deps;
  const commit = createWebCommit(deps);

  /** D9: va primero (chat → solo lectura → grupo → apagada); ni siquiera dice si está activada. */
  const guard = (input: { agent: string; chat?: unknown }) => {
    if (isChatCaller(input, (a) => runner.isChatAgent(a))) throw new Error(WEB_CHAT_MESSAGE);
    if (anyForm(input.agent, (a) => runner.readOnlyOf(a))) throw new Error(READ_ONLY_MESSAGE);
    if (anyForm(input.agent, (a) => runner.groupDocOf(a) !== null)) throw new Error(WEB_GROUP_MESSAGE);
    if (!enabled) throw new Error(WEB_DISABLED_MESSAGE);
  };

  const javPorts = (): ReadonlySet<number> => new Set([...JAV_FIXED_PORTS, ...(deps.javPorts?.() ?? [])]);

  async function runWebImport(input: WebImportInput, hooks: WebImportHooks = {}): Promise<ImportWebResult> {
    const agent = signatureOf(input);
    guard({ agent, chat: input.chat });

    const target = urlParam(input.url, javPorts());
    const device = deviceParam(input.device);
    const customWidth = widthParam(input.width);
    const selector = selectorParam(input.selector);
    const parent = parentParam(input.parentId);
    let x = coordParam(input.x, "x");
    let y = coordParam(input.y, "y");
    const pinned = hooks.target;
    const docId = pinned ? pinned.docId : docIdParam(input.docId);
    const page = pinned?.pageId;
    if (importer.busy()) throw new Error(WEB_BUSY_MESSAGE);

    let last: WebImportStep | null = null;
    const step = (s: WebImportStep) => {
      if (s === last) return;
      last = s;
      try {
        hooks.onStep?.(s);
      } catch {
        // Un fallo al avisar del progreso no para la importación.
      }
    };

    // F3-T6: el carril solo para «Importar web» de la persona (WS: `embedFonts` y firma «Tú»), con el carril encendido.
    // `importWeb` del MCP nunca pasa `embedFonts`: sin carril, topes de siempre.
    const lane = (deps.importLane ?? IMPORT_LANE_ENABLED) && input.embedFonts === true && agent === EDITOR_SIGNATURE;
    const req: WebLaneCaptureRequest = { url: target.href, device, ...(customWidth !== undefined ? { width: customWidth } : {}), ...(selector ? { selector } : {}), ...(lane ? { lane: true } : {}) };
    let capture: WebCapture;
    try {
      capture = await importer.capture(req, { onStep: step, ...(hooks.signal ? { signal: hooks.signal } : {}) });
    } catch (e) {
      if (e instanceof WebImportError) {
        // Sin prefijo (§ Copy): Chrome no encontrado y ocupado.
        if (e.code === "chromeMissing" || e.code === "busy") throw new Error(e.code === "busy" ? WEB_BUSY_MESSAGE : e.message);
        throw new Error(prefixed(e.message));
      }
      if (e instanceof WebUrlError) throw new Error(prefixed(e.message));
      throw e;
    }
    hooks.signal?.throwIfAborted();

    let tree: WebTree;
    try {
      // El importador ya validó el árbol; solo se acepta si lo sacó `parseWebTree` (marca imposible de falsificar
      // con datos). Cualquier otra cosa, incluido un importador que no lo mande, se valida aquí.
      tree = isValidatedWebTree(capture.parsed) ? capture.parsed : parseWebTree(capture.tree);
    } catch (e) {
      if (e instanceof WebTreeError) throw new Error(prefixed(e.code === "empty" ? EMPTY : TOO_COMPLEX));
      throw new Error(prefixed(TOO_COMPLEX));
    }

    // El tramo común (imágenes → fuentes → lote) vive en `webCommit.ts`. El sitio se busca antes: así el lote
    // recibe la posición ya resuelta; los pasos que ve el editor siguen siendo `images` → `insert`.
    // El destino fijado debe seguir existiendo: si no, se avisa sin escribir en otro documento ni en otra página.
    if (pinned) {
      const doc = await deps.docOf?.(pinned.docId).catch(() => null);
      if (deps.docOf && (!doc || !doc.pages.some((p) => p.id === pinned.pageId))) throw new Error(WEB_TARGET_GONE_MESSAGE);
    }
    const at = { ...(docId ? { docId } : {}), ...(page ? { page } : {}) };
    if (parent === null && x === undefined && y === undefined) {
      let space: { x?: unknown; y?: unknown };
      try {
        space = (await findSpace(at)) as { x?: unknown; y?: unknown };
      } catch (e) {
        if (pinned) throw new Error(WEB_TARGET_GONE_MESSAGE, { cause: e });
        throw e;
      }
      if (typeof space?.x === "number" && Number.isFinite(space.x)) x = space.x;
      if (typeof space?.y === "number" && Number.isFinite(space.y)) y = space.y;
    }
    hooks.signal?.throwIfAborted();
    const width = customWidth ?? WEB_DEVICES[device].width;
    return commit(
      {
        tree,
        images: capture.images,
        ...(Array.isArray(capture.fonts) ? { fonts: capture.fonts } : {}),
        name: webImportName(target.host, device, width, selector),
        label: IMPORT_WEB_LABEL,
        placement: { ...at, parentId: parent, ...(x !== undefined ? { x } : {}), ...(y !== undefined ? { y } : {}) },
        agent,
        embedFonts: input.embedFonts === true,
        origin: originOf(capture.origin, target.origin),
        blocked: capture.blocked,
        device,
        element: !!selector,
        width,
        receipt: true,
        ...(lane ? { lane: true, host: target.host } : {}),
      },
      { ...(hooks.signal ? { signal: hooks.signal } : {}), onImages: () => step("images"), onInsert: () => step("insert") },
    );
  }

  return {
    runWebImport,
    /** Solo para `POST /api/rpc` (main.ts lo añade al `rpc` HTTP, nunca a `baseRpc` ni al WS). */
    http: {
      async importWeb(p: Params): Promise<ImportWebResult> {
        return runWebImport({
          url: p.url,
          device: p.device,
          width: p.width,
          selector: p.selector,
          parentId: p.parentId,
          x: p.x,
          y: p.y,
          docId: p.docId,
          agent: signatureOf(p),
          chat: p.chat,
        });
      },
    },
  };
}

export type WebRpc = ReturnType<typeof createWebRpc>;
export { RESULT_KEYS as IMPORT_WEB_RESULT_KEYS };
