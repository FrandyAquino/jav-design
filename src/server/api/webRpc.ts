import { oneLine } from "../../core/agents/variants.ts";
import { encodeBase64, sniffFont } from "../../core/model/fontInfo.ts";
import type { FontInput } from "../../core/model/fontsPatch.ts";
import { sniffImage } from "../../core/model/imageInfo.ts";
import { isSafeFont, isSafeFontFile } from "../../core/model/safe.ts";
import { MAX_CANVAS_IMAGE_BYTES } from "../../core/agents/chat.ts";
import { isWebDevice, MAX_WEB_WIDTH, MIN_WEB_WIDTH, WEB_DEVICES, type WebDevice } from "../../core/web/devices.ts";
import { JAV_FIXED_PORTS, MAX_URL_CHARS, normalizeUrlInput, parseWebUrl, WebUrlError, type WebTarget } from "../../core/web/urlPolicy.ts";
import { webImportOp, type WebImageRef } from "../../core/web/webImport.ts";
import { parseWebTree, WEB_LIMITS, WebTreeError, type WebTree } from "../../core/web/webTree.ts";
import { READ_ONLY_MESSAGE } from "./styles.ts";
import { FONT_CAPTURE_LIMITS } from "../web/fonts.ts";
import { WebImportError, type WebCapture, type WebCaptureRequest, type WebImporter, type WebImportStep } from "../web/types.ts";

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
  /** El `setFonts` de `createRpc`: sube las fuentes propias de la página (solo importaciones de la persona). */
  setFonts?: (p: Params) => Promise<unknown>;
  /** Ids de las fuentes que ya tiene el documento (para quitar solo las que añadió una importación que no termina). */
  fontIds?: (docId?: string) => Promise<string[]>;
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
}

/** Etiqueta del lote en el feed y en el historial (un ⌘Z). */
export const IMPORT_WEB_LABEL = "Importar web";
export const WEB_ERROR_PREFIX = "No se pudo importar la web: ";
export const WEB_CHAT_MESSAGE = "Los agentes del chat de Jav no pueden importar webs; pídeselo a la persona o usa un agente externo.";
export const WEB_GROUP_MESSAGE = "Los agentes en paralelo no pueden importar webs.";
export const WEB_DISABLED_MESSAGE = "La importación de webs está desactivada (JAV_WEB_IMPORT=0).";
export const WEB_BUSY_MESSAGE = "Ya hay una importación de web en curso; espera a que termine.";
/** El `READ_ONLY_MESSAGE` de siempre (Crítico de variantes). */
export const WEB_READ_ONLY_MESSAGE = READ_ONLY_MESSAGE;
const TOO_COMPLEX = "la página es demasiado compleja para importarla";
const EMPTY = "la página no tiene nada que importar";
const BATCH_FAILED = "no se pudieron crear las capas en el documento";

/** Topes de imágenes (S7, S9): ≤ 40, ≤ 3 MB cada una, ≤ 12 MB en total (como un lote del canvas). */
export const WEB_IMAGE_LIMITS = { count: WEB_LIMITS.maxImages, each: MAX_CANVAS_IMAGE_BYTES, total: 12 * 1024 * 1024, svgChars: WEB_LIMITS.maxSvgChars } as const;
export const MAX_SELECTOR_CHARS = 200;
const SELECTOR_IN_NAME = 40;
const NODE_ID = /^[\w-]{1,128}$/;
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);
const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const ALIAS = "web";
const RESULT_KEYS = ["id", "name", "origin", "device", "width", "height", "nodes", "texts", "images", "svgs", "placeholders", "blocked", "warnings"] as const;

/**
 * Formas de una firma que acaban siendo la misma (copia de `agentsRpc.ts · signatureForms`): tal cual, en NFC y
 * sin caracteres de control o formato (quitados o como espacio). Así «No​va» no esquiva `isChatAgent`.
 */
