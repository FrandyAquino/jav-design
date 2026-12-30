import { JavValidationError } from "../../core/model/schema.ts";
import { createProposalPreviewRpc, type ProposalIdentity, type ProposalRenderer } from "./proposalPreview.ts";
import { isDeepStrictEqual } from "node:util";
import { applyLenient, type LenientContext } from "../../core/operations/lenientOps.ts";
import { createDocumentDelta } from "../../core/operations/documentDelta.ts";
import { readNodeData, nodeDataTextMatches } from "../../core/model/dataRead.ts";
import { EDITOR_CONTEXT, type EditorContextScope, type EditorView } from "../collaboration/context.ts";
import { createCodeRpc, CODE_ABORT } from "./codeRpc.ts";
import { createCodeRuntime } from "../code/runtime.ts";
import type { CodeRuntime } from "../code/types.ts";
import { createMotionRpc } from "./motionRpc.ts";
import { materializeSite } from "../export/site.ts";
import type { EmbeddedFonts } from "../export/embeddedFonts.ts";
import type { CacheOnlyFonts } from "../storage/fontCache.ts";
import { createCommentsRpc } from "./commentsRpc.ts";
import { PEN_CONVERT_LIMITS } from "../../core/pen/penLimits.ts";
import { createAuditRpc } from "./auditRpc.ts";
import { createReferenceRpc } from "./referenceRpc.ts";
import { DELIVERY_REPLAY, type DeliveryReplay } from "./deliveryCall.ts";
import { createCreativeRpc } from "./creativeRpc.ts";
import { PrototypeLinksSchema, prototypeFrames } from "../../core/model/prototype.ts";
import { exportPrototypeHtml } from "../../core/export/prototypeHtml.ts";
import { READ_PRESENCE, type ReadContext } from "./readPresence.ts";
import { isNodeIdParam } from "../../core/model/safe.ts";
import { createDeckRpc } from "./decksRpc.ts";
import { foldText } from "../../core/model/text.ts";
import { BATCH_WEB_IMPORT, PEN_COMMIT, WebFontConflict, BATCH_GUARD, BATCH_LANE, BATCH_RESULT_GUARD, LANE_PARAM_MESSAGE, laneMaxCreated, type BatchLane, type WebImportBatch } from "./batchGuard.ts";
import { createHash } from "node:crypto";
import { createHomePreviewRpc } from "./homePreview.ts";
import { exportHtml } from "../../core/export/exportHtml.ts";
import { cloneDocumentData } from "../../core/model/clone.ts";
import { exportReact, exportReactMany } from "../../core/export/exportReact.ts";
import { importKit, kitById, KITS, missingKits } from "../../core/library/kits.ts";
import { clip, countNodes, describeBatch } from "../../core/operations/batchReport.ts";
import { aliasesIn, applyOps, pageNotFoundMessage, reservesAlias, type Op, type BatchResult } from "../../core/operations/ops.ts";
import { pageById, pageOf, resolvePage } from "../../core/model/pages.ts";
import { parseVariable, reservedKeyMessage, reservedSegment, THEME_ID_MESSAGE, ThemeAxisInputSchema } from "../../core/model/schema.ts";
import { isSafeThemeId } from "../../core/model/safe.ts";
import { rotatedAabb } from "../../core/model/transform.ts";
import { fontFaceKey, MAX_FONTS } from "../../core/model/fontInfo.ts";
import { applyFontsPatch, fontUses, type FontInput } from "../../core/model/fontsPatch.ts";
import { CATEGORY_CODES, closestFamily, googleFont, searchGoogleFonts, type FontCategory } from "../../core/render/googleFonts.ts";
import { safeFont } from "../../core/render/style.ts";
import { availableWeights, fontSource, fontWeightChoices, hasItalic, usedFonts } from "../../core/render/typography.ts";
import { applyVariablesPatch, type ThemeAxisInput, type VariablesPatch } from "../../core/model/themes.ts";
import { findResolved } from "../../core/render/resolve.ts";
import { treeIndex } from "../../core/model/treeIndex.ts";
import { components, locate, truncate, walk } from "../../core/model/tree.ts";
import { DEFAULT_EXPORT, EXPORT_FORMATS, EXPORT_MIME, type ExportFormat, type JavDocument, type JavNode, type JavPage, type RasterFormat, type Variable } from "../../core/model/types.ts";
import { imagesToPdf, type PdfPage } from "../../core/export/pdf.ts";
import { exportCode, type CodeFormat, type CodeOptions, type CodeTarget, type LayerAttrs } from "../../core/export/code.ts";
import { MAX_SLIDES, slidesOf } from "../../core/model/slides.ts";
import { AGENT_CAPTURE_LIMITS, CAPTURE_LIMITS, CONCISE_LIMITS, FONT_LIST_LIMITS, ICON_LIST_LIMITS, MAX_EXPORT_IDS, MAX_SEARCH_RESULTS, NODE_DEPTH, SLIDE_LIMITS } from "../../core/agents/toolLimits.ts";
import { compactPathsView } from "../../core/model/vector.ts";
import { slotsOf } from "../../core/model/slots.ts";
import { setOfVariant, variantSets } from "../../core/model/componentVariants.ts";
import { propDefsOf } from "../../core/model/componentProps.ts";
import { resolveAttachmentSources, type AttachmentSource } from "../storage/attachments.ts";
import { pageOpsIn, pageOpsMessage, variablePatchViolations, variablesMessage, zoneMessage, zoneViolations, type Zone } from "../../core/agents/zones.ts";
import { guidelines } from "./guidelines.ts";
import { createStyleRpc } from "./styles.ts";
import { createGuards, shortName, type GuardSources } from "./guards.ts";
import { signatureOf } from "../../core/agents/signature.ts";
import { createAliasMemory } from "./aliasMemory.ts";
import { assertWebFrameOrigin, fromEditor, webHistoryGuard } from "./editorOrigin.ts";
import { createSvgRpc } from "./svgRpc.ts";
import { createLibraryRpc } from "./libraryRpc.ts";
import { libraryPageOf, linkOf } from "../../core/library/shared.ts";
import { libraryStatus } from "../../core/library/sync.ts";
import { LibraryIndex } from "../storage/libraries.ts";
import { codeRoots } from "../../core/export/exportHtml.ts";
import { iconRefsIn } from "../../core/render/iconRefs.ts";
import { ensureIconCatalogs, ICON_SET_INFO, ICON_SETS, isIconSet, loadIconCatalog, preloadIconGlyphs, type IconResolver } from "../../core/render/iconSets.ts";
import type { DocStore } from "../storage/documents.ts";
import { createPptxExporter, PPTX_ABORT } from "./pptxRpc.ts";
import { pptxDocumentJson } from "../../core/export/pptxScene.ts";
import { createDocLocks, type Exclusive } from "./docLocks.ts";
import { createDesignContext } from "./designContext.ts";
import type { ReceiptStore } from "../handoff/receiptStore.ts";
import type { ContextSummary } from "../../core/handoff/receipts.ts";
import { importDocumentForAgent, isAgentImport } from "./documentImport.ts";
import { captureLayoutOf, selectionDetails, tokensSummary } from "./agentSummaries.ts";
import { conciseBudget, conciseNode, conciseTokens, detailOf } from "./conciseView.ts";

/**
 * Canal con el editor abierto. `request("screenshot", payload)` recibe `ScreenshotRequest`:
 * - con `id`: captura ese nodo; `page` es la página donde vive (puede no ser la visible).
 * - sin `id`: captura la página `page` entera (unión de sus raíces; `context` no aplica).
 * - `expand: true` (solo con `id` y `context` 0): despliega los frames con scroll del nodo (spec 017 · D10).
 */
/** Id de gesto que agrupa pasos de Deshacer de la persona. */
const GESTURE_RE = /^[\w-]{1,64}$/;

export interface EditorBridge {
  connected(): boolean;
  nativeConnected?(): boolean;
  views?(): EditorView[];
  request(type: string, payload: Record<string, unknown>, timeoutMs?: number, signal?: AbortSignal, windowId?: string): Promise<unknown>;
}

/** Carga de `bridge.request("screenshot", …)`. */
export interface ScreenshotRequest {
  [key: string]: unknown;
  /** Documento en el que el servidor resolvió `id`/`page`; el editor rechaza la captura si tiene otro abierto. */
  docId: string;
  documentHash?: string;
  revision?: string;
  id?: string;
  page: string;
  scale: number;
  context: number;
  /** Solo presente (y `true`) con `id` y `context` 0; ausente = capturar los scrolls en su inicio. */
  expand?: true;
  /** Solo para `exportImage` (spec 027 · D3); ausente = PNG. */
  format?: RasterFormat;
  /** Solo `screenshot` (agentes): lado máximo de la imagen (`AGENT_CAPTURE_LIMITS.maxSide`); exportar no lo manda. */
  maxSide?: number;
  /** Solo `screenshot` con `id`: el editor devuelve las capas medidas bajo el nodo (`layout`). */
  layout?: true;
}

/** Aviso cuando `expand: true` no aplica (sin `id` o con `context`); el editor no lo ve porque no se le reenvía. */
export const EXPAND_IGNORED = "expand solo se aplica con id y context 0; se ignoró";

type Params = Record<string, unknown> & { [READ_PRESENCE]?: ReadContext; [EDITOR_CONTEXT]?: EditorContextScope; [BATCH_GUARD]?: (doc: JavDocument) => void; [BATCH_RESULT_GUARD]?: (before:JavDocument, after:JavDocument) => Promise<void> | void; [BATCH_LANE]?: BatchLane; [PEN_COMMIT]?: () => void; [BATCH_WEB_IMPORT]?: WebImportBatch; [PPTX_ABORT]?: AbortSignal; [CODE_ABORT]?: AbortSignal; [DELIVERY_REPLAY]?: DeliveryReplay };
type Handler = (params: Params) => Promise<unknown>;

const str = (v: unknown, name: string): string => {
  if (typeof v !== "string" || !v) throw new Error(`falta el parámetro "${name}"`);
  return v;
};

