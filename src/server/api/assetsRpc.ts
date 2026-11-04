import { oneLine } from "../../core/agents/variants.ts";
import type { Zone } from "../../core/agents/zones.ts";
import {
  ASSET_BATCH_LABEL,
  ASSET_CHAT_MESSAGE,
  ASSET_GROUP_MESSAGE,
  ASSET_JOB_ID_RE,
  ASSET_LIMITS,
  ASSET_SIZES,
  AssetError,
  assetBox,
  cleanPrompt,
  GENERATED_IMAGE_NAME,
  stockNodeName,
  UNSPLASH_HOME,
  type AssetErrorCode,
  type AssetJobKind,
  type AssetJobView,
  type AssetProviderId,
  type AssetProvidersStatus,
  type AssetSize,
  type IconStyle,
  type StockPhoto,
  type VectorDetail,
} from "../../core/assets/assets.ts";
import { TRACE_LIMITS } from "../../core/assets/trace.ts";
import { libraryPageOf } from "../../core/library/shared.ts";
import { sniffImage } from "../../core/model/imageInfo.ts";
import { isSafeColor } from "../../core/model/safe.ts";
import { isDescendant, locate } from "../../core/model/tree.ts";
import type { JavDocument, JavNode } from "../../core/model/types.ts";
import type { AssetJobs } from "../assets/jobs.ts";
import type { AssetProviders } from "../assets/providers.ts";
import type { EditorBridge } from "./rpc.ts";
import { BATCH_GUARD } from "./batchGuard.ts";
import { READ_ONLY_MESSAGE } from "./styles.ts";
import { signatureForms } from "./webRpc.ts";

/**
 * Generación de assets (spec 034 · D7, D12–D15): la única puerta entre el editor/MCP y `server/assets`.
 * - **Quién** (S2), primera línea de cada método, antes de validar parámetros, mirar la configuración o crear un
 *   trabajo: Crítico/juez (`readOnlyOf`) → red con firma de grupo → chat sin `assetsAllowedOf` → `JAV_ASSETS=0`.
 * - **Dónde** (D14): colocación calculada aquí con el documento; zona y librería comprobadas antes de trabajar.
 * - **Cómo entra** (S9): bytes por `sniffImage` + `attachments.save`, un lote por `batch` (zod, `safe.ts`, zonas,
 *   solo lectura, firma, un ⌘Z) y el trabajo se quita en el mismo turno en que el lote confirma (D8).
 * - **Qué vuelve:** `AssetResult` construido aquí con lista blanca de claves; nunca el prompt.
 * - Lo que devuelve el editor por el puente (quitar fondo, vectorizar) es dato hostil y se revalida (D15).
 */

type Params = Record<string, unknown>;

export interface AssetsRpcDeps {
  providers: AssetProviders;
  jobs: AssetJobs;
  /** false con `JAV_ASSETS=0`. */
  enabled: boolean;
  /** El `batch` de `createRpc`. */
  batch(p: Params): Promise<unknown>;
  /** El `findSpace` de `createRpc`. */
  findSpace(p: Params): Promise<unknown>;
  /** Documento por id (o el activo) con su id real. */
  getDocument(docId?: string): Promise<{ id: string; doc: JavDocument }>;
  attachments: { save(b: Uint8Array): Promise<{ id: string; width: number; height: number }>; read(id: string): Promise<Uint8Array | null> };
  bridge: EditorBridge;
  runner: {
    isChatAgent(a: string): boolean;
    readOnlyOf(a: string): boolean;
    groupDocOf(a: string): string | null;
    zoneOf(a: string, docId: string): Zone | null;
    assetsAllowedOf(a: string): boolean;
    threadIdOf(a: string): string | null;
  };
  /** D7: encarga el icono a un hilo (T3: `agents.submit` + `iconTaskMessage`). */
  commissionIcon(i: { jobId: string; prompt: string; style: IconStyle; threadId?: string; provider?: string }): Promise<{ threadId: string }>;
  /** Reloj (pruebas); por defecto `Date.now`. */
  now?: () => number;
}

export interface AssetCaller {
  agent: string;
  chat?: unknown;
}

export interface AssetResult {
  id: string;
  name: string;
  width: number;
  height: number;
  jobId: string;
  warnings: string[];
  provider?: AssetProviderId;
  pixels?: { width: number; height: number };
  attribution?: { photographer: string; profileUrl: string; unsplashUrl: string };
  paths?: number;
  points?: number;
}

export interface StockSearchResult {
  results: (StockPhoto & { thumb?: string })[];
  total: number;
  page: number;
  pages: number;
}

/** Cómo acabó un trabajo, para el `assets:done` que manda `messages.ts`. */
export interface AssetDone {
  ok: boolean;
  id?: string;
  error?: string;
  code?: AssetErrorCode;
}

export const ASSET_READ_ONLY_MESSAGE = READ_ONLY_MESSAGE;
export const ASSET_ZONE_MESSAGE = "Esa imagen está fuera de tu zona.";
export const ASSET_GROUP_DOC_MESSAGE = "Un agente en paralelo solo puede cambiar el documento de su grupo.";
export const ASSET_LIBRARY_MESSAGE = "Esta imagen es de una librería: cámbiala en su documento.";
export const ASSET_ICON_CHAT_MESSAGE = "Los agentes del chat no pueden encargar iconos a otro agente; dibuja el SVG y usa jav_import_svg.";
export const ASSET_PARENT_GONE_WARNING = "El frame de destino ya no existe; la imagen quedó en la página.";
export const ASSET_TRIMMED_WARNING = "Se simplificó el vector para no pasar de 40 000 puntos.";
export const ICON_JOB_MISSING = "Ese encargo de icono no existe o ya terminó.";
const BATCH_FAILED = "No se pudieron crear las capas en el documento.";