export function signatureForms(agent: string): string[] {
  const nfc = agent.normalize("NFC");
  const removed = nfc.replace(/[\p{Cc}\p{Cf}]+/gu, "");
  const spaced = nfc.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim();
  return [...new Set([agent, nfc, removed, spaced])];
}

const prefixed = (cause: string) => `${WEB_ERROR_PREFIX}${cause}`;

// ── Parámetros ────────────────────────────────────────────────────────────────────────────────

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
  if (typeof v !== "string" || !NODE_ID.test(v) || RESERVED.has(v)) throw new Error('"parentId" no es un id de nodo válido');
  return v;
}

function coordParam(v: unknown, name: "x" | "y"): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`"${name}" debe ser un número finito`);
  return v;
}

function docIdParam(v: unknown): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string" || v.length > 128) throw new Error('"docId" no es válido');
  return v;
}

// ── Resultado ─────────────────────────────────────────────────────────────────────────────────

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

const isSvgText = (text: string) => {
  const head = text.trimStart().slice(0, 512).toLowerCase();
  return head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"));
};

/**
 * Imágenes que cargó la página → mapa para la conversión. SVG por contenido (nunca por tipo declarado) → vectores;
 * lo demás solo si `sniffImage` lo reconoce y cabe en los topes; `attachments.save` vuelve a validar. Lo que no
 * entra queda ausente del mapa (rectángulo gris con aviso).
 */
async function imagesOf(tree: WebTree, capture: WebCapture, attachments: WebRpcDeps["attachments"]): Promise<Map<number, WebImageRef>> {
  const out = new Map<number, WebImageRef>();
  const counted = new Set<string>();
  let total = 0;
  let used = 0;
  const count = Math.min(tree.images.length, WEB_IMAGE_LIMITS.count);
  for (let i = 0; i < count; i++) {
    const img = capture.images instanceof Map ? capture.images.get(i) : undefined;
    if (!img || !(img.bytes instanceof Uint8Array) || img.bytes.byteLength === 0) continue;
    if (used >= WEB_IMAGE_LIMITS.count) break;
    const bytes = img.bytes;
    if (bytes.byteLength <= WEB_IMAGE_LIMITS.svgChars * 4 && !sniffImage(bytes)) {
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        continue;
      }
      if (text.length <= WEB_IMAGE_LIMITS.svgChars && isSvgText(text)) {
        out.set(i, { svg: text });
        used++;
      }
      continue;
    }
    if (bytes.byteLength > WEB_IMAGE_LIMITS.each) continue;
    const info = sniffImage(bytes);
    if (!info) continue;
    let saved: { id: string; width: number; height: number };
    try {
      saved = await attachments.save(bytes);
    } catch {
      continue;
    }
    // El lote resuelve cada adjunto una vez: el tope total cuenta adjuntos distintos.
    if (!counted.has(saved.id)) {
      if (total + bytes.byteLength > WEB_IMAGE_LIMITS.total) continue;
      counted.add(saved.id);
      total += bytes.byteLength;
    }
    out.set(i, { src: `attachment:${saved.id}`, width: saved.width, height: saved.height });
    used++;
  }
  return out;
}

/** Cadenas de los nodos creados (≥ 3 caracteres): si un error del lote las cita, no se devuelve tal cual. */
function stringsOf(value: unknown, out: Set<string>, depth = 0): Set<string> {
  if (depth > 80) return out;
  if (typeof value === "string") {
    if (value.length >= 3) out.add(value);
  } else if (Array.isArray(value)) {
    for (const v of value) stringsOf(v, out, depth + 1);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value)) stringsOf(v, out, depth + 1);
  }
  return out;
}

const FONT_EXT = { ttf: "ttf", otf: "otf", woff: "woff", woff2: "woff2" } as const;