/** `ids` de `exportReact` y `exportCode`: array de 1 a `MAX_EXPORT_IDS` strings no vacíos. */
export function reactIds(v: unknown): string[] {
  if (!Array.isArray(v) || v.length === 0) throw new Error('"ids" debe ser una lista no vacía de ids');
  if (v.length > MAX_EXPORT_IDS) throw new Error(`"ids" admite como máximo ${MAX_EXPORT_IDS} frames`);
  return v.map((x) => {
    if (typeof x !== "string" || !x) throw new Error('"ids" solo admite ids no vacíos');
    return x;
  });
}

/** Formatos de `exportCode` (spec 028): los mismos del panel Código del editor. */
const CODE_FORMATS: readonly CodeFormat[] = ["react-tailwind", "html-tailwind", "html-css"];
const LAYER_ATTRS: readonly LayerAttrs[] = ["none", "names", "ids"];

/** Opciones de `exportCode` validadas una a una: lo que no se pasa queda con el valor por defecto del panel. */
function codeOptions(p: Params): Partial<CodeOptions> {
  const out: Partial<CodeOptions> = {};
  for (const key of ["fullDocument", "assets"] as const) {
    if (p[key] === undefined) continue;
    if (typeof p[key] !== "boolean") throw new Error(`"${key}" debe ser true o false`);
    out[key] = p[key];
  }
  if (p.layerAttrs !== undefined) {
    if (typeof p.layerAttrs !== "string" || !(LAYER_ATTRS as readonly string[]).includes(p.layerAttrs)) {
      throw new Error(`"layerAttrs" inválido; usa uno de: ${LAYER_ATTRS.join(", ")}`);
    }
    out.layerAttrs = p.layerAttrs as LayerAttrs;
  }
  return out;
}


/** Mensaje cuando el editor no respeta el `format` pedido: es una pestaña con código de antes de spec 027. */
const RELOAD_EDITOR = "recarga el editor y vuelve a intentarlo";

/**
 * MIME de la captura, comprobado contra el pedido. Un editor antiguo ignora `format` y no manda `mimeType`:
 * lo que devuelve es PNG, así que se trata como tal y se falla en vez de etiquetar un PNG como JPEG/WebP.
 */
function capturedMime(result: Record<string, unknown>, raster: RasterFormat): string {
  if (result.mimeType === undefined) {
    if (raster !== "png") throw new Error(`el editor devolvió PNG en vez de ${raster.toUpperCase()}; ${RELOAD_EDITOR}`);
    return EXPORT_MIME.png;
  }
  if (result.mimeType !== EXPORT_MIME[raster]) throw new Error(`el editor devolvió ${String(result.mimeType)} en vez de ${EXPORT_MIME[raster]}`);
  return result.mimeType;
}

/** Línea del feed de actividad: la primera frase del lote, sin ids, y cuántos cambios más hubo. */
function feedSummary(...args: Parameters<typeof describeBatch>): string {
  const [first, ...rest] = describeBatch(args[0], args[1], args[2], { ids: false }).summary;
  if (!first) return "sin cambios";
  return rest.length ? `${first} y ${rest.length === 1 ? "1 cambio más" : `${rest.length} cambios más`}` : first;
}

const sizeOf = (n: JavNode) => ({ width: n.width, height: n.height });

/** `slots` de un componente en `getState` (spec 030): solo si tiene alguno, así un documento sin slots responde igual. */
const slotsEntry = (doc: JavDocument, compId: string) => {
  const slots = slotsOf(doc, compId);
  return slots.length ? { slots } : {};
};

/**
 * Variantes y propiedades en `getState` (spec 031 · D11), aditivo como `slotsEntry`: sin conjuntos ni propiedades
 * no añade nada, así un documento de antes responde igual. `variantSets` solo si hay alguno; en `components[]`,
 * `variantOf`/`variant` en las variantes válidas y `props` (definiciones) solo en componentes sueltos con propiedades.
 */
function variantsState(doc: JavDocument) {
  const sets = variantSets(doc);
  const variantOf = new Map<string, { variantOf: string; variant: Record<string, string> }>();
  for (const set of sets) for (const v of set.variants) variantOf.set(v.id, { variantOf: set.id, variant: v.values });
  const entry = (compId: string) => {
    const asVariant = variantOf.get(compId);
    if (asVariant) return asVariant;
    // Un componente dentro de un conjunto sin combinación válida no es «suelto»: sus propiedades serían las del conjunto.
    if (setOfVariant(doc, compId)) return {};
    const props = propDefsOf(doc, compId);
    return props.length ? { props } : {};
  };
  const list = sets.map((set) => {
    const own = locate(doc, set.id)?.node.componentProps;
    return { id: set.id, name: set.name, page: set.page, axes: set.def.axes, variants: set.variants, props: Array.isArray(own) ? own : [] };
  });
  return { entry, extra: list.length ? { variantSets: list } : {} };
}

/**
 * Página de una entrada del feed: la del primer nodo cambiado que siga existiendo; si no, la última página
 * creada o tocada que exista; si no, la de destino del lote.
 */
function feedPage(doc: JavDocument, changed: string[], pages: string[], fallback: string): string {
  for (const id of changed) {
    const page = pageOf(doc, id);
    if (page) return page.id;
  }
  for (const id of [...pages].reverse()) if (pageById(doc, id)) return id;
  return pageById(doc, fallback) ? fallback : (doc.pages[0]?.id ?? fallback);
}

/** Raíces que dejó el kit en la página (`changed` incluye también los descendientes). */
function kitRoots(doc: JavDocument, pageId: string, changed: string[]): string[] {
  const roots = new Set(pageById(doc, pageId)?.children.map((n) => n.id));
  return changed.filter((id) => roots.has(id));
}

/**
 * Página del parámetro `page` (id, nombre sin distinguir mayúsculas o `@alias`); sin él, la activa del
 * documento (o la primera). Lanza el error de A2 si no existe.
 */
export function pageParam(doc: JavDocument, p: Params, active?: string): JavPage {
  const ref = p.page;
  if (ref === undefined || ref === null || ref === "") {
    return (active ? pageById(doc, active) : undefined) ?? doc.pages[0];
  }
  const page = typeof ref === "string" ? resolvePage(doc, ref) : undefined;
  if (!page) throw new Error(pageNotFoundMessage(ref));
  return page;
}

const pageRef = (page: JavPage) => ({ id: page.id, name: page.name });

/** Parche de variables validado (nombre no reservado, valor con su esquema; null = borrar). */
function cleanVariables(raw: unknown): Record<string, Variable | null> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error('falta "variables"');
  const clean: Record<string, Variable | null> = {};
  for (const [name, v] of Object.entries(raw)) {
    if (reservedSegment(name)) throw new Error(reservedKeyMessage(name));
    clean[name] = v === null ? null : parseVariable(v, name);
  }
  return clean;
}

/** Parche de ejes validado (id seguro y no reservado, eje con su esquema; null = borrar el eje). */
function cleanThemes(raw: unknown): Record<string, ThemeAxisInput | null> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error('"themes" debe ser un objeto { idEje: { name, modes } | null }');
  const clean: Record<string, ThemeAxisInput | null> = {};
  for (const [id, axis] of Object.entries(raw)) {
    if (reservedSegment(id)) throw new Error(`themes: ${reservedKeyMessage(id)}`);
    if (!isSafeThemeId(id)) throw new Error(`themes.${id}: id de eje inválido: ${THEME_ID_MESSAGE}`);
    if (axis === null) {
      clean[id] = null;
      continue;
    }
    const parsed = ThemeAxisInputSchema.safeParse(axis);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new Error(`themes.${id}${issue?.path.length ? "." + issue.path.join(".") : ""}: ${issue?.message ?? "eje inválido"}`);
    }
    clean[id] = parsed.data;
  }
  return clean;
}

/** Parche de variables y temas de los parámetros (`variables` y/o `themes`); `null` si no trae ninguno. */
function variablesPatchOf(p: Params): VariablesPatch | null {
  if (p.variables === undefined && p.themes === undefined) return null;
  return {
    ...(p.variables !== undefined ? { variables: cleanVariables(p.variables) } : {}),
    ...(p.themes !== undefined ? { themes: cleanThemes(p.themes) } : {}),
  };
}

/** Ejes de tema tal como los ven los agentes. */
const themesOf = (doc: JavDocument) =>
  (doc.themes ?? []).map((a) => ({ id: a.id, name: a.name, modes: a.modes.map((m) => ({ id: m.id, name: m.name })) }));

/** Fuentes propias agrupadas por familia, como las ven los agentes: nunca con `data`. */
function ownFonts(doc: JavDocument): { family: string; weights: number[]; italic: boolean }[] {
  const byFamily = new Map<string, { family: string; weights: Set<number>; italic: boolean }>();
  for (const f of Object.values(doc.fonts ?? {})) {
    const key = f.family.toLowerCase();
    const entry = byFamily.get(key) ?? { family: f.family, weights: new Set<number>(), italic: false };
    for (const weight of fontWeightChoices(f)) entry.weights.add(weight);
    if (f.style === "italic") entry.italic = true;
    byFamily.set(key, entry);
  }
  return [...byFamily.values()]
    .map((e) => ({ family: e.family, weights: [...e.weights].sort((a, b) => a - b), italic: e.italic }))
    .sort((a, b) => a.family.localeCompare(b.family));
}

/** Entrada de fuente del editor: solo los campos conocidos (la validación completa es `applyFontsPatch`). */
function fontInputs(raw: unknown): FontInput[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error('"add" debe ser una lista de fuentes');
  if (raw.length > MAX_FONTS) throw new Error(`Este documento ya tiene ${MAX_FONTS} archivos de fuente; quita alguno antes.`);
  return raw.map((f: unknown) => {
    const o = (f && typeof f === "object" ? f : {}) as Record<string, unknown>;
    return { family: o.family, weight: o.weight, weightRange: o.weightRange, style: o.style, file: o.file, data: o.data } as FontInput;
  });
}

function fontIds(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_FONTS || !raw.every((id) => typeof id === "string")) {
    throw new Error('"remove" debe ser una lista de ids de fuente');
  }
  return raw as string[];
}