/** Claves exactas de `AssetResult` (prueba de lista blanca). */
export const ASSET_RESULT_KEYS = ["id", "name", "width", "height", "jobId", "warnings", "provider", "pixels", "attribution", "paths", "points"] as const;

export const ICON_BOX = 24;
/** Tope de subtrayectos y de puntos por trazado del vector (D10). */
export const VECTOR_LIMITS = { maxSubpaths: 100, maxPathPoints: 5000, maxPoints: TRACE_LIMITS.maxPoints, maxNodes: TRACE_LIMITS.maxNodes, minColors: TRACE_LIMITS.minColors, maxColors: TRACE_LIMITS.maxColors } as const;

const NET_KINDS: ReadonlySet<AssetJobKind> = new Set(["image", "stock"]);
const NODE_ID = /^[\w-]{1,128}$/;
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);
const PHOTO_ID = /^[\w-]{1,32}$/;
const THREAD_ID = /^[\w-]{1,64}$/;
const PROVIDER_NAME = /^[\w-]{1,32}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const DATA_RASTER = /^data:image\/(?:png|jpeg|gif|webp);base64,/;
const ATTACHMENT_SRC = /^attachment:([\w-]{1,128})$/;
const ORIENTATIONS = new Set(["landscape", "portrait", "squarish"]);
const MAX_STOCK_PAGE = 100;
const MAX_NAME = 60;
const HOUR_MS = 60 * 60_000;
const ALIAS = "asset";

// ── Errores ──────────────────────────────────────────────────────────────────────────────────

const forbidden = (message: string) => new AssetError("forbidden", message);

/** Lo que no es del catálogo se convierte en `provider`: nunca sale un texto de un tercero. */
function asAssetError(e: unknown, signal?: AbortSignal): AssetError {
  if (signal?.aborted && signal.reason instanceof AssetError) return signal.reason;
  if (e instanceof AssetError) return e;
  return new AssetError("provider");
}

/** Para `assets:done` y el MCP: mensaje y código si es del catálogo. */
export function assetDoneOf(e: unknown): AssetDone {
  if (e instanceof AssetError) return { ok: false, error: e.message, code: e.code };
  return { ok: false, error: e instanceof Error ? e.message : String(e) };
}

// ── Parámetros ───────────────────────────────────────────────────────────────────────────────

function nodeIdParam(v: unknown, name: string): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !NODE_ID.test(v) || RESERVED.has(v)) throw new Error(`"${name}" no es un id de nodo válido`);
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

function enumParam<T extends string>(v: unknown, allowed: readonly T[], fallback: T, name: string): T {
  if (v === undefined || v === null || v === "") return fallback;
  if (typeof v !== "string" || !(allowed as readonly string[]).includes(v)) throw new Error(`"${name}" debe ser uno de: ${allowed.join(", ")}`);
  return v as T;
}

function colorsParam(v: unknown): number {
  if (v === undefined || v === null) return 6;
  if (typeof v !== "number" || !Number.isInteger(v) || v < VECTOR_LIMITS.minColors || v > VECTOR_LIMITS.maxColors) {
    throw new Error(`"colors" debe ser un entero entre ${VECTOR_LIMITS.minColors} y ${VECTOR_LIMITS.maxColors}`);
  }
  return v;
}

function boolParam(v: unknown, fallback: boolean, name: string): boolean {
  if (v === undefined || v === null) return fallback;
  if (typeof v !== "boolean") throw new Error(`"${name}" debe ser true o false`);
  return v;
}

function pageParam(v: unknown): number {
  if (v === undefined || v === null) return 1;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > MAX_STOCK_PAGE) throw new Error(`"page" debe ser un entero entre 1 y ${MAX_STOCK_PAGE}`);
  return v;
}

const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

// ── Bytes ────────────────────────────────────────────────────────────────────────────────────

function decodeBase64(text: unknown, maxBytes: number): Uint8Array {
  if (typeof text !== "string" || !text || text.length > Math.ceil((maxBytes * 4) / 3) + 4 || !BASE64.test(text)) throw new AssetError("badImage");
  return new Uint8Array(Buffer.from(text, "base64"));
}

const toBase64 = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("base64");

/** Imagen recibida → raster válido con topes de lado y píxeles (S5). */
function checkRaster(bytes: Uint8Array, maxBytes: number): { width: number; height: number; type: string } {
  if (bytes.byteLength > maxBytes) throw new AssetError("tooBig");
  const info = sniffImage(bytes);
  if (!info) throw new AssetError("badImage");
  if (info.width < 1 || info.height < 1 || info.width > ASSET_LIMITS.maxSide || info.height > ASSET_LIMITS.maxSide || info.width * info.height > ASSET_LIMITS.maxPixels) {
    throw new AssetError("tooBig");
  }
  return info;
}

// ── Documento ────────────────────────────────────────────────────────────────────────────────

interface Placement {
  pageId: string;
  parentId: string | null;
  /** Coordenadas del insert (ausentes en auto layout: al final del flujo). */
  x?: number;
  y?: number;
  /** Caja del placeholder (relativa al padre o a la raíz). */
  box: { x: number; y: number; width: number; height: number };
}

const isAutoLayout = (n: JavNode) => typeof n.layout === "string" && n.layout !== "none";

/** Cadenas de los nodos que entran (≥ 3 caracteres): si un error del lote las cita, se devuelve uno genérico. */
function leaks(message: string, strings: readonly string[]): boolean {
  return strings.some((s) => s.length >= 3 && message.includes(s));
}

// ── Vector del editor (D10, S9) ──────────────────────────────────────────────────────────────

const isPlain = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const pair = (v: unknown): [number, number] | undefined => (Array.isArray(v) && v.length === 2 && finite(v[0]) && finite(v[1]) ? [v[0], v[1]] : undefined);