/** Fuentes capturadas válidas → familias disponibles (minúsculas → nombre) y sus caras, aún sin codificar. */
function ownFontsOf(capture: WebCapture): { families: Map<string, string>; faces: (Omit<FontInput, "data"> & { bytes: Uint8Array })[] } {
  const families = new Map<string, string>();
  const faces: (Omit<FontInput, "data"> & { bytes: Uint8Array })[] = [];
  for (const f of Array.isArray(capture.fonts) ? capture.fonts.slice(0, FONT_CAPTURE_LIMITS.maxFaces) : []) {
    if (!f || typeof f.family !== "string" || !isSafeFont(f.family) || f.family.startsWith("$") || !(f.bytes instanceof Uint8Array)) continue;
    if (!Number.isInteger(f.weight) || f.weight < 1 || f.weight > 1000 || (f.style !== "normal" && f.style !== "italic")) continue;
    const info = sniffFont(f.bytes);
    if (info === "invalid" || info === "collection") continue;
    const key = f.family.toLowerCase();
    const family = families.get(key) ?? f.family;
    families.set(key, family);
    const file = `${family}-${f.weight}${f.style === "italic" ? "-italic" : ""}.${FONT_EXT[info.format]}`;
    faces.push({ family, weight: f.weight, style: f.style, file: isSafeFontFile(file) ? file : `fuente.${FONT_EXT[info.format]}`, bytes: f.bytes });
  }
  return { families, faces };
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// ── RPC ───────────────────────────────────────────────────────────────────────────────────────

export function createWebRpc(deps: WebRpcDeps) {
  const { importer, batch, findSpace, attachments, runner, enabled } = deps;

  /** D9: va primero (chat → solo lectura → grupo → apagada); ni siquiera dice si está activada. */
  const guard = (input: { agent: string; chat?: unknown }) => {
    const forms = signatureForms(input.agent);
    if (input.chat === true || forms.some((a) => runner.isChatAgent(a))) throw new Error(WEB_CHAT_MESSAGE);
    if (forms.some((a) => runner.readOnlyOf(a))) throw new Error(WEB_READ_ONLY_MESSAGE);
    if (forms.some((a) => runner.groupDocOf(a) !== null)) throw new Error(WEB_GROUP_MESSAGE);
    if (!enabled) throw new Error(WEB_DISABLED_MESSAGE);
  };

  const javPorts = (): ReadonlySet<number> => new Set([...JAV_FIXED_PORTS, ...(deps.javPorts?.() ?? [])]);

  async function runWebImport(input: WebImportInput, hooks: WebImportHooks = {}): Promise<ImportWebResult> {
    const agent = typeof input.agent === "string" && input.agent ? input.agent : "Jav Agent";
    guard({ agent, chat: input.chat });

    const target = urlParam(input.url, javPorts());
    const device = deviceParam(input.device);
    const customWidth = widthParam(input.width);
    const selector = selectorParam(input.selector);
    const parent = parentParam(input.parentId);
    let x = coordParam(input.x, "x");
    let y = coordParam(input.y, "y");
    const docId = docIdParam(input.docId);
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

    const req: WebCaptureRequest = { url: target.href, device, ...(customWidth !== undefined ? { width: customWidth } : {}), ...(selector ? { selector } : {}) };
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
      tree = parseWebTree(capture.tree);
    } catch (e) {
      if (e instanceof WebTreeError) throw new Error(prefixed(e.code === "empty" ? EMPTY : TOO_COMPLEX));
      throw new Error(prefixed(TOO_COMPLEX));
    }

    step("images");
    const images = await imagesOf(tree, capture, attachments);
    hooks.signal?.throwIfAborted();

    step("insert");
    if (parent === null && x === undefined && y === undefined) {
      const space = (await findSpace({ ...(docId ? { docId } : {}) })) as { x?: unknown; y?: unknown };
      if (typeof space?.x === "number" && Number.isFinite(space.x)) x = space.x;
      if (typeof space?.y === "number" && Number.isFinite(space.y)) y = space.y;
    }
    hooks.signal?.throwIfAborted();
    const width = customWidth ?? WEB_DEVICES[device].width;
    const name = webImportName(target.host, device, width, selector);
    const blocked = Number.isInteger(capture.blocked) && capture.blocked > 0 ? capture.blocked : 0;

    const convert = (fonts?: ReadonlyMap<string, string>): ReturnType<typeof webImportOp> => {
      try {
        const options = { name, images, element: !!selector, blocked, ...(x !== undefined ? { x } : {}), ...(y !== undefined ? { y } : {}), ...(fonts ? { fonts } : {}) };
        return webImportOp(tree, options, parent);
      } catch (e) {
        if (e instanceof WebTreeError) throw new Error(prefixed(e.code === "empty" ? EMPTY : TOO_COMPLEX));
        throw new Error(prefixed(TOO_COMPLEX));
      }
    };
    const own = input.embedFonts === true && deps.setFonts && deps.fontIds ? ownFontsOf(capture) : null;
    let converted = own && own.faces.length > 0 ? convert(own.families) : convert();
    const used = new Set(converted.fonts.map((f) => f.toLowerCase()));
    const add: FontInput[] = (own?.faces ?? [])
      .filter((f) => used.has(f.family.toLowerCase()))
      .map(({ bytes, ...f }) => ({ ...f, data: encodeBase64(bytes) }));
    /** Caras que esta importación añadió al documento: si no llega a insertar las capas, se quitan. */
    let added: string[] = [];
    if (add.length > 0) {
      hooks.signal?.throwIfAborted();
      try {
        // Antes que las capas (así ⌘Z quita el frame y los textos llegan con su fuente). Si no caben (topes del
        // documento, una cara igual con otro archivo), la importación sigue con Inter y el aviso de siempre.
        const before = new Set(await deps.fontIds!(docId));
        const res = (await deps.setFonts!({ add, agent, ...(docId ? { docId } : {}) })) as { ids?: unknown };
        added = Array.isArray(res?.ids) ? res.ids.filter((i): i is string => typeof i === "string" && !before.has(i)) : [];
      } catch {
        converted = convert();
      }
    }
    const rollback = async () => {
      if (added.length === 0) return;
      await deps.setFonts!({ remove: added, agent, ...(docId ? { docId } : {}) }).catch(() => {});
    };
    const { op, warnings, stats } = converted;
    if (op.op !== "insert") throw new Error("webImportOp no devolvió un insert");

    // Solo lo que el lote entiende: firma, documento y etiqueta. Nada de la página viaja fuera de `ops`.
    const params: Params = { ops: [{ ...op, as: ALIAS }], intent: IMPORT_WEB_LABEL, agent };
    if (docId) params.docId = docId;
    let result: { bindings?: Record<string, string> };
    try {
      // Cancelada durante `findSpace`, la conversión o la subida de fuentes: nada se queda en el documento.
      hooks.signal?.throwIfAborted();
      result = (await batch(params)) as { bindings?: Record<string, string> };
    } catch (e) {
      await rollback();
      if (hooks.signal?.aborted) throw e;
      // S10: un error de validación podría citar un valor del nodo (texto de la página): entonces, genérico.
      const message = errorMessage(e);
      const leaks = [...stringsOf(op.node, new Set())].some((s) => message.includes(s));
      throw new Error(prefixed(leaks ? BATCH_FAILED : message));
    }
    const id = result?.bindings?.[ALIAS];
    if (typeof id !== "string") throw new Error("el lote no devolvió el id del frame importado");

    const node = op.node as { width?: unknown; height?: unknown };
    const out: ImportWebResult = {
      id,
      name,
      origin: originOf(capture.origin, target.origin),
      device,
      width: typeof node.width === "number" ? node.width : width,
      height: typeof node.height === "number" ? node.height : 0,
      nodes: stats.nodes,
      texts: stats.texts,
      images: stats.images,
      svgs: stats.svgs,
      placeholders: stats.placeholders,
      blocked,
      warnings: warnings.filter((w) => typeof w === "string").slice(0, 8),
    };
    return out;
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
          agent: typeof p.agent === "string" ? p.agent : "Jav Agent",
          chat: p.chat,
        });
      },
    },
  };
}

export type WebRpc = ReturnType<typeof createWebRpc>;
export { RESULT_KEYS as IMPORT_WEB_RESULT_KEYS };