/** Id de una fuente propia: `f-` + 12 hex del SHA-256 de los bytes (el mismo archivo no se duplica). */
const fontId = (input: FontInput) => `f-${createHash("sha256").update(Buffer.from(input.data, "base64")).digest("hex").slice(0, 12)}`;
/** Un archivo previamente subido bajo otra cara no puede anunciarse con los metadatos de la captura. */
function stageWebFonts(before: JavDocument, fonts: FontInput[]): JavDocument {
  let patch: ReturnType<typeof applyFontsPatch>;
  try {
    patch = applyFontsPatch(before, { add: fonts }, fontId);
  } catch (err) {
    if (err instanceof JavValidationError) throw new WebFontConflict();
    throw err;
  }
  for (const [i, id] of patch.ids.entries()) {
    const actual = patch.doc.fonts![id]!;
    const requested = fonts[i]!;
    if (fontFaceKey(actual) !== fontFaceKey(requested)) {
      throw new WebFontConflict();
    }
  }
  return patch.doc;
}


/** Valores de `fontFamily` de un op (nodos, hijos, props, overrides, items de repeat), sin recorrer de más. */
function fontFamiliesIn(value: unknown, out: Set<string>, depth = 0): void {
  if (depth > 40 || !value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const v of value) fontFamiliesIn(v, out, depth + 1);
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    if (k === "fontFamily" && typeof v === "string") out.add(v);
    else if (v && typeof v === "object") fontFamiliesIn(v, out, depth + 1);
  }
}

const layeredFill = (props: unknown) => {
  const fill = props && typeof props === "object" ? (props as { fill?: unknown }).fill : undefined;
  return fill !== undefined && fill !== null && typeof fill !== "string";
};
const PAINTED_WITH_COLOR: Record<string, string> = { text: "un texto", icon: "un icono" };

/**
 * Avisos de `fill` con capas (objeto o lista) en textos e iconos creados o cambiados: se aceptan, pero
 * texto e icono se pintan con `color` y esas capas no se ven. Se mira el resultado (`doc`) para conocer el
 * tipo de los nodos cambiados con `update` (también hijos de instancias: `inst/hijo`).
 */
function fillOnTextWarnings(doc: JavDocument, ops: unknown): string[] {
  if (!Array.isArray(ops)) return [];
  const warnings: string[] = [];
  const warn = (i: number, type: unknown, title: unknown) => {
    if (typeof type !== "string" || !Object.hasOwn(PAINTED_WITH_COLOR, type)) return;
    warnings.push(`op[${i}] · «${String(title).slice(0, 40)}»: ${PAINTED_WITH_COLOR[type]} se pinta con color; fill con capas no se ve`);
  };
  const field = (v: unknown, key: string) => (v && typeof v === "object" ? (v as Record<string, unknown>)[key] : undefined);
  const target = (i: number, id: unknown, props: unknown, overrides: unknown) => {
    if (typeof id !== "string") return;
    const node = layeredFill(props) ? findResolved(doc, id) : null;
    if (node) warn(i, node.type, node.name ?? node.id);
    if (!overrides || typeof overrides !== "object") return;
    for (const [key, patch] of Object.entries(overrides)) {
      const child = layeredFill(patch) ? findResolved(doc, `${id}/${key}`) : null;
      if (child) warn(i, child.type, child.name ?? child.id);
    }
  };
  const tree = (i: number, node: unknown, depth = 0) => {
    if (depth > 40 || !node || typeof node !== "object") return;
    const n = node as { type?: unknown; name?: unknown; id?: unknown; as?: unknown; children?: unknown; overrides?: unknown };
    if (layeredFill(n)) warn(i, n.type, n.name ?? n.id ?? n.as ?? n.type);
    if (n.type === "instance") target(i, n.id, undefined, n.overrides);
    if (Array.isArray(n.children)) for (const c of n.children) tree(i, c, depth + 1);
  };
  ops.forEach((raw, i) => {
    if (!raw || typeof raw !== "object") return;
    const op = raw as { op?: unknown; id?: unknown; node?: unknown; props?: unknown; overrides?: unknown; items?: unknown };
    if (op.op === "insert" || op.op === "replace") tree(i, op.node);
    else if (op.op === "update") target(i, op.id, op.props, field(op.props, "overrides"));
    else if (op.op === "duplicate") target(i, op.id, op.props, op.overrides);
    else if (op.op === "repeat" && Array.isArray(op.items)) {
      for (const item of op.items) target(i, op.id, field(item, "props"), field(item, "overrides"));
    }
  });
  return warnings;
}

/**
 * Avisos de familias que no son de Google, del documento ni Inter (se aceptan: pueden estar instaladas),
 * con la sugerencia más parecida del catálogo.
 */
function fontWarnings(doc: JavDocument, ops: unknown): string[] {
  if (!Array.isArray(ops)) return [];
  const warnings: string[] = [];
  ops.forEach((op, i) => {
    const families = new Set<string>();
    fontFamiliesIn(op, families);
    const seen = new Set<string>();
    for (const raw of families) {
      const family = safeFont(doc, raw);
      const key = family.toLowerCase();
      if (seen.has(key) || fontSource(doc, family) !== "system") continue;
      seen.add(key);
      const hint = closestFamily(family);
      warnings.push(`op[${i}] · la fuente «${family}» no está en Google Fonts ni en el documento${hint ? `; ¿quisiste decir «${hint}»?` : ""}`);
    }
  });
  return warnings;
}

const SOURCE_LABEL = { document: "propia", google: "google", default: "google", system: "sistema" } as const;


/** Métodos RPC por nombre: los comparten el MCP (`POST /api/rpc`), el editor (WebSocket) y la exportación HTTP. */
export type Rpc = Record<string, Handler>;

/** Guardas por firma (`GuardSources`: `zoneOf`, `groupDocOf`, `readOnlyOf`, del runner) y dependencias de main.ts. */
export interface RpcOptions extends GuardSources {
  /** U3 · historial privado de recibos de entrega y aviso sin contenido a los editores. */
  handoffReceipts?: ReceiptStore;
  onHandoffReceipt?: (docId: string) => void;
  exportsAllowedOf?: (agent:string) => boolean;
  proposalIdentityOf?: (agent: string) => ProposalIdentity;
  proposalRenderer?: ProposalRenderer;
  proposalFonts?: CacheOnlyFonts;
  referenceRenderer?: Parameters<typeof createReferenceRpc>[0];
  editorContextOf?: (agent: string) => EditorContextScope | undefined;
  onDocumentActivated?: (agent: string) => void;
  codeRuntime?: CodeRuntime;
  siteFonts?: EmbeddedFonts;
  /** Spec 032 · índice de librerías (main.ts). Sin él, `createRpc` crea uno propio sobre `store`. */
  libraries?: LibraryIndex;
  updateRegistry?: import('./libraryRpc.ts').LibraryRpcDeps['updateRegistry'];
  registrySource?: import('./libraryRpc.ts').LibraryRpcDeps['registrySource'];
  /** Spec 032 · ids aleatorios (main.ts: `crypto.randomBytes`). Sin él, `Math.random` (pruebas). */
  randomId?: (alphabet: string, length: number) => string;
  /** Candado por documento compartido con la gestión de documentos (main.ts). Sin él, uno propio. */
  exclusive?: Exclusive;
  /** Sprint 7 · R7: `runner.isChatAgent` para `importDocument` (camino estricto). Sin él, solo cuenta `chat: true`. */
  isChatAgent?: (agent: string) => boolean;
  /** `runner.chatOwnerOf`: dueño de los alias entre lotes. Sin él, o si devuelve null, no se recuerdan. */
  chatOwnerOf?: (agent: string) => string | null;
  /** Recibe el preparador de lotes en memoria (mismas reglas que `batch`, zona incluida) para las vistas previas. */
  onBatchPreview?: (preview: BatchPreview) => void;
  /** Sprint 7 · R7: `runner.documentsAllowedOf` (permiso «Documentos» del chat en el RPC). Sin él, no se comprueba. */
  documentsAllowedOf?: (agent: string) => boolean;
}

/** Aplica un lote en memoria con las reglas de `batch`, sin confirmar nada. */
export type BatchPreview = (before: JavDocument, docId: string, agent: string, batch: { ops: Op[]; variables?: unknown; page?: string }) => JavDocument;