/**
 * El `node` que devuelve el editor solo se acepta si es un frame con hijos `path` dentro de los topes y colores
 * sólidos seguros; se reconstruye campo a campo (nada más del objeto llega al lote).
 */
export function cleanVectorNode(raw: unknown, place: { name: string; width: number; height: number }): { node: Record<string, unknown>; paths: number; points: number } {
  const bad = () => new AssetError("provider");
  if (!isPlain(raw) || raw.type !== "frame" || !Array.isArray(raw.children)) throw bad();
  const kids = raw.children;
  if (kids.length < 1 || kids.length > VECTOR_LIMITS.maxNodes - 1) throw bad();
  const fw = num(raw.width, place.width);
  const fh = num(raw.height, place.height);
  if (fw <= 0 || fh <= 0) throw bad();
  const sx = place.width / fw;
  const sy = place.height / fh;
  let points = 0;
  const children = kids.map((k) => {
    if (!isPlain(k) || k.type !== "path" || typeof k.fill !== "string" || k.fill.startsWith("$") || !isSafeColor(k.fill)) throw bad();
    if (!Array.isArray(k.paths) || k.paths.length < 1 || k.paths.length > VECTOR_LIMITS.maxSubpaths) throw bad();
    let inPath = 0;
    const paths = k.paths.map((sp) => {
      if (!isPlain(sp) || !Array.isArray(sp.points)) throw bad();
      inPath += sp.points.length;
      if (inPath > VECTOR_LIMITS.maxPathPoints) throw bad();
      const pts = sp.points.map((p) => {
        if (!isPlain(p) || !finite(p.x) || !finite(p.y)) throw bad();
        const out: Record<string, unknown> = { x: p.x, y: p.y };
        const i = pair(p.in);
        const o = pair(p.out);
        if (i) out.in = i;
        if (o) out.out = o;
        if (p.type === "smooth" || p.type === "corner") out.type = p.type;
        return out;
      });
      return sp.closed === true ? { points: pts, closed: true } : { points: pts };
    });
    points += inPath;
    if (points > VECTOR_LIMITS.maxPoints) throw bad();
    const vb = Array.isArray(k.viewBox) && k.viewBox.length === 4 && k.viewBox.every(finite) ? (k.viewBox as number[]) : null;
    if (!vb || vb[2]! <= 0 || vb[3]! <= 0) throw bad();
    const child: Record<string, unknown> = {
      type: "path",
      name: typeof k.name === "string" ? oneLine(k.name, MAX_NAME) || "Color" : "Color",
      x: num(k.x, 0) * sx,
      y: num(k.y, 0) * sy,
      width: Math.max(1, num(k.width, fw) * sx),
      height: Math.max(1, num(k.height, fh) * sy),
      viewBox: [vb[0], vb[1], vb[2], vb[3]],
      paths,
      fillRule: k.fillRule === "nonzero" ? "nonzero" : "evenodd",
      fill: k.fill,
    };
    return child;
  });
  return { node: { type: "frame", name: place.name, width: place.width, height: place.height, clip: true, children }, paths: children.length, points };
}

/** Campos de colocación del original que conserva el vector (mismo sitio, D10). */
const PLACEMENT_KEYS = ["x", "y", "rotation", "flipX", "flipY", "absolute", "constraintX", "constraintY", "opacity", "visible", "width", "height", "minWidth", "maxWidth", "minHeight", "maxHeight", "locked", "slotOf", "bind", "theme"] as const;

// ── RPC ──────────────────────────────────────────────────────────────────────────────────────

export function createAssetsRpc(d: AssetsRpcDeps) {
  const { providers, jobs, runner } = d;
  const now = d.now ?? Date.now;
  /** D13: generaciones en la nube por agente del chat en la última hora. */
  const chatCloud = new Map<string, number[]>();

  const agentOf = (c: AssetCaller) => (typeof c.agent === "string" && c.agent ? c.agent : "Jav Agent");
  const firstOf = <T>(forms: string[], f: (a: string) => T | null): T | null => {
    for (const a of forms) {
      const v = f(a);
      if (v !== null && v !== undefined) return v;
    }
    return null;
  };

  /** S2: va primero, antes de validar nada. */
  function guard(kind: AssetJobKind, caller: AssetCaller): void {
    const forms = signatureForms(agentOf(caller));
    if (forms.some((a) => runner.readOnlyOf(a))) throw forbidden(ASSET_READ_ONLY_MESSAGE);
    const chat = caller.chat === true || forms.some((a) => runner.isChatAgent(a));
    if (NET_KINDS.has(kind)) {
      if (forms.some((a) => runner.groupDocOf(a) !== null)) throw forbidden(ASSET_GROUP_MESSAGE);
      if (chat) {
        const chatForms = forms.filter((a) => runner.isChatAgent(a));
        const allowed = chatForms.length > 0 ? chatForms.every((a) => runner.assetsAllowedOf(a)) : forms.some((a) => runner.assetsAllowedOf(a));
        if (!allowed) throw forbidden(ASSET_CHAT_MESSAGE);
      }
    } else if (kind === "icon") {
      if (forms.some((a) => runner.groupDocOf(a) !== null)) throw forbidden(ASSET_GROUP_MESSAGE);
      if (chat) throw forbidden(ASSET_ICON_CHAT_MESSAGE);
    }
    if (!d.enabled) throw new AssetError("disabled");
  }

  /** Documento + comprobaciones de grupo antes de trabajar. */
  async function docFor(agent: string, docId: string | undefined) {
    const got = await d.getDocument(docId);
    const forms = signatureForms(agent);
    const groupDoc = firstOf(forms, (a) => runner.groupDocOf(a));
    if (groupDoc !== null && groupDoc !== got.id) throw forbidden(ASSET_GROUP_DOC_MESSAGE);
    return got;
  }

  /** D14: dónde cae una imagen de `w`×`h` (padre seleccionado, coordenadas dadas o `findSpace`). */
  async function place(doc: JavDocument, docId: string, parentId: string | null, w: number, h: number, x?: number, y?: number, fixedPage?: string): Promise<Placement> {
    if (parentId) {
      const found = locate(doc, parentId);
      if (!found) throw new AssetError("notFound");
      if (found.node.type !== "frame") throw new Error('"parentId" debe ser un frame');
      if (libraryPageOf(doc, parentId)) throw forbidden(ASSET_LIBRARY_MESSAGE);
      const pw = num(found.node.width, w);
      const ph = num(found.node.height, h);
      const cx = Math.round((pw - w) / 2);
      const cy = Math.round((ph - h) / 2);
      if (isAutoLayout(found.node) && x === undefined && y === undefined) {
        return { pageId: found.page.id, parentId, box: { x: cx, y: cy, width: w, height: h } };
      }
      const px = x ?? cx;
      const py = y ?? cy;
      return { pageId: found.page.id, parentId, x: px, y: py, box: { x: px, y: py, width: w, height: h } };
    }
    const space = (await d.findSpace({ docId, page: fixedPage, width: w, height: h })) as { x?: unknown; y?: unknown; page?: unknown };
    const pageId = typeof space?.page === "string" ? space.page : doc.pages[0]?.id;
    if (!pageId) throw new AssetError("notFound");
    const px = x ?? num(space?.x, 0);
    const py = y ?? num(space?.y, 0);
    return { pageId, parentId: null, x: px, y: py, box: { x: px, y: py, width: w, height: h } };
  }

  /** Al terminar: si el padre desapareció, a la raíz de su página con aviso (D14). */
  async function settlePlacement(docId: string, p: Placement, warnings: string[]): Promise<Placement> {
    if (!p.parentId) return p;
    const { doc } = await d.getDocument(docId);
    const found = locate(doc, p.parentId);
    if (found && found.node.type === "frame") return p;
    warnings.push(ASSET_PARENT_GONE_WARNING);
    const space = (await d.findSpace({ docId, page: p.pageId, width: p.box.width, height: p.box.height })) as { x?: unknown; y?: unknown };
    const x = num(space?.x, 0);
    const y = num(space?.y, 0);
    return { pageId: p.pageId, parentId: null, x, y, box: { ...p.box, x, y } };
  }

  /** Un lote; los errores que citan textos de terceros salen genéricos. */
  async function commit(params: Params, thirdParty: readonly string[], guard?: (doc: JavDocument) => void): Promise<{ bindings?: Record<string, string>; warnings?: unknown }> {
    try {
      return ((await d.batch({ ...params, [BATCH_GUARD]: guard })) ?? {}) as { bindings?: Record<string, string>; warnings?: unknown };
    } catch (e) {
      if (e instanceof AssetError) throw e;
      const message = e instanceof Error ? e.message : String(e);
      throw new Error(leaks(message, thirdParty) ? BATCH_FAILED : message);
    }
  }

  const batchWarnings = (r: { warnings?: unknown }) => (Array.isArray(r.warnings) ? r.warnings.filter((w): w is string => typeof w === "string").slice(0, 8) : []);

  /**
   * Corre un trabajo: si algo falla, el trabajo se cierra con su código y el error sale del catálogo (salvo los del
   * lote, que son de Jav). `finish` va en el mismo turno en que el lote confirma.
   */
  async function runJob<T>(view: AssetJobView, signal: AbortSignal, work: () => Promise<{ result: T; nodeId: string }>): Promise<T> {
    try {
      const { result, nodeId } = await work();
      jobs.finish(view.id, nodeId);
      return result;
    } catch (e) {
      // Cancelado o vencido: manda el motivo de la señal (el trabajo ya no está).
      if (signal.aborted && signal.reason instanceof AssetError) throw signal.reason;
      jobs.fail(view.id, e instanceof AssetError ? e.code : "provider");
      throw e;
    }
  }

  /** Llamada a un tercero (proveedor o editor): lo que no sea del catálogo sale como `provider`. */
  const third = <T>(p: Promise<T>, signal: AbortSignal): Promise<T> => untilAborted(p, signal).catch((e: unknown) => {
    throw asAssetError(e, signal);
  });

  /** Espera a la señal: cancelar corta la espera (la respuesta tardía se ignora). */
  function untilAborted<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
    if (signal.aborted) return Promise.reject(signal.reason);
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
      p.then(
        (v) => {
          signal.removeEventListener("abort", onAbort);
          resolve(v);
        },
        (e) => {
          signal.removeEventListener("abort", onAbort);
          reject(e);
        },
      );
    });
  }

  const byOf = (agent: string) => oneLine(agent, MAX_NAME) || "Jav Agent";

  function chatCloudCheck(agent: string): void {
    const forms = signatureForms(agent);
    if (!forms.some((a) => runner.isChatAgent(a))) return;
    const key = forms.find((a) => runner.isChatAgent(a)) ?? agent;
    const t = now();
    const recent = (chatCloud.get(key) ?? []).filter((s) => t - s < HOUR_MS);
    if (recent.length >= ASSET_LIMITS.cloudPerHourChat) {
      chatCloud.set(key, recent);
      throw new AssetError("rate");
    }
    recent.push(t);
    chatCloud.set(key, recent);
  }

  function insertOp(kind: AssetJobKind, p: Placement, node: Record<string, unknown>): Params {
    const n: Record<string, unknown> = { ...node };
    if (p.x !== undefined) n.x = p.x;
    if (p.y !== undefined) n.y = p.y;
    const op: Params = { op: "insert", page: p.pageId, node: n, as: ALIAS };
    if (p.parentId) op.parent = p.parentId;
    void kind;
    return op;
  }

  /** Imagen procesable (D15): `image` con `src` guardado en Jav, fuera de librerías y de la zona ajena. */
  async function targetImage(agent: string, docId: string | undefined, id: string) {
    const { id: realDoc, doc } = await docFor(agent, docId);
    const found = locate(doc, id);
    if (!found) throw new AssetError("notFound");
    if (found.node.type !== "image") throw new AssetError("target");
    if (libraryPageOf(doc, id)) throw forbidden(ASSET_LIBRARY_MESSAGE);
    const zone = firstOf(signatureForms(agent), (a) => runner.zoneOf(a, realDoc));
    if (zone) {
      const container = locate(doc, zone.zoneId)?.node;
      if (!container || !isDescendant(container, id)) throw forbidden(ASSET_ZONE_MESSAGE);
    }
    return { docId: realDoc, doc, found };
  }

  async function imageBytes(src: unknown): Promise<Uint8Array> {
    if (typeof src !== "string") throw new AssetError("target");
    let bytes: Uint8Array | null = null;
    if (DATA_RASTER.test(src)) {
      bytes = decodeBase64(src.slice(src.indexOf(",") + 1), ASSET_LIMITS.imageBytes);
    } else {
      const m = ATTACHMENT_SRC.exec(src);
      if (!m) throw new AssetError("target");
      bytes = await d.attachments.read(m[1]!);
      if (!bytes) throw new AssetError("target");
    }
    checkRaster(bytes, ASSET_LIMITS.imageBytes);
    return bytes;
  }

  // ── Métodos ────────────────────────────────────────────────────────────────────────────────

  async function generateImage(i: AssetCaller & { prompt: unknown; provider?: unknown; size?: unknown; parentId?: unknown; replaceId?: unknown; x?: unknown; y?: unknown; docId?: unknown }): Promise<AssetResult> {
    guard("image", i);
    const agent = agentOf(i);
    const prompt = cleanPrompt(i.prompt, ASSET_LIMITS.promptChars);
    const wanted = i.provider === undefined || i.provider === null || i.provider === "" ? null : enumParam<AssetProviderId>(i.provider, ["local", "openai"], "local", "provider");
    const size = enumParam<AssetSize>(i.size, ["square", "landscape", "portrait"], "square", "size");
    const parentId = nodeIdParam(i.parentId, "parentId");
    const replaceId = nodeIdParam(i.replaceId, "replaceId");
    const x = coordParam(i.x, "x");
    const y = coordParam(i.y, "y");
    const docId = docIdParam(i.docId);

    const provider = wanted ? providers.image(wanted) : (providers.image("local") ?? providers.image("openai"));
    if (!provider) throw new AssetError("notConfigured");
    const [pw, ph] = ASSET_SIZES[size][provider.id];
    const box = assetBox(pw, ph);

    const got = await docFor(agent, docId);
    let target: { pageId: string; src: unknown } | null = null;
    let placement: Placement | null = null;
    if (replaceId) {
      const t = await targetImage(agent, got.id, replaceId);
      target = { pageId: t.found.page.id, src: t.found.node.src };
    } else {
      placement = await place(got.doc, got.id, parentId, box.width, box.height, x, y);
    }
    if (provider.id === "openai") chatCloudCheck(agent);

    const { view, signal } = jobs.start({
      kind: "image",
      docId: got.id,
      pageId: target?.pageId ?? placement!.pageId,
      parentId: placement?.parentId ?? null,
      targetId: replaceId,
      box: placement?.box ?? null,
      by: byOf(agent),
      owner: agent,
      timeoutMs: provider.id === "local" ? ASSET_LIMITS.localMs : ASSET_LIMITS.cloudMs,
    });
    return runJob<AssetResult>(view, signal, async () => {
      jobs.step(view.id, "running");
      const image = await third(provider.generate({ prompt, size, signal, onProgress: (p) => jobs.progress(view.id, p) }), signal);
      const info = checkRaster(image.bytes, ASSET_LIMITS.canvasBytes);
      const saved = await d.attachments.save(image.bytes);
      signal.throwIfAborted();
      const warnings: string[] = [];
      const label = ASSET_BATCH_LABEL.image;
      if (replaceId) {
        const t = await targetImage(agent, got.id, replaceId);
        signal.throwIfAborted();
        const res = await commit({ ops: [{ op: "update", id: replaceId, props: { src: `attachment:${saved.id}` } }], intent: label, agent, docId: got.id }, [], (doc) => {
          signal.throwIfAborted();
          if (replaceId && locate(doc, replaceId)?.node.src !== target?.src) throw new AssetError("notFound");
        });
        warnings.push(...batchWarnings(res));
        return {
          nodeId: replaceId,
          result: { id: replaceId, name: typeof t.found.node.name === "string" ? t.found.node.name : GENERATED_IMAGE_NAME, width: num(t.found.node.width, box.width), height: num(t.found.node.height, box.height), jobId: view.id, warnings, provider: provider.id, pixels: { width: info.width, height: info.height } },
        };
      }
      const p = await settlePlacement(got.id, placement!, warnings);
      signal.throwIfAborted();
      const node = { type: "image", name: GENERATED_IMAGE_NAME, src: `attachment:${saved.id}`, width: box.width, height: box.height };
      const res = await commit({ ops: [insertOp("image", p, node)], intent: label, agent, docId: got.id }, [], (doc) => {
          signal.throwIfAborted();
          if (replaceId && locate(doc, replaceId)?.node.src !== target?.src) throw new AssetError("notFound");
        });
      const id = res.bindings?.[ALIAS];
      if (typeof id !== "string") throw new Error("el lote no devolvió el id de la imagen");
      warnings.push(...batchWarnings(res));
      return { nodeId: id, result: { id, name: GENERATED_IMAGE_NAME, width: box.width, height: box.height, jobId: view.id, warnings, provider: provider.id, pixels: { width: info.width, height: info.height } } };
    });
  }

  async function stockSearch(i: AssetCaller & { query: unknown; orientation?: unknown; page?: unknown; thumbs: boolean }): Promise<StockSearchResult> {
    guard("stock", i);
    const query = cleanPrompt(i.query, ASSET_LIMITS.queryChars);
    let orientation: "landscape" | "portrait" | "squarish" | undefined;
    if (i.orientation !== undefined && i.orientation !== null && i.orientation !== "" && i.orientation !== "all") {
      if (typeof i.orientation !== "string" || !ORIENTATIONS.has(i.orientation)) throw new Error('"orientation" debe ser landscape, portrait o squarish');
      orientation = i.orientation as "landscape" | "portrait" | "squarish";
    }
    const page = pageParam(i.page);
    const stock = providers.stock;
    if (!stock) throw new AssetError("notConfigured");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new AssetError("timeout")), ASSET_LIMITS.stockMs);
    try {
      const res = await stock.search({ query, page, signal: controller.signal, ...(orientation ? { orientation } : {}) });
      const results = (Array.isArray(res.results) ? res.results : []).slice(0, ASSET_LIMITS.perPage).map((r) => {
        const photo: StockPhoto & { thumb?: string } = {
          photoId: r.photoId,
          description: r.description,
          photographer: r.photographer,
          username: r.username,
          profileUrl: r.profileUrl,
          width: r.width,
          height: r.height,
          color: r.color,
        };
        if (i.thumbs && r.thumb instanceof Uint8Array && r.thumb.byteLength <= ASSET_LIMITS.thumbBytes) {
          const info = sniffImage(r.thumb);
          if (info) photo.thumb = `data:image/${info.type};base64,${toBase64(r.thumb)}`;
        }
        return photo;
      });
      const pages = Number.isInteger(res.pages) && res.pages >= 0 ? res.pages : 0;
      const total = Number.isInteger(res.total) && res.total >= 0 ? res.total : results.length;
      return { results, total, page, pages };
    } catch (e) {
      throw asAssetError(e, controller.signal);
    } finally {
      clearTimeout(timer);
    }
  }

  async function stockInsert(i: AssetCaller & { photoId: unknown; parentId?: unknown; x?: unknown; y?: unknown; docId?: unknown }): Promise<AssetResult> {
    guard("stock", i);
    const agent = agentOf(i);
    if (typeof i.photoId !== "string" || !PHOTO_ID.test(i.photoId)) throw new Error('"photoId" no es válido');
    const photoId = i.photoId;
    const parentId = nodeIdParam(i.parentId, "parentId");
    const x = coordParam(i.x, "x");
    const y = coordParam(i.y, "y");
    const docId = docIdParam(i.docId);
    const stock = providers.stock;
    if (!stock) throw new AssetError("notConfigured");

    const got = await docFor(agent, docId);
    // Caja provisional hasta conocer las medidas de la foto.
    const first = assetBox(1200, 800);
    let placement = await place(got.doc, got.id, parentId, first.width, first.height, x, y);
    const { view, signal } = jobs.start({
      kind: "stock",
      docId: got.id,
      pageId: placement.pageId,
      parentId: placement.parentId,
      targetId: null,
      box: placement.box,
      by: byOf(agent),
      owner: agent,
      timeoutMs: ASSET_LIMITS.stockMs,
    });
    return runJob<AssetResult>(view, signal, async () => {
      jobs.step(view.id, "running");
      const got2 = await third(stock.fetchPhoto(photoId, signal), signal);
      const info = checkRaster(got2.bytes, ASSET_LIMITS.canvasBytes);
      const box = assetBox(info.width, info.height);
      const saved = await d.attachments.save(got2.bytes);
      signal.throwIfAborted();
      const warnings: string[] = [];
      // Medidas reales: se recoloca con el documento de ahora (el padre puede haber desaparecido, D14).
      const { doc } = await d.getDocument(got.id);
      const parentAlive = placement.parentId ? locate(doc, placement.parentId)?.node.type === "frame" : false;
      if (placement.parentId && !parentAlive) warnings.push(ASSET_PARENT_GONE_WARNING);
      placement = await place(doc, got.id, parentAlive ? placement.parentId : null, box.width, box.height, x, y, placement.pageId);
      jobs.setBox(view.id, placement.box, placement.parentId);
      signal.throwIfAborted();
      const name = stockNodeName(got2.photo.photographer);
      const node = { type: "image", name, src: `attachment:${saved.id}`, width: box.width, height: box.height };
      const res = await commit({ ops: [insertOp("stock", placement, node)], intent: ASSET_BATCH_LABEL.stock, agent, docId: got.id }, [name, got2.photo.photographer, got2.photo.description], () => signal.throwIfAborted());
      const id = res.bindings?.[ALIAS];
      if (typeof id !== "string") throw new Error("el lote no devolvió el id de la foto");
      warnings.push(...batchWarnings(res));
      return {
        nodeId: id,
        result: {
          id,
          name,
          width: box.width,
          height: box.height,
          jobId: view.id,
          warnings,
          pixels: { width: info.width, height: info.height },
          attribution: { photographer: got2.photo.photographer, profileUrl: got2.photo.profileUrl, unsplashUrl: UNSPLASH_HOME },
        },
      };
    });
  }

  async function icon(i: AssetCaller & { prompt: unknown; style?: unknown; parentId?: unknown; threadId?: unknown; provider?: unknown; docId?: unknown }): Promise<{ jobId: string; threadId: string }> {
    guard("icon", i);
    const agent = agentOf(i);
    const prompt = cleanPrompt(i.prompt, ASSET_LIMITS.iconPromptChars);
    const style = enumParam<IconStyle>(i.style, ["outline", "filled"], "outline", "style");
    const parentId = nodeIdParam(i.parentId, "parentId");
    let threadId: string | undefined;
    if (i.threadId !== undefined && i.threadId !== null && i.threadId !== "") {
      if (typeof i.threadId !== "string" || !THREAD_ID.test(i.threadId)) throw new Error('"threadId" no es válido');
      threadId = i.threadId;
    }
    let provider: string | undefined;
    if (i.provider !== undefined && i.provider !== null && i.provider !== "") {
      if (typeof i.provider !== "string" || !PROVIDER_NAME.test(i.provider)) throw new Error('"provider" no es válido');
      provider = i.provider;
    }
    const docId = docIdParam(i.docId);
    const got = await docFor(agent, docId);
    const placement = await place(got.doc, got.id, parentId, ICON_BOX, ICON_BOX);
    const { view } = jobs.start({
      kind: "icon",
      docId: got.id,
      pageId: placement.pageId,
      parentId: placement.parentId,
      targetId: null,
      box: placement.box,
      by: byOf(agent),
      owner: agent,
      timeoutMs: ASSET_LIMITS.iconMs,
    });
    try {
      const res = await d.commissionIcon({ jobId: view.id, prompt, style, ...(threadId ? { threadId } : {}), ...(provider ? { provider } : {}) });
      if (!res || typeof res.threadId !== "string" || !res.threadId) throw new AssetError("agentQuit");
      jobs.assignThread(view.id, res.threadId);
      jobs.step(view.id, "running");
      return { jobId: view.id, threadId: res.threadId };
    } catch (e) {
      jobs.fail(view.id, e instanceof AssetError ? e.code : "agentQuit");
      throw e;
    }
  }

  async function processImage(kind: "removeBackground" | "vectorize", i: AssetCaller & { id: unknown; docId?: unknown; colors?: unknown; detail?: unknown; smooth?: unknown }): Promise<AssetResult> {
    guard(kind, i);
    const agent = agentOf(i);
    const id = nodeIdParam(i.id, "id");
    if (!id) throw new Error('falta el parámetro "id"');
    const docId = docIdParam(i.docId);
    const colors = kind === "vectorize" ? colorsParam(i.colors) : 0;
    const detail = kind === "vectorize" ? enumParam<VectorDetail>(i.detail, ["low", "medium", "high"], "medium", "detail") : "medium";
    const smooth = kind === "vectorize" ? boolParam(i.smooth, true, "smooth") : true;
    if (!d.bridge.connected()) throw new AssetError("editor");

    const t = await targetImage(agent, docId, id);
    const bytes = await imageBytes(t.found.node.src);
    const original = t.found.node;
    const width = num(original.width, 100);
    const height = num(original.height, 100);
    const baseName = (typeof original.name === "string" && oneLine(original.name, MAX_NAME)) || "Imagen";
    const vectorName = oneLine(`${baseName.slice(0, MAX_NAME - 9)} · vector`, MAX_NAME);

    const { view, signal } = jobs.start({
      kind,
      docId: t.docId,
      pageId: t.found.page.id,
      parentId: t.found.parent?.id ?? null,
      targetId: id,
      box: null,
      by: byOf(agent),
      owner: agent,
      timeoutMs: ASSET_LIMITS.processMs,
    });
    return runJob<AssetResult>(view, signal, async () => {
      jobs.step(view.id, "running");
      const payload: Params =
        kind === "removeBackground"
          ? { kind, image: toBase64(bytes) }
          : { kind, image: toBase64(bytes), colors, detail, smooth, name: vectorName, width, height };
      const response = d.bridge.request("assets:run", payload, ASSET_LIMITS.processMs).catch((error: unknown) => {
        const codes: AssetErrorCode[] = ["busy", "model", "badImage", "tooBig", "timeout", "canceled"];
        if (error instanceof Error && codes.includes(error.message as AssetErrorCode)) throw new AssetError(error.message as AssetErrorCode);
        throw new AssetError("provider");
      });
      const raw = await third(response, signal);
      if (!isPlain(raw)) throw new AssetError("provider");
      if (raw.error === "busy") throw new AssetError("busy");
      if (raw.error === "model") throw new AssetError("model");
      // Revalidar en el servidor antes del lote (S9).
      const current = await targetImage(agent, t.docId, id);
      if (current.found.node.type !== "image" || current.found.node.src !== original.src) throw new AssetError("notFound");
      signal.throwIfAborted();
      if (kind === "removeBackground") {
        const out = decodeBase64(raw.image, ASSET_LIMITS.canvasBytes);
        checkRaster(out, ASSET_LIMITS.canvasBytes);
        const saved = await d.attachments.save(out);
        signal.throwIfAborted();
        const res = await commit({ ops: [{ op: "update", id, props: { src: `attachment:${saved.id}` } }], intent: ASSET_BATCH_LABEL.removeBackground, agent, docId: t.docId }, [], (doc) => {
          signal.throwIfAborted();
          if (JSON.stringify(locate(doc, id)?.node) !== JSON.stringify(current.found.node)) throw new AssetError("notFound");
        });
        return {
          nodeId: id,
          result: { id, name: baseName, width: num(current.found.node.width, width), height: num(current.found.node.height, height), jobId: view.id, warnings: batchWarnings(res), pixels: { width: saved.width, height: saved.height } },
        };
      }
      const cur = current.found.node;
      const w = num(cur.width, width);
      const h = num(cur.height, height);
      const clean = cleanVectorNode(raw.node, { name: vectorName, width: w, height: h });
      for (const k of PLACEMENT_KEYS) if (cur[k] !== undefined) clean.node[k] = cur[k];
      const warnings: string[] = raw.trimmed === true ? [ASSET_TRIMMED_WARNING] : [];
      const res = await commit({ ops: [{ op: "replace", id, node: clean.node, as: ALIAS }], intent: ASSET_BATCH_LABEL.vectorize, agent, docId: t.docId }, [], (doc) => {
          signal.throwIfAborted();
          if (JSON.stringify(locate(doc, id)?.node) !== JSON.stringify(current.found.node)) throw new AssetError("notFound");
        });
      warnings.push(...batchWarnings(res));
      const newId = res.bindings?.[ALIAS] ?? id;
      return { nodeId: newId, result: { id: newId, name: vectorName, width: w, height: h, jobId: view.id, warnings, paths: clean.paths, points: clean.points } };
    });
  }

  const removeBackground = (i: AssetCaller & { id: unknown; docId?: unknown }) => processImage("removeBackground", i);
  const vectorize = (i: AssetCaller & { id: unknown; colors?: unknown; detail?: unknown; smooth?: unknown; docId?: unknown }) => processImage("vectorize", i);

  const callerOf = (p: Params): AssetCaller => ({ agent: typeof p.agent === "string" && p.agent ? p.agent : "Jav Agent", chat: p.chat });

  return {
    async status(): Promise<AssetProvidersStatus> {
      const s = await providers.status();
      return { ...s, enabled: d.enabled && s.enabled !== false };
    },
    generateImage,
    stockSearch,
    stockInsert,
    icon,
    removeBackground,
    vectorize,

    cancel(jobId: unknown): boolean {
      if (typeof jobId !== "string" || !ASSET_JOB_ID_RE.test(jobId)) return false;
      return jobs.cancel(jobId);
    },

    /** Espera al final de un trabajo (el `assets:done` del icono); `null` si no existe. */
    settled(jobId: unknown): Promise<AssetDone> | null {
      if (typeof jobId !== "string" || !ASSET_JOB_ID_RE.test(jobId)) return null;
      const p = jobs.settled(jobId);
      if (!p) return null;
      return p.then((o) => (o.ok ? { ok: true, ...(o.id ? { id: o.id } : {}) } : { ok: false, error: new AssetError(o.code).message, code: o.code }));
    },

    /** Para svgRpc (D7). */
    iconJobs: {
      /** Sin reclamar: el trabajo de icono vivo del hilo que firma, o null. */
      peek(jobId: string, agent: string): AssetJobView | null {
        if (typeof jobId !== "string" || !ASSET_JOB_ID_RE.test(jobId)) return null;
        const job = jobs.get(jobId);
        const thread = firstOf(signatureForms(agent), (a) => runner.threadIdOf(a));
        if (!job || job.kind !== "icon" || !thread || job.threadId !== thread) return null;
        const { owner: _o, threadId: _t, ...view } = job;
        return view;
      },
      claim(jobId: string, agent: string): (AssetJobView & { signal: AbortSignal }) | null {
        if (typeof jobId !== "string" || !ASSET_JOB_ID_RE.test(jobId)) return null;
        const thread = firstOf(signatureForms(agent), (a) => runner.threadIdOf(a));
        return jobs.claimIcon(jobId, thread);
      },
      /** Padre del trabajo si sigue existiendo; si no, la raíz de su página con aviso (D14). */
      async place(job: AssetJobView): Promise<{ parentId: string | null; x: number; y: number; warnings: string[] }> {
        const warnings: string[] = [];
        const box = job.box ?? { x: 0, y: 0, width: ICON_BOX, height: ICON_BOX };
        const p = await settlePlacement(job.docId, { pageId: job.pageId, parentId: job.parentId, x: box.x, y: box.y, box }, warnings);
        return { parentId: p.parentId, x: p.x ?? box.x, y: p.y ?? box.y, warnings };
      },
      release(jobId: string): void {
        jobs.releaseIcon(jobId);
      },
      done(jobId: string, nodeId?: string): void {
        jobs.finish(jobId, nodeId);
      },
      fail(jobId: string, code: AssetErrorCode): void {
        jobs.fail(jobId, code);
      },
    },

    /** Solo `POST /api/rpc` (nunca `baseRpc`). La guarda va antes que `action`. */
    http: {
      generateImage: (p: Params) => generateImage({ ...callerOf(p), prompt: p.prompt, provider: p.provider, size: p.size, parentId: p.parentId, replaceId: p.replaceId, x: p.x, y: p.y, docId: p.docId }),
      stockPhoto: async (p: Params): Promise<StockSearchResult | AssetResult> => {
        const caller = callerOf(p);
        guard("stock", caller);
        if (p.action === "search") return stockSearch({ ...caller, query: p.query, orientation: p.orientation, page: p.page, thumbs: false });
        if (p.action === "insert") return stockInsert({ ...caller, photoId: p.photoId, parentId: p.parentId, x: p.x, y: p.y, docId: p.docId });
        throw new Error('"action" debe ser "search" o "insert"');
      },
      removeBackground: (p: Params) => removeBackground({ ...callerOf(p), id: p.id, docId: p.docId }),
      vectorize: (p: Params) => vectorize({ ...callerOf(p), id: p.id, colors: p.colors, detail: p.detail, smooth: p.smooth, docId: p.docId }),
    } satisfies Record<"generateImage" | "stockPhoto" | "removeBackground" | "vectorize", (p: Params) => Promise<unknown>>,
  };
}

export type AssetsRpc = ReturnType<typeof createAssetsRpc>;
export type IconJobs = AssetsRpc["iconJobs"];