/** Ids aleatorios de reserva para pruebas (main.ts pasa uno criptográfico). */
const mathRandomId = (alphabet: string, length: number) =>
  Array.from({ length }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");

/**
 * Librerías en `getState` (spec 032 · D11), aditivo como `variantsState`: un documento sin librerías ni
 * páginas de librería responde exactamente igual que antes.
 */
async function librariesState(doc: JavDocument, index: LibraryIndex) {
  const extra: Record<string, unknown> = {};
  if (doc.library) extra.library = { id: doc.library.id, name: doc.library.name };
  const links = doc.libraries ?? [];
  if (links.length) {
    const out: { id: string; name: string; state: string; outdated: number; docId: string }[] = [];
    const entries = await index.list().catch(() => undefined);
    for (const link of links) {
      const found = await index.find(link, entries).catch(() => ({ kind: "none" as const }));
      const status = libraryStatus(doc, link.id, found);
      out.push({ id: status.id, name: status.name, state: status.state, outdated: status.outdated.length + status.removed.length, docId: status.docId });
    }
    extra.libraries = out;
  }
  const hasPages = doc.pages.some((pg) => typeof pg.library === "string");
  const component = (compId: string) => {
    if (!hasPages) return {};
    const page = libraryPageOf(doc, compId);
    if (!page?.library) return {};
    const name = linkOf(doc, page.library)?.name ?? page.name;
    return { library: { id: page.library, name }, readOnly: true as const };
  };
  const page = (pg: JavPage) => (typeof pg.library === "string" ? { library: pg.library } : {});
  return { extra, component, page };
}

/**
 * Glifos de los iconos Material y Phosphor que pinta `roots` (spec 033 · D9), precargados para los exportadores
 * síncronos. Solo Lucide: `undefined` (la exportación es la de siempre, byte a byte).
 */
async function iconResolverFor(doc: JavDocument, roots: readonly JavNode[]): Promise<IconResolver | undefined> {
  const refs = iconRefsIn(doc, roots);
  return refs.some((r) => r.set !== "lucide") ? preloadIconGlyphs(refs) : undefined;
}

/**
 * Iconos para agentes (solo lectura): busca por nombre en una familia o en las tres (hasta `limit` por familia;
 * exacto > prefijo > contiene). `matches` cuenta todas las coincidencias de cada familia.
 */
export async function listIcons(p: Params) {
  let query = "";
  if (p.query !== undefined && p.query !== null) {
    if (typeof p.query !== "string") throw new Error("query debe ser texto");
    if (p.query.length > ICON_LIST_LIMITS.maxQuery) throw new Error(`query demasiado larga (máx. ${ICON_LIST_LIMITS.maxQuery} caracteres)`);
    query = p.query;
  }
  let only: (typeof ICON_SETS)[number] | null = null;
  if (p.set !== undefined && p.set !== null && p.set !== "") {
    if (!isIconSet(p.set)) throw new Error(`familia inválida; usa una de: ${ICON_SETS.join(", ")}`);
    only = p.set;
  }
  const limit = typeof p.limit === "number" && Number.isFinite(p.limit) ? Math.min(Math.max(Math.round(p.limit), 1), ICON_LIST_LIMITS.maxLimit) : ICON_LIST_LIMITS.defaultLimit;
  await ensureIconCatalogs();
  const catalogs = await Promise.all(ICON_SETS.map((s) => loadIconCatalog(s)));
  const sets: Record<string, unknown>[] = [];
  const icons: { set: string; name: string }[] = [];
  const matches: Record<string, number> = {};
  for (const catalog of catalogs) {
    const found = catalog.search(query, limit);
    matches[catalog.set] = found.total;
    if (only && catalog.set !== only) continue;
    const info = ICON_SET_INFO[catalog.set];
    sets.push({ id: info.id, name: info.name, style: info.style, version: info.version, license: info.license, naming: info.naming, example: info.example, fallback: info.fallback, total: catalog.names.length });
    for (const name of found.names) icons.push({ set: catalog.set, name });
  }
  return { sets, icons, matches };
}

/** Cierres por RPC, fuera del objeto: sus claves son métodos invocables por `POST /api/rpc`. */
const rpcDisposers = new WeakMap<Rpc, () => void>();
const rpcHandoffContexts = new WeakMap<Rpc, (docId: string, frameId: string) => ContextSummary[]>();
/** Contextos de entrega vigentes de un frame (U3) para la proyección del editor. */
export const handoffContextsOf = (rpc: Rpc) => rpcHandoffContexts.get(rpc);
/** Apagado del servidor: suelta los recursos con temporizador del RPC (contextos de diseño preparados, #38). */
export function disposeRpc(rpc: Rpc) {
  rpcDisposers.get(rpc)?.();
  rpcDisposers.delete(rpc);
}

export function createRpc(store: DocStore, bridge: EditorBridge, attachments: AttachmentSource, options: RpcOptions = {}): Rpc {
  const scopeOf = (p: Params) => options.editorContextOf?.(signatureOf(p));
  const docId = (p: Params) => (typeof p.docId === "string" && p.docId ? p.docId : scopeOf(p)?.docId ?? store.active);
  const guards = createGuards(store, options);
  const { zoneFor, refuseReadOnly, assertGroupDoc, refuseDocuments, refuseHistory } = guards;
  const libraryIndex = options.libraries ?? new LibraryIndex(store);
  /**
   * Captura en el editor compartida por `screenshot` y `exportImage` (spec 027 · D6): mismos `id`, `page`,
   * `scale`, `context` y `expand`; `format` solo se reenvía si se pide (la captura de siempre sigue siendo PNG).
   */
  const capture = async (p: Params, format?: RasterFormat, agent = false): Promise<{ result: Record<string, unknown> }> => {
    // Se fija el documento de origen: `id` y `page` solo tienen sentido en él (un id repetido en otro sería otra capa).
    const source = docId(p);
    const doc = await store.get(source);
    const id = typeof p.id === "string" && p.id ? p.id : undefined;
    let page: JavPage;
    if (id) {
      if (!findResolved(doc, id)) throw new Error(`nodo "${id}" no existe en el documento activo "${store.active}"`);
      // El nodo manda: se captura en su página aunque no sea la visible (`page` del parámetro no filtra).
      page = pageOf(doc, id) ?? pageFor(doc, source, p);
    } else {
      page = p.page === undefined && !scopeOf(p) ? implicitPage(doc, source, true) : pageFor(doc, source, p);
      if (!page.children.length) throw new Error(`la página «${page.name}» está vacía; no hay nada que capturar`);
    }
    if (!bridge.connected()) {
      throw new Error("el editor no está abierto; abre http://localhost:4573 (o npm run dev) para poder hacer capturas");
    }
    const scale = typeof p.scale === "number" && Number.isFinite(p.scale) ? Math.min(Math.max(p.scale, CAPTURE_LIMITS.minScale), CAPTURE_LIMITS.maxScale) : CAPTURE_LIMITS.defaultScale;
    // Px de canvas alrededor del nodo; el MCP ya no lo rechaza: se acota aquí y en el editor.
    const context = typeof p.context === "number" && Number.isFinite(p.context) ? Math.min(Math.max(Math.round(p.context), 0), CAPTURE_LIMITS.maxContext) : 0;
    // Solo un booleano `true` cuenta ("yes", 1… se tratan como no pedido); fuera de id + context 0 se ignora con aviso.
    const wantsExpand = p.expand === true;
    const expand = wantsExpand && !!id && context === 0;
    const payload: ScreenshotRequest = id ? { docId: source, id, page: page.id, scale, context } : { docId: source, page: page.id, scale, context: 0 };
    if (expand) payload.expand = true;
    if (format) payload.format = format;
    if (agent) {
      p[READ_PRESENCE]?.begin({ doc, docId: source, pageId: page.id, ids: id ? [id] : [] });
      const reused = p[DELIVERY_REPLAY]?.() as Record<string, unknown> | undefined;
      if (reused) return { result: reused };
      payload.documentHash = createHash("sha256").update(pptxDocumentJson(doc)).digest("hex");
      payload.revision = store.headRevision(source);
      payload.maxSide = AGENT_CAPTURE_LIMITS.maxSide;
      if (id && !expand) payload.layout = true;
    }
    // Las páginas grandes requieren clonar y rasterizar el árbol completo, aunque el lienzo esté virtualizado.
    let nodes = 0;
    walk(page.children, () => { nodes++; });
    const shot = await bridge.request("screenshot", payload, nodes > 10_000 ? 120_000 : 20_000, p[READ_PRESENCE]?.signal, scopeOf(p)?.windowId);
    if (!shot || typeof shot !== "object" || Array.isArray(shot)) throw new Error("el editor no devolvió una captura");
    if (store.active !== source) throw new Error("se cambió de documento durante la captura");
    // `page` de la página capturada, para el texto del MCP («página «X»: {w}×{h}px»).
    const { layout: rawLayout, ...rest } = shot as Record<string, unknown>;
    const result: Record<string, unknown> = { ...rest, page: pageRef(page) };
    delete result.renderedRevision;
    if (payload.documentHash && rest.documentHash === payload.documentHash && rest.revision === payload.revision) result.renderedRevision = payload.revision;
    // Lo mide el editor: dato no confiable; se acota, se valida y se completa con nombre y tipo del documento.
    const layout = payload.layout ? captureLayoutOf(doc, rawLayout) : [];
    if (layout.length) result.layout = layout;
    if (wantsExpand && !expand) {
      const prev = Array.isArray(result.warnings) ? result.warnings.filter((w) => w !== EXPAND_IGNORED) : [];
      result.warnings = [...prev, EXPAND_IGNORED];
    }
    return { result };
  };
  /** Ventanas visibles del documento activo con selección: la única que da un destino implícito a un cliente externo. */
  const selectedViews = (id: string) => id === store.active
    ? bridge.views?.().filter(view => view.docId === id && !view.home && view.selection.length)
    : undefined;
  /**
   * Página implícita de un cliente sin ámbito: la misma que anuncia `getState` (#39). Con varias ventanas
   * seleccionadas en páginas distintas, `strict` exige `page` en lugar de elegir la última navegada.
   */
  const implicitPage = (doc: JavDocument, id: string, strict = false) => {
    const selected = selectedViews(id);
    if (strict && selected && selected.length > 1 && new Set(selected.map(view => view.pageId)).size > 1)
      throw new Error("hay varias ventanas con selección en páginas distintas; indica `page` (lee las páginas con jav_get_state)");
    const view = selected?.length === 1 ? selected[0] : undefined;
    return pageById(doc, view?.pageId ?? store.activePage(id)) ?? doc.pages[0]!;
  };
  const pageFor = (doc: JavDocument, id: string, p: Params) => {
    const scope = scopeOf(p);
    if (scope?.docId === id && p.page === undefined) return pageParam(doc, { ...p, page: scope.pageId });
    return pageParam(doc, p, store.activePage(id));
  };
  // Las mutaciones de un documento (leer → aplicar → commit) van en cola: dos lotes concurrentes
  // (editor por WS, otro agente) no pueden partir del mismo documento y pisarse. La E/S previa
  // (adjuntos) se hace fuera de la cola, para no bloquear al resto mientras tanto.
  const exclusive = options.exclusive ?? createDocLocks();

  /** Un kit en un commit: ejes, variables y nodos juntos, para que deshacer lo revierta entero. Llamar dentro de `exclusive`. */
  const importOneKit = async (id: string, kitId: string, includeDemo: boolean, agent: string, p: Params) => {
    const doc = await store.get(id);
    const page = pageFor(doc, id, p);
    const kit = importKit(doc, kitId, includeDemo, 120, page.id);
    const hasThemes = Object.keys(kit.themes).length > 0;
    const patched = hasThemes || Object.keys(kit.variables).length
      ? applyVariablesPatch(doc, { variables: kit.variables, ...(hasThemes ? { themes: kit.themes } : {}) })
      : { doc: cloneDocumentData(doc), warnings: [] };
    // Cada sección respeta el límite de applyOps. Un error en la última descarta el borrador entero.
    let next = patched.doc;
    const changed: string[] = [];
    for (const ops of kit.batches) {
      const result = applyOps(next, ops, { page: page.id });
      next = result.doc;
      changed.push(...result.changed);
    }
    // La actividad y el resaltado del agente solo necesitan las raíces, no miles de descendientes.
    const topLevel = kitRoots(next, page.id, changed);
    await store.commit(id, next, { agent, summary: `Kit ${kitById(kitId)?.name}`, nodeIds: topLevel, pageId: page.id });
    return {
      components: kit.components,
      addedVariables: Object.keys(kit.variables),
      addedThemes: Object.keys(kit.themes),
      warnings: [...kit.warnings, ...patched.warnings],
      topLevel,
      page: page.id,
    };
  };

  const aliases = createAliasMemory();
  /** La conversación, no su nombre: otra con el mismo nombre, o un cliente externo que firme igual, no la hereda. */
  const aliasOwner = (p: Params, agent: string) => (p.chat === true ? options.chatOwnerOf?.(agent) ?? null : null);
  /** Misma validación atómica para confirmar o previsualizar; no escribe en el store. */
  const prepareBatch = (before: JavDocument, ops: Op[], p: Params, id: string, agent: string, maxCreated?: number, owner = aliasOwner(p, agent)) => {
    let doc = before;
    // Variables y temas del mismo lote (crear una variable y usarla, un eje y ponerlo en un frame):
    // un solo commit, un solo paso de deshacer. Mismas reglas que setVariables (alias, ciclos, ejes).
    const patch = variablesPatchOf(p);
    const zone = zoneFor(agent, id);
    if (zone) {
      if (pageOpsIn(ops).length) throw new Error(pageOpsMessage(shortName(agent)));
      const violations = patch ? variablePatchViolations(before, patch) : [];
      if (violations.length) throw new Error(variablesMessage(violations));
    }
    const varWarnings: string[] = [];
    if (patch) {
      const patched = applyVariablesPatch(doc, patch);
      doc = patched.doc;
      varWarnings.push(...patched.warnings);
    }
    const known = aliases.of(id, owner);
    // `page: "@landing"` del lote: página creada por esta conversación en uno anterior.
    const alias = typeof p.page === "string" && p.page.startsWith("@") ? p.page.slice(1) : null;
    const earlierPage = alias !== null && known.earlier && Object.hasOwn(known.earlier, alias) && !reservesAlias(aliasesIn(ops), alias) ? pageById(doc, known.earlier[alias]!) : undefined;
    const page = earlierPage ?? pageFor(doc, id, p);
    // Un intercambio de tokens puede cambiar solo variables/temas; conserva el mismo commit y candado.
    const result: BatchResult = patch && Array.isArray(ops) && ops.length === 0
      ? {doc, bindings:{}, changed:[], warnings:[], entries:[], pages:[]}
      : applyOps(doc, ops, { page: page.id, editor: fromEditor(p), ...known, ...(maxCreated !== undefined ? { maxCreated } : {}) });
    // Frame web: solo la persona pone o cambia una dirección, desde el WebSocket del editor (`EDITOR_ORIGIN`, un
    // símbolo que ningún cliente JSON puede mandar). Ningún agente, tampoco duplicando ni con una firma parecida.
    assertWebFrameOrigin(p, before, result.doc);
    if (zone) {
      // Se compara con el documento de antes de todo el lote (variables incluidas); sin commit si algo se sale.
      const violators = zoneViolations(before, result.doc, result.changed, zone.zoneId);
      if (violators.length) throw new Error(zoneMessage(shortName(agent), zone, violators));
    }

    return { result, page, varWarnings };
  };
  /** Variables (las del propio lote mandan) y tamaños con los que se entiende un interlineado escrito en px. */
  const lenientContext = (doc: JavDocument, variables: unknown): LenientContext => ({
    number: (name) => {
      const own = variables && typeof variables === "object" && Object.hasOwn(variables, name) ? (variables as Record<string, { value?: unknown }>)[name]?.value : undefined;
      const value = own ?? (Object.hasOwn(doc.variables, name) ? doc.variables[name]?.value : undefined);
      return typeof value === "number" ? value : undefined;
    },
    fontSize: (nodeId) => locate(doc, nodeId)?.node.fontSize,
  });
  // La vista previa pasa los mismos controles que el lote: solo lectura, documento del grupo y zona (en prepareBatch).
  options.onBatchPreview?.((before, id, agent, { ops, variables, page }) => {
    const groupDoc = guards.groupDocFor(agent);
    if (guards.isReadOnly(agent) || (groupDoc !== null && groupDoc !== id)) throw new Error("vista previa fuera de su documento");
    return applyLenient(ops, (tried) => prepareBatch(before, tried, { chat: true, ...(variables ? { variables } : {}), ...(page ? { page } : {}) } as Params, id, agent), lenientContext(before, variables)).result.result.doc;
  });

  const designContext = createDesignContext({store,bridge,guards,options,exclusive,icons:iconResolverFor,receipts:options.handoffReceipts,onHandoff:options.onHandoffReceipt});
  const rpc: Rpc = {
    getDesignContext: designContext,
    ...createProposalPreviewRpc({ store, guards, exclusive,
      identityOf: options.proposalIdentityOf, render: options.proposalRenderer, fonts: options.proposalFonts,
      prepare: async (before, p) => {
        const ops = await resolveAttachmentSources(p.ops as Op[], attachments);
        await ensureIconCatalogs();
        const prepared = prepareBatch(before, ops, p, String(p.docId), signatureOf(p));
        return { ...prepared.result, warnings: [...prepared.varWarnings, ...prepared.result.warnings, ...fontWarnings(prepared.result.doc, ops), ...fillOnTextWarnings(prepared.result.doc, ops)] };
      },
    }),
    ...createCodeRpc(store, options.codeRuntime ?? createCodeRuntime(), p => rpc.batch!(p), guards, exclusive),
    ...createCommentsRpc({ store, docId, exclusive, guards }),
    ...createAuditRpc({ store, docId }),
    getReference: createReferenceRpc(options.referenceRenderer),
    ...createCreativeRpc({ store, docId, exclusive, guards, batch: p => rpc.batch!(p) }),
    ...createMotionRpc(store, bridge, (p) => rpc.batch!(p), refuseReadOnly, docId, async (p, id) => {
      const agent = signatureOf(p);
      await assertGroupDoc(agent, id);
      const zone = zoneFor(agent, id);
      if (zone && zone.zoneId !== p.id) throw new Error("Motion: exporta solo el frame de tu zona");
    }),
    async setPrototypeLinks(p) {
      refuseReadOnly(p);
      if (!isNodeIdParam(p.id)) throw new Error("prototype: indica un id de nodo real");
      const prototype = PrototypeLinksSchema.parse(p.links);
      return rpc.batch!({ docId: p.docId, agent: p.agent, ops: [{ op: "update", id: p.id, props: { prototype: prototype.length ? prototype : null } }], intent: "Editar prototipo" });
    },
    async getPrototypeLinks(p) {
      const doc = await store.get(docId(p));
      if (p.id !== undefined) {
        if (!isNodeIdParam(p.id)) throw new Error("prototype: id inválido");
        const node = locate(doc, p.id)?.node;
        if (!node) throw new Error("prototype: nodo inexistente");
        return { nodes: [{ id: node.id, links: cloneDocumentData(node.prototype ?? []) }] };
      }
      const all: JavNode[] = [];
      for (const page of doc.pages) walk(page.children, (n) => { if (n.prototype?.length) all.push(n); });
      const nodes = all.slice(0, 500);
      return { nodes: nodes.map((n) => ({ id: n.id, links: cloneDocumentData(n.prototype ?? []) })), limit: 500, truncated: all.length > 500 };
    },
    ...createDeckRpc((p) => rpc.batch!(p)),
    ...createStyleRpc({ store, docId, exclusive, guards }),
    // Spec 023 · D5: `importSvg` es un `insert` por este mismo `batch` (zonas, solo lectura, firma e historial).
    ...createSvgRpc({ batch: (p) => rpc.batch!(p) }),
    // Spec 032 · D11: librerías compartidas (lectura del origen fuera de la cola, plan dentro, un commit).
    ...createLibraryRpc({
      store,
      index: libraryIndex,
      updateRegistry: options.updateRegistry,
      registrySource: options.registrySource,
      docId,
      exclusive,
      batch: (p) => rpc.batch!(p),
      guards,
      randomId: options.randomId ?? mathRandomId,
    }),
    async health() {
      // instance: id que pone la app de escritorio al lanzar su servidor, para comprobar que responde el suyo.
      const rawDesktopPid = process.env.JAV_DESKTOP_PID ?? "";
      const desktopPid = /^\d+$/.test(rawDesktopPid) ? Number(rawDesktopPid) : NaN;
      return {
        ok: true, app: "Jav Design", instance: process.env.JAV_INSTANCE_ID ?? null,
        // Canal que fija la app de escritorio al lanzarlo: producción y Nightly nunca reutilizan el servidor de la otra.
        channel: process.env.JAV_DESKTOP_CHANNEL === "nightly" ? "nightly" : "production",
        buildId: process.env.JAV_BUILD_ID ?? null, pid: process.pid,
        desktopPid: Number.isSafeInteger(desktopPid) && desktopPid > 0 ? desktopPid : null,
        active: store.active, editorConnected: bridge.connected(), nativeRendererConnected: bridge.nativeConnected?.() ?? false,
      };
    },
    ...createHomePreviewRpc(store, refuseReadOnly),

    async listDocuments() {
      return { active: store.active, documents: await store.list() };
    },

    async openDocument(p) {
      refuseReadOnly(p);
      refuseDocuments(signatureOf(p));
      await store.activate(str(p.id, "id"));
      options.onDocumentActivated?.(signatureOf(p));
      return { active: store.active };
    },

    async createDocument(p) {
      refuseReadOnly(p);
      refuseDocuments(signatureOf(p));
      const id = await store.create(str(p.name, "name"), typeof p.template === "string" ? p.template : "blank");
      await store.activate(id);
      options.onDocumentActivated?.(signatureOf(p));
      return { id, active: id };
    },

    async importDocument(p) {
      refuseReadOnly(p);
      refuseDocuments(signatureOf(p));
      // Sprint 7 · R7: agentes (MCP, chat) por el contrato estricto; la persona (WS «Tú», CLI) como siempre.
      if (isAgentImport(p, options.isChatAgent)) {
        return importDocumentForAgent(
          { store, readOnlyOf: guards.isReadOnly, groupDocOf: guards.groupDocFor, isChatAgent: options.isChatAgent, documentsAllowedOf: options.documentsAllowedOf, dropWeb: true },
          p,
        );
      }
      // C12: solo el `doc:import` del editor (`EDITOR_ORIGIN`) conserva las direcciones de frames web.
      const { id, dropped } = await store.importDocument(str(p.content, "content"), str(p.name, "name"), { dropWeb: !fromEditor(p) });
      await store.activate(id);
      return { id, active: id, dropped };
    },

    async getState(p) {
      const id = docId(p);
      const doc = await store.get(id);
      const scope = scopeOf(p);
      // Igual que getDesignContext, solo una ventana visible con selección puede dar un destino implícito.
      const selected = !scope ? selectedViews(id) : undefined;
      const view = selected?.length === 1 ? selected[0] : undefined;
      const active = scope?.docId === id ? pageFor(doc, id, { ...p, page: scope.pageId })
        : scope ? pageById(doc, store.activePage(id)) ?? doc.pages[0] : implicitPage(doc, id);
      const page = pageParam(doc, p, active.id);
      const ids = scope?.docId === id ? scope.selection
        : selected ? view?.selection ?? [] : !scope && id === store.active ? store.selection : [];
      // El árbol puede haber cambiado antes de que llegue la selección actualizada por el WS.
      const selection = ids.filter(nodeId => nodeId.includes("/") ? !!findResolved(doc, nodeId) : !!treeIndex(doc).node(nodeId));
      if (detailOf(p.detail) === "concise") {
        // Sin librerías (no lee el índice), componentes ni valores de tokens: solo para orientarse.
        const roots = page.children.slice(0, CONCISE_LIMITS.topLevel);
        return {
          detail: "concise",
          document: { id, name: doc.name, updatedAt: doc.meta.updatedAt },
          editorConnected: bridge.connected(),
          selection,
          selectionDetails: selectionDetails(doc, selection),
          pages: doc.pages.map((pg) => ({ id: pg.id, name: pg.name, topLevel: pg.children.length })),
          activePage: pageRef(active),
          page: pageRef(page),
          topLevel: roots.map((n) => ({ id: n.id, name: n.name, type: n.type, x: n.x ?? 0, y: n.y ?? 0, ...sizeOf(n), childCount: n.children?.length ?? 0 })),
          ...(roots.length < page.children.length ? { topLevelOmitted: page.children.length - roots.length } : {}),
          componentCount: components(doc).length,
          libraryCount: doc.libraries?.length ?? 0,
          variableCount: Object.keys(doc.variables).length,
          tokens: conciseTokens(tokensSummary(doc)),
          themes: themesOf(doc).map((a) => ({ id: a.id, name: a.name, modes: a.modes.length })),
          fonts: ownFonts(doc).map((f) => f.family),
        };
      }
      const variants = variantsState(doc);
      const libs = await librariesState(doc, libraryIndex);
      return {
        document: { id, name: doc.name, updatedAt: doc.meta.updatedAt },
        editorConnected: bridge.connected(),
        selection,
        selectionDetails: selectionDetails(doc, selection),
        pages: doc.pages.map((pg) => ({
          id: pg.id,
          name: pg.name,
          topLevel: pg.children.length,
          nodes: pg.children.reduce((sum, n) => sum + countNodes(n), 0),
          ...libs.page(pg),
        })),
        activePage: pageRef(active),
        page: pageRef(page),
        topLevel: page.children.map((n) => ({
          id: n.id,
          name: n.name,
          type: n.type,
          x: n.x ?? 0,
          y: n.y ?? 0,
          ...sizeOf(n),
          childCount: n.children?.length ?? 0,
        })),
        components: components(doc).map((c) => ({ id: c.id, name: c.name, page: pageOf(doc, c.id)?.id ?? null, children: c.children?.map((k) => k.id), ...slotsEntry(doc, c.id), ...variants.entry(c.id), ...libs.component(c.id) })),
        ...variants.extra,
        ...libs.extra,
        variableCount: Object.keys(doc.variables).length,
        // Resumen acotado para elegir tokens sin otra llamada; el detalle completo sigue en jav_get_variables.
        tokens: tokensSummary(doc),
        themes: themesOf(doc),
        fonts: ownFonts(doc),
      };
    },

    async getNodes(p) {
      const id = docId(p);
      const doc = await store.get(id);
      // El MCP ya no rechaza depth fuera de rango (los agentes piden 12 o 20): aquí se recorta.
      const depth = typeof p.depth === "number" && Number.isFinite(p.depth) ? Math.min(Math.max(Math.trunc(p.depth), 0), NODE_DEPTH.max) : NODE_DEPTH.default;
      const ids = Array.isArray(p.ids) ? (p.ids as string[]) : null;
      // Sin ids: raíces de la página. Con ids (globales), `page` no filtra pero se valida igual.
      const page = pageFor(doc, id, p);
      if (p.dataRead !== undefined) {
        if (ids?.length !== 1 || !isNodeIdParam(ids[0])) throw new Error('dataRead requiere un único id de nodo válido');
        const node = p.resolveInstances ? findResolved(doc, ids[0]) : (locate(doc, ids[0])?.node ?? findResolved(doc, ids[0]));
        if (!node) throw new Error('El nodo no existe');
        const result = readNodeData(node, p.dataRead);
        p[READ_PRESENCE]?.begin({ doc, docId: id, pageId: page.id, ids });
        return result;
      }
      if (!ids || ids.every(value => typeof value === "string")) {
        p[READ_PRESENCE]?.begin({ doc, docId: id, pageId: page.id, ids: ids ?? [] });
      }
      if (detailOf(p.detail) === "concise") {
        const budget = conciseBudget();
        if (!ids?.length) {
          const nodes = page.children.map((n) => conciseNode(n, depth, budget));
          return { detail: "concise", page: pageRef(page), nodes, ...(budget.truncated ? { truncated: true } : {}) };
        }
        const nodes = ids.map((nodeId) => {
          const node = p.resolveInstances ? findResolved(doc, nodeId) : (locate(doc, nodeId)?.node ?? findResolved(doc, nodeId));
          if (!node) return { id: nodeId, error: "no existe" };
          return { ...conciseNode(node, depth, budget), parent: locate(doc, nodeId)?.parent?.id ?? null, page: pageOf(doc, nodeId)?.id ?? null };
        });
        return { detail: "concise", nodes, ...(budget.truncated ? { truncated: true } : {}) };
      }
      // Spec 020 · D5: trazados de más de 200 puntos van como `d` (`pathsFormat: "d"`), para no inundar el contexto.
      if (!ids?.length) return { page: pageRef(page), nodes: page.children.map((n) => compactPathsView(truncate(n, depth))) };
      return {
        nodes: ids.map((nodeId) => {
          const node = p.resolveInstances ? findResolved(doc, nodeId) : (locate(doc, nodeId)?.node ?? findResolved(doc, nodeId));
          if (!node) return { id: nodeId, error: "no existe" };
          const located = locate(doc, nodeId);
          return { ...compactPathsView(truncate(node, depth)), parent: located?.parent?.id ?? null, page: pageOf(doc, nodeId)?.id ?? null };
        }),
      };
    },

    async searchNodes(p) {
      const id = docId(p);
      const doc = await store.get(id);
      const type = typeof p.type === "string" ? p.type : null;
      // Con type, query puede ir vacía: «todas las imágenes» es una búsqueda legítima.
      const q = (type && (p.query === undefined || p.query === "") ? "" : str(p.query, "query")).toLowerCase();
      const pages = p.page === "*" ? doc.pages : [pageFor(doc, id, p)];
      p[READ_PRESENCE]?.begin({ doc, docId: id, pageId: pages.length === 1 ? pages[0]?.id : undefined, ids: [] });
      const hits: { id: string; type: string; name?: string; text?: string; parent: string | null; page: string }[] = [];
      for (const page of pages) {
        walk(page.children, (n, parent) => {
          if (type && n.type !== type) return;
          const hay = `${n.name ?? ""} ${n.text ?? ""} ${n.id}`.toLowerCase();
          if (hay.includes(q) || nodeDataTextMatches(n, q)) hits.push({ id: n.id, type: n.type, name: n.name, text: n.text, parent: parent?.id ?? null, page: page.id });
        });
      }
      return { results: hits.slice(0, MAX_SEARCH_RESULTS), total: hits.length };
    },

    async batch(p) {
      // Spec 066 · D7: el carril solo llega como símbolo (llamadas internas); la clave de texto nunca lo activa.
      if (Object.hasOwn(p, "lane")) throw new Error(LANE_PARAM_MESSAGE);
      const pen = p[PEN_COMMIT];
      const maxCreated = pen ? PEN_CONVERT_LIMITS.maxNodes : laneMaxCreated(p[BATCH_LANE]);
      refuseReadOnly(p);
      const id = docId(p);
      const agent = signatureOf(p);
      // Se fija al entrar: reasignar el nombre a mitad del lote no cambia de quién son los alias.
      const owner = aliasOwner(p, agent);
      await assertGroupDoc(agent, id);
      // Adjuntos antes de leer el documento: un error descarta el lote entero y la E/S
      // no queda entre la lectura y el commit.
      const ops = await resolveAttachmentSources(p.ops as Op[], attachments);
      // Spec 033 · D7: con los catálogos de Material y Phosphor cargados, applyOps avisa de sus iconos inexistentes.
      // Idempotente: solo cuesta la primera vez.
      await ensureIconCatalogs();
      return exclusive(id, async () => {
        const before = await store.get(id);
        p[BATCH_GUARD]?.(before);
        if (p.expectedVariables !== undefined && (typeof p.expectedVariables !== 'string' || p.expectedVariables !== JSON.stringify(before.variables))) throw new Error('Las variables cambiaron. Vuelve a preparar la sincronización.');
        if (p.expectedThemes !== undefined && (typeof p.expectedThemes !== 'string' || p.expectedThemes !== JSON.stringify(before.themes ?? {}))) throw new Error('Los temas cambiaron. Vuelve a preparar la sincronización.');
        const web = p[BATCH_WEB_IMPORT];
        web?.signal?.throwIfAborted();
        const staged = web?.fonts.length ? stageWebFonts(before, web.fonts) : before;
        let scopedOps = ops;
        const insert = ops[0];
        const root = insert?.op === "insert" && insert.node && typeof insert.node === "object" ? insert.node as Record<string, unknown> : null;
        if (web?.onRootName && ops.length === 1 && insert?.op === "insert" && typeof root?.name === "string") {
          const rootNames = new Set(pageById(before, String(p.page))?.children.map(node => node.name));
          const base = root.name;
          let name = base;
          for (let suffix = 2; rootNames.has(name); suffix++) name = `${base} (${suffix})`;
          scopedOps = [{ ...insert, node: { ...root, name } }];
          web.onRootName(name);
        }
        // Lotes de un modelo (`lenient`, lo pone el MCP): un desliz de una propiedad se corrige o se quita con aviso.
        const attempt = p.lenient === true
          ? applyLenient(scopedOps, (tried) => prepareBatch(staged, tried, p, id, agent, maxCreated, owner), lenientContext(staged, p.variables))
          : { result: prepareBatch(staged, scopedOps, p, id, agent, maxCreated, owner), dropped: [] as string[] };
        const { result, page, varWarnings } = attempt.result;
        await p[BATCH_RESULT_GUARD]?.(before, result.doc);
        const intent = typeof p.intent === "string" && p.intent ? `${p.intent} · ` : "";
        const { summary, created } = describeBatch(result.doc, result.entries, result.bindings);
        // Validate even equal-value edits. Only the generated timestamp is ignored;
        // metadata, variables, pages and normalization repairs remain real changes.
        const unchanged = isDeepStrictEqual(before, {
          ...result.doc, meta: { ...result.doc.meta, updatedAt: before.meta.updatedAt },
        });
        // Replacement batches mark whole subtrees for validation. Refine their
        // activity/presence footprint without another full index for ordinary edits.
        // Moves can change only a parent's child order (not the moved node's
        // fields), so their touched IDs must remain intact for activity/presence.
        const delta = !unchanged && result.changed.length > 1 && ops.every(op => op.op === "replace")
          ? createDocumentDelta(before, result.doc) : null;
        const semanticIds = delta ? new Set([...delta.nodes.map(node => node.id), ...delta.removed]) : null;
        const effective = unchanged ? [] : semanticIds ? result.changed.filter(id => semanticIds.has(id)) : result.changed;
        const differs = effective.length !== result.changed.length;
        const committed = unchanged ? await store.acknowledgeIf(id, before) : await store.commitIf(id, before, result.doc, {
          agent,
          summary: intent + feedSummary(result.doc, result.entries, result.bindings),
          nodeIds: effective,
          pageId: feedPage(result.doc, effective, result.pages, page.id),
          // Solo la persona agrupa sus pasos: un agente no puede esconder cambios dentro de otro Deshacer.
          ...(fromEditor(p) && typeof p.gesture === "string" && GESTURE_RE.test(p.gesture) ? { gesture: p.gesture } : {}),
        }, web?.signal, pen ?? web?.assertCurrent, web?.verifySelection);
        if (!committed) throw new Error("El documento cambió antes de confirmar el lote.");
        aliases.remember(id, owner, result.bindings);
        const warnings = [...attempt.dropped, ...varWarnings, ...result.warnings, ...fontWarnings(result.doc, ops), ...fillOnTextWarnings(result.doc, ops)];
        return { summary, created, bindings: result.bindings, changed: result.changed, warnings, pages: result.pages,
          ...(differs ? { effectiveChanged: effective } : {}), ...(unchanged ? { unchanged: true } : {}) };
      });
    },

    async getVariables(p) {
      const doc = await store.get(docId(p));
      return { variables: doc.variables, themes: themesOf(doc) };
    },

    /** `{ variables?, themes? }` (al menos uno) → un solo commit. Devuelve los avisos (alias que quedan rotos…). */
    async setVariables(p) {
      refuseReadOnly(p);
      const patch = variablesPatchOf(p);
      if (!patch) throw new Error('falta "variables" o "themes"');
      const id = docId(p);
      const agent = signatureOf(p);
      await assertGroupDoc(agent, id);
      const { warnings } = await exclusive(id, async () => {
        if (zoneFor(agent, id)) {
          const violations = variablePatchViolations(await store.get(id), patch);
          if (violations.length) throw new Error(variablesMessage(violations));
        }
        return store.setVariables(id, patch.variables ?? {}, agent, patch.themes);
      });
      return { ok: true, warnings };
    },

    /**
     * Fuentes propias (solo desde el editor por WebSocket; el MCP no lo expone): `{ add?: FontInput[], remove?: id[] }`
     * → un commit. El formato sale de los magic bytes y el id del SHA-256 de los bytes.
     */
    async setFonts(p) {
      refuseReadOnly(p);
      refuseDocuments(signatureOf(p));
      const add = fontInputs(p.add);
      const remove = fontIds(p.remove);
      const id = docId(p);
      const agent = signatureOf(p);
      return exclusive(id, async () => {
        const doc = await store.get(id);
        const result = applyFontsPatch(doc, { add, remove }, fontId);
        const before = Object.keys(doc.fonts ?? {}).sort().join();
        const after = Object.keys(result.doc.fonts ?? {}).sort().join();
        // Volver a subir un archivo que ya está no crea un paso de deshacer vacío.
        if (before !== after) await store.commit(id, result.doc, { agent, summary: result.summary, nodeIds: [] });
        return { ok: true, ids: result.ids, warnings: result.warnings };
      });
    },

    /**
     * Fuentes para agentes (solo lectura): las del documento (usadas por textos o propias, con sus usos) y
     * las de Google que coinciden con `query`/`category` (`limit` 1–50, por defecto 20).
     */
    async listFonts(p) {
      const doc = await store.get(docId(p));
      const query = typeof p.query === "string" ? p.query.slice(0, FONT_LIST_LIMITS.maxQuery) : "";
      let category: FontCategory | undefined;
      if (p.category !== undefined && p.category !== null && p.category !== "") {
        if (typeof p.category !== "string" || !(CATEGORY_CODES as readonly string[]).includes(p.category)) {
          throw new Error(`categoría inválida; usa una de: ${CATEGORY_CODES.join(", ")}`);
        }
        category = p.category as FontCategory;
      }
      const limit = typeof p.limit === "number" && Number.isFinite(p.limit) ? Math.min(Math.max(Math.round(p.limit), 1), FONT_LIST_LIMITS.maxLimit) : FONT_LIST_LIMITS.defaultLimit;
      const families = new Map<string, string>();
      for (const family of usedFonts(doc).keys()) families.set(family.toLowerCase(), family);
      for (const f of ownFonts(doc)) if (!families.has(f.family.toLowerCase())) families.set(f.family.toLowerCase(), f.family);
      const q = foldText(query);
      const document = [...families.values()]
        .filter((family) => !q || foldText(family).includes(q))
        .filter((family) => !category || fontSource(doc, family) === "document" || googleFont(family)?.category === category)
        .map((family) => ({
          family,
          source: SOURCE_LABEL[fontSource(doc, family)],
          weights: availableWeights(doc, family),
          italic: hasItalic(doc, family),
          uses: fontUses(doc, family).length,
        }))
        .sort((a, b) => b.uses - a.uses || a.family.localeCompare(b.family));
      const matches = searchGoogleFonts(query, category);
      return {
        document,
        google: matches.slice(0, limit).map((f) => ({ family: f.family, category: f.category, weights: f.weights, italic: f.italic })),
        googleTotal: matches.length,
      };
    },

    async screenshot(p) {
      return (await capture(p, undefined, true)).result;
    },

    async exportImage(p) {
      // `jav_export_image` escribe a disco: un agente de solo lectura no exporta (como exportHtml/exportReact).
      refuseReadOnly(p);
      const doc = await store.get(docId(p));
      const id = typeof p.id === "string" && p.id ? p.id : undefined;
      // El ajuste guardado en la capa (spec 027 · D1) solo rellena lo que no se pidió; sin capa, PNG 1×.
      const saved = id ? (locate(doc, id)?.node ?? findResolved(doc, id))?.export : undefined;
      const rawFormat = p.format === undefined || p.format === null || p.format === "" ? (saved?.format ?? DEFAULT_EXPORT.format) : p.format;
      if (typeof rawFormat !== "string" || !(EXPORT_FORMATS as readonly string[]).includes(rawFormat)) {
        throw new Error(`formato inválido; usa uno de: ${EXPORT_FORMATS.join(", ")}`);
      }
      const format = rawFormat as ExportFormat;
      const scale = typeof p.scale === "number" ? p.scale : (saved?.scale ?? DEFAULT_EXPORT.scale);
      // El editor no sabe hacer PDF: se le pide un JPEG y el servidor lo envuelve (D4).
      const raster: RasterFormat = format === "pdf" ? "jpeg" : format;
      const { result } = await capture({ ...p, scale }, raster);
      const mimeType = capturedMime(result, raster);
      if (format !== "pdf") return { ...result, format, mimeType };
      if (typeof result.data !== "string" || typeof result.width !== "number" || typeof result.height !== "number") {
        throw new Error("el editor no devolvió una imagen");
      }
      // `width`/`height` son px de la imagen; la página del PDF va en px CSS (la imagen lleva `scale`× de resolución).
      const real = typeof result.scale === "number" && result.scale > 0 ? result.scale : scale;
      const jpeg = new Uint8Array(Buffer.from(result.data, "base64"));
      const pdf = imagesToPdf([{ jpeg, width: result.width / real, height: result.height / real }]);
      return {
        format,
        pdf: Buffer.from(pdf).toString("base64"),
        width: result.width,
        height: result.height,
        scale: real,
        warnings: Array.isArray(result.warnings) ? result.warnings : [],
        page: result.page,
      };
    },

    /**
     * PDF de presentación (spec 029) para agentes: una página por diapositiva de `page`, cada una capturada en serie
     * como JPEG (cada captura con su propio tiempo del bridge, no uno global para todo el PDF).
     */
    async exportPresentation(p) {
      refuseReadOnly(p);
      if (p.format !== undefined && p.format !== "pdf" && p.format !== "pptx") throw new Error("Formato de presentación inválido");
      if (p.includeNotes !== undefined && typeof p.includeNotes !== "boolean") throw new Error("includeNotes debe ser booleano");
      // Documento fijado al empezar: entre capturas no puede cambiar, o el PDF mezclaría dos documentos.
      const source = docId(p);
      if (store.active !== source) throw new Error("El documento de la exportación ya no está activo");
      const doc = await store.get(source);
      const page = pageFor(doc, source, p);
      if (p.format === "pptx") return createPptxExporter(store, bridge)(source, page, p.includeNotes === true, p[PPTX_ABORT]);
      const slides = slidesOf(doc, page.id);
      if (!slides.length) {
        throw new Error(`la página «${page.name}» no tiene diapositivas: son los frames de primer nivel visibles de la página`);
      }
      if (slides.length > MAX_SLIDES) throw new Error(`la página «${page.name}» tiene ${slides.length} diapositivas; como mucho ${MAX_SLIDES} por PDF`);
      const scale = typeof p.scale === "number" && Number.isFinite(p.scale) ? Math.min(Math.max(p.scale, SLIDE_LIMITS.minScale), SLIDE_LIMITS.maxScale) : SLIDE_LIMITS.defaultScale;
      const pages: PdfPage[] = [];
      const warnings = new Set<string>();
      for (const slide of slides) {
        if (store.active !== source) throw new Error("se cambió de documento durante la exportación");
        const { result } = await capture({ id: slide.id, scale, context: 0 }, "jpeg");
        capturedMime(result, "jpeg");
        if (typeof result.data !== "string" || typeof result.width !== "number" || typeof result.height !== "number") {
          throw new Error(`el editor no devolvió la diapositiva «${slide.name}»`);
        }
        const real = typeof result.scale === "number" && result.scale > 0 ? result.scale : scale;
        pages.push({ jpeg: new Uint8Array(Buffer.from(result.data, "base64")), width: result.width / real, height: result.height / real });
        if (Array.isArray(result.warnings)) for (const w of result.warnings) if (typeof w === "string") warnings.add(w);
      }
      const pdf = imagesToPdf(pages);
      return { format: "pdf", pdf: Buffer.from(pdf).toString("base64"), pages: pages.length, scale, page: pageRef(page), warnings: [...warnings] };
    },

    async findSpace(p) {
      const id = docId(p);
      const doc = await store.get(id);
      const page = pageFor(doc, id, p);
      const gap = typeof p.gap === "number" ? p.gap : 120;
      let right = 0;
      for (const n of page.children) {
        const w = typeof n.width === "number" ? n.width : 400;
        const h = typeof n.height === "number" ? n.height : 400;
        // Una raíz girada ocupa su caja visual (AABB), centrada en la caja sin girar (spec 013 · D10).
        const end = typeof n.rotation === "number" && n.rotation !== 0 ? (n.x ?? 0) + w / 2 + rotatedAabb(w, h, n.rotation).w / 2 : (n.x ?? 0) + w;
        right = Math.max(right, end);
      }
      return { x: page.children.length ? right + gap : 0, y: 0, width: p.width, height: p.height, page: page.id };
    },

    async exportSite(p) {
      refuseReadOnly(p);
      const source = docId(p);
      const agent = signatureOf(p);
      await assertGroupDoc(agent, source);
      const nodeId = str(p.id, "id");
      const frozen = await exclusive(source, async () => {
        if (guards.groupDocFor(agent) || zoneFor(agent, source)) throw new Error("Un agente de grupo no puede publicar sitios.");
        const { doc, revision } = await store.getVersioned(source);
        if (p.expectedRevision !== undefined && p.expectedRevision !== revision) {
          throw new Error("Cambió la revisión del documento. Vuelve a descargar el sitio.");
        }
        return { doc: cloneDocumentData(doc), revision };
      });
      const result = await materializeSite(frozen.doc, nodeId, options.siteFonts);
      if (p.expectedRevision !== undefined && store.headRevision(source) !== frozen.revision) {
        throw new Error("Cambió la revisión del documento. Vuelve a descargar el sitio.");
      }
      return { ...result, revision: frozen.revision };
    },

    async exportHtml(p) {
      refuseReadOnly(p);
      const id = docId(p);
      const doc = await store.get(id);
      if (p.prototype !== undefined && typeof p.prototype !== "boolean") throw new Error("prototype debe ser booleano");
      if (p.prototype === true) {
        if ([p.format, p.ids, p.fullDocument, p.assets, p.layerAttrs].some((v) => v !== undefined)) throw new Error("prototype no se combina con opciones de HTML estático");
        const start = typeof p.id === "string" ? p.id : p.page !== undefined ? prototypeFrames(doc).find((n) => pageFor(doc, id, p).children.includes(n))?.id : undefined;
        if (p.page !== undefined && !start) throw new Error("Prototipo: la página no tiene frames raíz visibles");
        return exportPrototypeHtml(doc, start, await iconResolverFor(doc, prototypeFrames(doc)));
      }
      if (typeof p.id === "string" && p.id) {
        const node = locate(doc, p.id)?.node;
        return { html: exportHtml(doc, { id: p.id }, undefined, node ? await iconResolverFor(doc, [node]) : undefined) };
      }
      const page = pageFor(doc, id, p);
      return { html: exportHtml(doc, { page: page.id }, undefined, await iconResolverFor(doc, page.children)) };
    },

    async exportReact(p) {
      refuseReadOnly(p);
      const id = docId(p);
      const doc = await store.get(id);
      const given = [p.id !== undefined, p.ids !== undefined, p.page !== undefined && p.page !== null].filter(Boolean).length;
      if (given > 1) throw new Error('usa solo uno de "id", "ids" o "page"');
      const nodes = (ids: string[]) => ids.flatMap((n) => locate(doc, n)?.node ?? []);
      if (p.ids !== undefined) {
        const ids = reactIds(p.ids);
        return exportReactMany(doc, { ids }, undefined, await iconResolverFor(doc, nodes(ids)));
      }
      if (p.page !== undefined && p.page !== null) {
        const page = pageFor(doc, id, p);
        return exportReactMany(doc, { page: page.id }, undefined, await iconResolverFor(doc, page.children));
      }
      const nodeId = str(p.id, "id");
      return exportReact(doc, nodeId, undefined, await iconResolverFor(doc, nodes([nodeId])));
    },

    /** Código del panel Código (spec 028) para agentes: `ids` (≤ 50), `id` o `page` (por defecto la activa). */
    async exportCode(p) {
      refuseReadOnly(p);
      if (typeof p.format !== "string" || !(CODE_FORMATS as readonly string[]).includes(p.format)) {
        throw new Error(`formato inválido; usa uno de: ${CODE_FORMATS.join(", ")}`);
      }
      const format = p.format as CodeFormat;
      const options = codeOptions(p);
      const given = [p.id !== undefined, p.ids !== undefined, p.page !== undefined && p.page !== null].filter(Boolean).length;
      if (given > 1) throw new Error('usa solo uno de "id", "ids" o "page"');
      const id = docId(p);
      const doc = await store.get(id);
      let target: CodeTarget;
      if (p.ids !== undefined) target = { ids: reactIds(p.ids) };
      else if (p.id !== undefined) target = { ids: [str(p.id, "id")] };
      else target = { page: pageFor(doc, id, p).id };
      // Raíces de lo exportado (los errores de destino los da exportCode con su texto de siempre).
      let roots: JavNode[] = [];
      try {
        roots = codeRoots(doc, target).roots.map((r) => r.node);
      } catch {
        roots = [];
      }
      return exportCode(doc, target, format, options, await iconResolverFor(doc, roots));
    },

    /** Spec 033 · D12: `jav_list_icons` (solo lectura, sin documento). */
    listIcons,

    async listKits() {
      return { kits: Object.values(KITS).map((k) => ({ id: k.id, name: k.name, description: k.description, ...(k.requires ? { requires: k.requires } : {}) })) };
    },

    async importKit(p) {
      refuseReadOnly(p);
      const id = docId(p);
      const kitId = str(p.kit, "kit");
      const agent = signatureOf(p);
      await assertGroupDoc(agent, id);
      return exclusive(id, async () => {
        refuseHistory(agent, id);
        // Las dependencias que falten van antes y sin demo, cada una en su commit (y su deshacer).
        const dependencies = missingKits(await store.get(id), kitId);
        for (const dep of dependencies) await importOneKit(id, dep, false, agent, p);
        return { ...(await importOneKit(id, kitId, p.includeDemo !== false, agent, p)), ...(dependencies.length ? { dependencies } : {}) };
      });
    },

    async undo(p) {
      refuseReadOnly(p);
      const id = docId(p);
      const agent = signatureOf(p);
      await assertGroupDoc(agent, id);
      return { undone: await exclusive(id, async () => {
        refuseHistory(agent, id);
        if (!(await store.fileInfo(id))?.regular) return false;
        await store.get(id);
        return store.undo(id, agent, webHistoryGuard(p));
      }) };
    },

    async redo(p) {
      refuseReadOnly(p);
      const id = docId(p);
      const agent = signatureOf(p);
      await assertGroupDoc(agent, id);
      return { redone: await exclusive(id, async () => {
        refuseHistory(agent, id);
        if (!(await store.fileInfo(id))?.regular) return false;
        await store.get(id);
        return store.redo(id, agent, webHistoryGuard(p));
      }) };
    },

    async guidelines(p) {
      return { text: guidelines(str(p.topic, "topic")) };
    },
  };
  rpcDisposers.set(rpc, () => designContext.dispose());
  rpcHandoffContexts.set(rpc, designContext.contextsFor);
  return rpc;
}
