import { EDITOR_SIGNATURE } from "../../core/agents/signature.ts";
import { webFrameOf, type WebFrame } from "../../core/model/webFrame.ts";
import { createHash, randomBytes } from "node:crypto";
import { MAX_RECEIPT_TARGETS, receiptOrigin, type ImportReceipt } from "../../core/model/importReceipt.ts";
import { MAX_ATTACHMENT_SIDE, MAX_CANVAS_BATCH_BYTES, MAX_CANVAS_IMAGE_BYTES } from "../../core/agents/chat.ts";
import { encodeBase64, fontFaceKey, isFontWeightRange, sniffFont } from "../../core/model/fontInfo.ts";
import type { FontInput } from "../../core/model/fontsPatch.ts";
import { sniffImage } from "../../core/model/imageInfo.ts";
import { compactFill, paintsOf } from "../../core/model/paints.ts";
import { MAX_PAGES, PAGE_NAME_MAX, pageNameError } from "../../core/model/pages.ts";
import { isSafeFont, isSafeFontFile } from "../../core/model/safe.ts";
import type { NodeInput } from "../../core/model/schema.ts";
import { collectIds } from "../../core/model/tree.ts";
import type { JavDocument } from "../../core/model/types.ts";
import type { Op } from "../../core/operations/ops.ts";
import type { WebDevice } from "../../core/web/devices.ts";
import { capturePageName, MAX_WEB_WARNINGS, missingPlaceholders, WEB_WARNINGS, webImportOp, type WebImageRef } from "../../core/web/webImport.ts";
import { isValidatedWebTree, parseWebTree, WEB_LIMITS, WEB_LIMITS_LANE, webTreeCutByNodes, WebTreeError, type WebTree } from "../../core/web/webTree.ts";
import { isLaneTree, markLaneTree } from "../web/extractV2.ts";
import { FONT_CAPTURE_LIMITS } from "../web/fonts.ts";
import { ATTACHMENT_PREFIX, resolveAttachmentSources } from "../storage/attachments.ts";
import { CaptureError } from "../web/captureSource.ts";
import type { CapturedFont, CapturedImage } from "../web/types.ts";
import { BATCH_GUARD, BATCH_WEB_IMPORT, WebFontConflict, BATCH_LANE, IMPORT_LANE_ENABLED } from "./batchGuard.ts";
import type { ImportWebResult, WebRpcDeps } from "./webRpc.ts";

/**
 * Lo común a «Importar web» (`webRpc.ts`) y «Capturar web» (`captureRpc.ts`), spec 066 · F2-T8: imágenes
 * (`sniffImage`, topes, adjuntos), fuentes propias preparadas dentro del lote y el `batch` con su
 * etiqueta (un commit, un ⌘Z). Extraído de `webRpc.ts` sin cambiar su contrato: mismos textos de error, mismas
 * comprobaciones de cancelación y el mismo resumen (D10: cifras, nunca texto de la página).
 *
 * Diferencias con el código original: antes de `attachments.save` se deduplica por SHA-256 (una imagen repetida
 * se guarda una vez y reutiliza su adjunto), y el tope total cuenta **cada aparición**, como lo cuenta el lote
 * (`resolveAttachmentSources`): antes se contaban adjuntos distintos y una página con imágenes repetidas que
 * pasaba de 12 MB hacía fallar el lote entero; ahora las que no caben quedan como marcadores.
 *
 * Escalado (spec 066 · D7, F3-T6), solo cuando lo pide el llamador del servidor:
 * - `lane`: carril de importación (`BATCH_LANE` en el lote, conversión con `MAX_WEB_CREATED_LANE`). Lo piden la
 *   captura en vivo y «Importar web» de la persona; nunca `importWeb` del MCP. Además necesita el carril encendido
 *   (`IMPORT_LANE_ENABLED`, tras el veredicto de F3-T4): apagado, todo sigue con los topes de siempre.
 * - Página nueva: si el árbol se validó con `WEB_LIMITS_LANE` (`isLaneTree`) y aun así se cortó por nodos
 *   (`webTreeCutByNodes`), el frame va a una página nueva «Captura · {host}» creada en el **mismo** lote (`addPage` +
 *   `insert`, un ⌘Z) con el aviso `page`. Sin corte, a la página fijada.
 * - `componentize`: repeticiones → componente + instancias (`componentizeImport`), con los ids del documento de
 *   destino (`collectIds`) para que los `web-c{n}` no choquen. Lo pide solo la captura en vivo.
 */

type Params = Record<string, unknown>;

/** Topes de imágenes (S7, S9): ≤ 40, ≤ 3 MB cada una, ≤ 12 MB en total (como un lote del canvas). */
export const WEB_IMAGE_LIMITS = { count: WEB_LIMITS.maxImages, each: MAX_CANVAS_IMAGE_BYTES, total: MAX_CANVAS_BATCH_BYTES, svgChars: WEB_LIMITS.maxSvgChars } as const;

export const WEB_ERROR_PREFIX = "No se pudo importar la web: ";
export const WEB_TOO_COMPLEX = "la página es demasiado compleja para importarla";
export const WEB_EMPTY = "la página no tiene nada que importar";
const BATCH_FAILED = "no se pudieron crear las capas en el documento";
const ALIAS = "web";

export const prefixedWebError = (cause: string) => `${WEB_ERROR_PREFIX}${cause}`;

/**
 * Fallo del lote compartido con su motivo, para que la captura lo traduzca a su texto fijo (`convert`/`batch`).
 * `message` es el mismo texto que devolvía `webRpc.ts` antes de la extracción (las pruebas de 025 lo fijan).
 */
export type WebCommitErrorCode = "convert" | "batch";
export class WebCommitError extends Error {
  readonly code: WebCommitErrorCode;
  constructor(code: WebCommitErrorCode, message: string) {
    super(message);
    this.name = "WebCommitError";
    this.code = code;
  }
}

export interface CommitInput {
  /** Árbol ya validado por `parseWebTree` (si no lleva la marca, se revalida aquí). */
  tree: WebTree;
  images: Map<number, CapturedImage>;
  fonts?: CapturedFont[];
  /** Lo construye Jav (D10), nunca la página. */
  name: string;
  fullPage?: boolean;
  label: "Importar web" | "Capturar web";
  /**
   * Dónde cae el frame. `x`/`y` ausentes = los decide el lote (importar con `parentId` y sin coordenadas); `page`
   * fija la página del documento (la captura la fija al empezar; la importación usa la activa).
   */
  placement: { docId?: string; page?: string; parentId: string | null; x?: number; y?: number };
  agent: string;
  /** Subir las fuentes propias de la página (solo cuando importa la persona desde el editor). */
  embedFonts: boolean;
  preserveImageAlt?: boolean;
  /** Origen ya saneado (sin ruta ni query). */
  origin: string;
  blocked: number;
  device: WebDevice;
  /** Avisos fijos del llamador (catálogo cerrado, sin texto de la página); van después de los de la conversión. */
  extraWarnings?: string[];
  /** Avisos de recursos de la captura en vivo que deben conservarse al truncar el resumen. */
  resourceWarnings?: string[];
  /** `true`: la raíz es el elemento de un selector; `false`: página; ausente: lo deduce `webImportOp`. */
  element?: boolean;
  /** Ancho del frame si la conversión no lo diera (el pedido por la persona o el del dispositivo). */
  width?: number;
  /** Carril de importación (F3-T6): solo la captura en vivo y «Importar web» de la persona; nunca el MCP. */
  lane?: boolean;
  /** Agrupar repeticiones en componentes (F3-T6): solo la captura en vivo. Por defecto `false`. */
  componentize?: boolean;
  /** Host saneado para el nombre de la página nueva del carril (nunca texto de la página). Por defecto «web». */
  host?: string;
  /** U10: guardar el recibo acotado en el frame raíz, dentro del mismo lote. Solo «Importar web». */
  receipt?: boolean;
}

/**
 * U10: recibo del frame importado. Los marcadores de recurso ausente reciben ids explícitos (aleatorios, sin texto de la
 * página) para enlazarlos desde el recibo en el mismo lote; los que pasan del tope solo se cuentan.
 */
function attachReceipt(node: NodeInput, input: CommitInput, stats: { nodes: number; texts: number; images: number; svgs: number; placeholders: number }, issues: ImportReceipt["issues"], blocked: number) {
  const origin = receiptOrigin(input.origin);
  if (!origin || node.type !== "frame") return;
  const tag = randomBytes(8).toString("hex");
  const placeholders = missingPlaceholders(node);
  const ids = placeholders.slice(0, MAX_RECEIPT_TARGETS).map((p, i) => (p.id = `imp-${tag}-${i}`));
  const missing = issues.find((i) => i.code === "images")?.count ?? 0;
  const count = (n: number) => (Number.isInteger(n) && n > 0 ? Math.min(n, 10_000_000) : 0);
  node.importReceipt = {
    v: 1,
    kind: "web",
    origin,
    scope: input.element ? "element" : "page",
    device: input.device,
    width: Math.max(1, Math.min(100_000, Math.round(typeof node.width === "number" ? node.width : input.width ?? 1))),
    counts: { nodes: count(stats.nodes), texts: count(stats.texts), images: count(stats.images), svgs: count(stats.svgs), placeholders: count(stats.placeholders), blocked: count(blocked) },
    issues: issues.map((i) => ({ code: i.code, count: count(i.count) })).filter((i) => i.count > 0),
    missing: { ids, total: Math.max(missing, placeholders.length) },
  };
}

export interface CommitHooks {
  signal?: AbortSignal;
  assertCurrent?(): void;
  verifySelection?(): Promise<void>;
  operationId?: string;
  /** Justo antes de copiar las imágenes (paso `images`). */
  onImages?(): void;
  /** Justo antes de convertir e insertar (paso `insert`). */
  onInsert?(): void;
  /**
   * Repeticiones agrupadas como componentes (componentes + instancias; 0 si no hubo), tras confirmar el lote. El resumen
   * (`ImportWebResult`) no cambia: la captura lo añade a su propio resultado (`CAPTURE_RESULT_KEYS`).
   */
  onComponents?(count: number): void;
}

export type WebCommitDeps = Pick<WebRpcDeps, "batch" | "attachments" | "docOf" | "importLane">;
export type WebCommit = (input: CommitInput, hooks: CommitHooks) => Promise<ImportWebResult>;

const isSvgText = (text: string) => {
  const head = text.trimStart().slice(0, 512).toLowerCase();
  return head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"));
};

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Los rásteres de una toma viven solo mientras se prepara su lote. */
function stagedImages() {
  const entries = new Map<string, { bytes: Uint8Array; type: string }>();
  return {
    async info(id: string) {
      const entry = entries.get(id);
      return entry ? { bytes: entry.bytes.byteLength } : null;
    },
    async dataUri(id: string, max: number) {
      const entry = entries.get(id);
      if (!entry || entry.bytes.byteLength > max) throw new CaptureError("convert");
      return `data:image/${entry.type};base64,${Buffer.from(entry.bytes).toString("base64")}`;
    },
    async save(bytes: Uint8Array) {
      const info = sniffImage(bytes);
      if (!info || info.width > MAX_ATTACHMENT_SIDE || info.height > MAX_ATTACHMENT_SIDE) throw new CaptureError("convert");
      const id = sha256(bytes).slice(0, 32);
      entries.set(id, { bytes, type: info.type });
      return { id, width: info.width, height: info.height };
    },
    /** Un mismo recurso puede aparecer varias veces en el árbol. Suprimir solo las colocaciones que no caben. */
    capPlacements(root: NodeInput) {
      let remaining: number = WEB_IMAGE_LIMITS.total;
      let omitted = 0;
      let imagesOmitted = 0;
      const withinBudget = (src: string | undefined) => {
        if (!src?.startsWith(ATTACHMENT_PREFIX)) return true;
        const bytes = entries.get(src.slice(ATTACHMENT_PREFIX.length))?.bytes.byteLength;
        if (bytes !== undefined && bytes <= remaining) {
          remaining -= bytes;
          return true;
        }
        omitted++;
        return false;
      };
      const nodes = [root];
      while (nodes.length) {
        const node = nodes.pop()!;
        if (node.type === "image" && !withinBudget(node.src)) {
          node.type = "rect";
          node.name = "Imagen no disponible";
          node.fill = "#e5e7eb";
          node.stroke = { color: "#9ca3af", width: 1, align: "inside", style: "dashed" };
          delete node.src;
          delete node.fit;
          delete node.imagePosition;
          delete node.crop;
          imagesOmitted++;
        }
        const fills = paintsOf(node.fill);
        const kept = fills.filter((paint) => paint.type !== "image" || withinBudget(paint.src));
        if (kept.length < fills.length) {
          const fill = compactFill(kept);
          if (fill === null) delete node.fill;
          else node.fill = fill as NodeInput["fill"];
        }
        for (const props of Object.values(node.overrides ?? {})) {
          // Un override no puede cambiar el tipo de la capa. Este PNG neutro conserva su caja y se escala como la imagen.
          if (!withinBudget(props.src)) {
            props.src = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGN4+vw1AAVsArjSAflTAAAAAElFTkSuQmCC";
            imagesOmitted++;
          }
        }
        if (node.children) for (let i = node.children.length - 1; i >= 0; i--) nodes.push(node.children[i]!);
      }
      return { omitted, imagesOmitted };
    },
  };
}

/**
 * Imágenes que cargó la página → mapa para la conversión. SVG por contenido (nunca por tipo declarado) → vectores;
 * lo demás solo si `sniffImage` lo reconoce y cabe en los topes; `attachments.save` vuelve a validar. Lo que no
 * entra queda ausente del mapa (rectángulo gris con aviso). Una imagen repetida (mismo SHA-256) reutiliza su
 * adjunto sin volver a guardarse; en el total cuenta cada aparición, igual que en el lote.
 */
async function imagesOf(tree: WebTree, images: Map<number, CapturedImage>, attachments: WebCommitDeps["attachments"]): Promise<Map<number, WebImageRef>> {
  const out = new Map<number, WebImageRef>();
  const seen = new Map<string, WebImageRef | null>();
  let total = 0;
  let used = 0;
  const count = Math.min(tree.images.length, WEB_IMAGE_LIMITS.count);
  for (let i = 0; i < count; i++) {
    const img = images instanceof Map ? images.get(i) : undefined;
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
    const hash = sha256(bytes);
    const known = seen.get(hash);
    if (known !== undefined) {
      // Ya vista: mismo adjunto (o el mismo rechazo) sin tocar el disco; el lote la vuelve a contar en el total.
      if (known && total + bytes.byteLength <= WEB_IMAGE_LIMITS.total) {
        total += bytes.byteLength;
        out.set(i, known);
        used++;
      }
      continue;
    }
    const info = sniffImage(bytes);
    if (!info) {
      seen.set(hash, null);
      continue;
    }
    // Si no cabe en el total, no se guarda: no deja adjuntos huérfanos.
    if (total + bytes.byteLength > WEB_IMAGE_LIMITS.total) continue;
    let saved: { id: string; width: number; height: number };
    try {
      saved = await attachments.save(bytes);
    } catch {
      seen.set(hash, null);
      continue;
    }
    total += bytes.byteLength;
    const ref: WebImageRef = { src: `attachment:${saved.id}`, width: saved.width, height: saved.height };
    seen.set(hash, ref);
    out.set(i, ref);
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
function ownFontsOf(fonts: unknown): { families: Map<string, string>; faces: (Omit<FontInput, "data"> & { bytes: Uint8Array })[]; omitted: number } {
  const families = new Map<string, string>();
  const faces: (Omit<FontInput, "data"> & { bytes: Uint8Array })[] = [];
  const digests = new Set<string>();
  const descriptors = new Set<string>();
  let omitted = 0;
  for (const f of Array.isArray(fonts) ? (fonts as CapturedFont[]).slice(0, FONT_CAPTURE_LIMITS.maxFaces) : []) {
    if (!f || typeof f.family !== "string" || !isSafeFont(f.family) || f.family.startsWith("$") || !(f.bytes instanceof Uint8Array)) continue;
    if (f.bytes.byteLength > FONT_CAPTURE_LIMITS.maxFileBytes) continue;
    if (!Number.isInteger(f.weight) || f.weight < 1 || f.weight > 1000 || (f.style !== "normal" && f.style !== "italic")) continue;
    if (f.weightRange !== undefined && !isFontWeightRange(f.weightRange)) continue;
    const info = sniffFont(f.bytes);
    if (info === "invalid" || info === "collection") continue;
    const key = f.family.toLowerCase();
    const digest = sha256(f.bytes);
    const descriptor = fontFaceKey(f);
    if (descriptors.has(descriptor)) continue;
    if (digests.has(digest)) {
      // El documento asigna un único id por contenido. No se deja que un alias conflictivo invalide las otras caras.
      omitted++;
      continue;
    }
    digests.add(digest);
    descriptors.add(descriptor);
    const family = families.get(key) ?? f.family;
    families.set(key, family);
    const file = `${family}-${f.weight}${f.style === "italic" ? "-italic" : ""}.${FONT_EXT[info.format]}`;
    faces.push({ family, weight: f.weight, ...(f.weightRange ? { weightRange: f.weightRange } : {}), style: f.style,
      file: isSafeFontFile(file) ? file : `fuente.${FONT_EXT[info.format]}`, bytes: f.bytes });
  }
  return { families, faces, omitted };
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Alias de la página nueva del carril dentro del lote. */
const PAGE_ALIAS = "capturePage";

/**
 * Etiqueta de host para la página nueva: el nombre «Captura · {etiqueta}» cabe en los topes de página y no repite uno
 * que ya exista (« 2», « 3»…). `null` si el documento ya no admite páginas o no se pudo leer (sin sus páginas no se
 * puede asegurar un nombre único): entonces no hay página nueva y el frame va a la página fijada.
 */
export function capturePageLabel(doc: Pick<JavDocument, "pages"> | null, host: string): string | null {
  if (!doc || !Array.isArray(doc.pages)) return null;
  const { pages } = doc;
  if (pages.length >= MAX_PAGES) return null;
  const base = typeof host === "string" && host ? host : "web";
  const prefix = capturePageName("x").length - 1;
  const check = { pages } as unknown as JavDocument;
  for (let n = 1; n <= MAX_PAGES + 1; n++) {
    const suffix = n === 1 ? "" : ` ${n}`;
    // El nombre de página admite `PAGE_NAME_MAX` caracteres: el host se recorta para que quepan prefijo y sufijo.
    const room = PAGE_NAME_MAX - prefix - suffix.length;
    const label = `${base.length > room ? base.slice(0, room) : base}${suffix}`;
    if (pageNameError(capturePageName(label), check) === null) return label;
  }
  return null;
}

const convertError = (e: unknown) => new WebCommitError("convert", prefixedWebError(e instanceof WebTreeError && e.code === "empty" ? WEB_EMPTY : WEB_TOO_COMPLEX));

export function createWebCommit(deps: WebCommitDeps): WebCommit {
  const { batch, attachments } = deps;
  /** El carril solo existe si está encendido (veredicto de F3-T4); inyectable en pruebas. */
  const laneOn = deps.importLane ?? IMPORT_LANE_ENABLED;

  return async function commit(input: CommitInput, hooks: CommitHooks = {}): Promise<ImportWebResult> {
    const { name, label, agent, placement, device } = input;
    const { docId, page, parentId: parent, x, y } = placement;
    const at: Params = { ...(docId ? { docId } : {}), ...(page ? { page } : {}) };
    const call = (fn?: () => void) => {
      try {
        fn?.();
      } catch {
        // Un fallo al avisar del progreso no para la importación.
      }
    };

    const lane = laneOn && input.lane === true;
    let tree: WebTree;
    try {
      if (isValidatedWebTree(input.tree)) tree = input.tree;
      else tree = lane ? markLaneTree(parseWebTree(input.tree, { limits: WEB_LIMITS_LANE })) : parseWebTree(input.tree);
    } catch (e) {
      throw convertError(e);
    }
    const componentize = input.componentize === true;
    /** El documento de destino, solo si hace falta (ids para componentizar, nombres para la página nueva). */
    const wantsNewPage = !input.fullPage && lane && isLaneTree(tree) && webTreeCutByNodes(tree);
    let target: JavDocument | null = null;
    if ((componentize || wantsNewPage) && deps.docOf) {
      try {
        target = await deps.docOf(docId);
      } catch {
        target = null; // el lote dirá si el destino existe
      }
    }
    const pageLabel = wantsNewPage ? capturePageLabel(target, typeof input.host === "string" ? input.host : "web") : null;
    const newPage = pageLabel !== null;

    call(hooks.onImages);
    hooks.assertCurrent?.();
    const staged = hooks.assertCurrent ? stagedImages() : null;
    const images = await imagesOf(tree, input.images, staged ?? attachments);
    hooks.signal?.throwIfAborted();

    call(hooks.onInsert);
    const blocked = Number.isInteger(input.blocked) && input.blocked > 0 ? input.blocked : 0;
    const convert = (fonts?: ReadonlyMap<string, string>): ReturnType<typeof webImportOp> => {
      try {
        // En la página nueva, el frame va a su origen (la página está vacía).
        const at = newPage ? { x: 0, y: 0 } : { ...(x !== undefined ? { x } : {}), ...(y !== undefined ? { y } : {}) };
        const options = { name, images, preserveImageAlt: input.preserveImageAlt === true && agent === EDITOR_SIGNATURE, ...(input.element !== undefined ? { element: input.element, useElementAsFrame: input.element } : {}), blocked, ...at, ...(fonts ? { fonts } : {}), ...(lane ? { lane: true } : {}) };
        const scale = componentize ? { componentize: true, ...(target ? { taken: collectIds(target) } : {}) } : {};
        return webImportOp(tree, options, newPage ? null : parent, scale);
      } catch (e) {
        throw convertError(e);
      }
    };
    const own = input.embedFonts === true && agent === EDITOR_SIGNATURE ? ownFontsOf(input.fonts) : null;
    const converted = own && own.faces.length > 0 ? convert(own.families) : convert();
    const used = new Set(converted.fonts.map((f) => f.toLowerCase()));
    const add: FontInput[] = (own?.faces ?? [])
      .filter((f) => used.has(f.family.toLowerCase()))
      .map(({ bytes, ...f }) => ({ ...f, data: encodeBase64(bytes) }));
    async function insert(converted: ReturnType<typeof webImportOp>, fonts: FontInput[]): Promise<ImportWebResult> {
      const { op, stats, components } = converted;
      let warnings = converted.warnings;
      if (op.op !== "insert") throw new WebCommitError("convert", "webImportOp no devolvió un insert");
      const capped = staged?.capPlacements(op.node as NodeInput);
      if (input.receipt === true && !componentize && !staged) attachReceipt(op.node as NodeInput, input, stats, converted.issues, blocked);

      // Solo lo que el lote entiende: firma, documento, página y etiqueta. Nada de la página viaja fuera de `ops`.
      // Con la página nueva, `addPage` + `insert` en esa página, en el mismo lote (un commit, un ⌘Z).
      const ops: Op[] = newPage
        ? [{ op: "addPage", name: capturePageName(pageLabel!), as: PAGE_ALIAS }, { ...op, parent: null, page: `@${PAGE_ALIAS}`, as: ALIAS }]
        : [{ ...op, as: ALIAS }];
      if (newPage) {
        // Primero de los avisos (explica dónde está el resultado), dentro del máximo.
        warnings = [WEB_WARNINGS.page(pageLabel!), ...warnings].slice(0, MAX_WEB_WARNINGS);
      }
      let insertedName = name;
      const params: Params = { ops: staged ? await resolveAttachmentSources(ops, staged) : ops, intent: label, agent, ...at, [BATCH_WEB_IMPORT]: { fonts, signal: hooks.signal, assertCurrent: hooks.assertCurrent, verifySelection: hooks.verifySelection, operationId: hooks.operationId, onRootName: input.fullPage ? (value: string) => { insertedName = value; } : undefined } };
      // El carril va como símbolo (imposible por JSON); `rpc.batch` lo lee y sube el tope de nodos creados.
      if (lane) (params as Record<PropertyKey, unknown>)[BATCH_LANE] = "import";
      let result: { bindings?: Record<string, string> };
      try {
        // Un turno del bucle entre convertir y aplicar el lote (D15 · ≤ 16 ms por tramo): sin él, `webImportOp` y la
        // parte síncrona de `applyOps` corren en el mismo tramo (`tabla?filas=2000`, «Página entera»: 17,6 ms p50).
        // `setTimeout` y no `setImmediate`: desde la fase de E/S, un `setImmediate` vuelve antes de los temporizadores
        // y el bucle no llega a atender a nadie más (WS de los editores, RPC) entre los dos tramos.
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        // El lote vuelve a comprobar la señal antes del commit, tras cualquier espera.
        hooks.signal?.throwIfAborted();
        result = (await batch(params)) as { bindings?: Record<string, string> };
      } catch (e) {
        if (e instanceof CaptureError || e instanceof WebFontConflict || hooks.signal?.aborted) throw e;
        // S10: un error de validación podría citar un valor del nodo (texto de la página): entonces, genérico.
        const message = errorMessage(e);
        const leaks = [...stringsOf(op.node, new Set())].some((s) => message.includes(s));
        throw new WebCommitError("batch", prefixedWebError(leaks ? BATCH_FAILED : message));
      }
      const id = result?.bindings?.[ALIAS];
      if (typeof id !== "string") throw new WebCommitError("batch", "el lote no devolvió el id del frame importado");
      call(() => hooks.onComponents?.(components.components + components.instances));

      const node = op.node as { width?: unknown; height?: unknown };
      const extra = (input.extraWarnings ?? []).filter((w) => typeof w === "string");
      return {
        id,
        name: insertedName,
        origin: input.origin,
        device,
        width: typeof node.width === "number" ? node.width : input.width ?? tree.viewport.w,
        height: typeof node.height === "number" ? node.height : 0,
        nodes: stats.nodes,
        texts: stats.texts,
        images: Math.max(0, stats.images - (capped?.imagesOmitted ?? 0)),
        svgs: stats.svgs,
        placeholders: stats.placeholders,
        blocked,
        warnings: [
          ...(input.resourceWarnings ?? []),
          ...(own?.omitted ? ["Un archivo de fuente se anunció con varias caras. Se conservó la primera cara compatible."] : []),
          ...(capped?.omitted ? [`El límite del lote dejó ${capped.omitted} colocaciones de imagen sin su recurso.`] : []),
          ...warnings.filter((w) => typeof w === "string"),
          ...extra,
        ].slice(0, MAX_WEB_WARNINGS),
      };
    }

    try {
      return await insert(converted, add);
    } catch (err) {
      if (!(err instanceof WebFontConflict) || !add.length) throw err;
      hooks.signal?.throwIfAborted();
      return insert(convert(), []);
    }
  };
}

const WEB_FRAME_GONE = "el frame web ya no está en la página o cambió su dirección";
const rootOf = (doc: Pick<JavDocument, "pages"> | null | undefined, page: string, id: string) =>
  doc?.pages.find((p) => p.id === page)?.children.find((n) => n.id === id);

/** Entrada de «Como imagen»: franjas ya capturadas (px CSS) y el sitio donde cae la imagen. */
export interface RasterCommitInput {
  tiles: { bytes: Uint8Array; y: number; h: number }[];
  w: number;
  h: number;
  /** Lo construye Jav, nunca la página. */
  name: string;
  label: "Capturar web";
  placement: { docId: string; page: string; x: number; y: number };
  /** Frame web vivo: en vez de insertar, la imagen (una sola franja) pasa a ser el relleno de este frame raíz. */
  fillFrame?: string;
  /** Dirección y dispositivo del frame al admitir la toma (`pinWebFrame`): si cambian después, no se escribe. */
  fillFrameWeb?: WebFrame;
  agent: string;
  origin: string;
  device: WebDevice;
  extraWarnings?: string[];
}

export type RasterCommit = (input: RasterCommitInput, hooks: CommitHooks) => Promise<ImportWebResult>;

/** Lee, antes de sacar los píxeles, el frame web raíz que recibirá la imagen; su dirección queda fijada para el lote. */
export async function pinWebFrame(docOf: WebCommitDeps["docOf"] | undefined, target: { docId: string; pageId: string }, id: string, openedUrl: string | undefined): Promise<WebFrame> {
  const doc = docOf ? await docOf(target.docId).catch(() => null) : null;
  const web = webFrameOf(rootOf(doc, target.pageId, id));
  if (!web || web.url !== openedUrl) throw new WebCommitError("batch", WEB_FRAME_GONE);
  return web;
}

/**
 * «Como imagen»: una imagen (o un frame con franjas apiladas si la región es alta) en un solo lote firmado, con las
 * mismas guardas que las capas (`BATCH_WEB_IMPORT`: señal, vigencia, selección y operación). Cada franja vuelve a
 * pasar por `sniffImage` y los topes del lienzo antes de convertirse en `attachment:`.
 */
export function createRasterCommit(deps: Pick<WebCommitDeps, "batch">): RasterCommit {
  return async function commitRaster(input, hooks) {
    const { name, label, agent, placement, w, h } = input;
    if (!input.tiles.length || !(w > 0) || !(h > 0)) throw new WebCommitError("convert", WEB_EMPTY);
    let frameGuard: ((current: JavDocument) => void) | undefined;
    if (input.fillFrame !== undefined) {
      // Solo el relleno de un frame web raíz de la página fijada, el mismo que se leyó antes de sacar los píxeles.
      const fillFrame = input.fillFrame;
      const expected = input.fillFrameWeb;
      if (!expected) throw new WebCommitError("batch", WEB_FRAME_GONE);
      // `update` localiza el id en cualquier página: entre esta lectura y el candado otro actor puede mover el frame,
      // quitarle `web` o cambiar su dirección. Se vuelve a comprobar con el documento que el lote va a modificar.
      frameGuard = (current) => {
        const now = webFrameOf(rootOf(current, placement.page, fillFrame));
        if (!now || now.url !== expected.url || now.device !== expected.device) throw new WebCommitError("batch", WEB_FRAME_GONE);
      };
    }
    hooks.onImages?.();
    hooks.assertCurrent?.();
    const staged = stagedImages();
    let total = 0;
    const children: NodeInput[] = [];
    for (const [i, tile] of input.tiles.entries()) {
      if (!(tile.bytes instanceof Uint8Array) || tile.bytes.byteLength > WEB_IMAGE_LIMITS.each) throw new WebCommitError("convert", WEB_TOO_COMPLEX);
      total += tile.bytes.byteLength;
      if (total > WEB_IMAGE_LIMITS.total) throw new WebCommitError("convert", WEB_TOO_COMPLEX);
      const saved = await staged.save(tile.bytes);
      children.push({ type: "image", name: input.tiles.length > 1 ? `Franja ${i + 1}` : name, x: 0, y: Math.round(tile.y), width: Math.round(w), height: Math.round(tile.h), src: `${ATTACHMENT_PREFIX}${saved.id}`, fit: "stretch" } as unknown as NodeInput);
    }
    hooks.signal?.throwIfAborted();
    hooks.onInsert?.();
    const node: NodeInput = children.length === 1
      ? ({ ...(children[0] as object), name, x: placement.x, y: placement.y } as NodeInput)
      : ({ type: "frame", name, x: placement.x, y: placement.y, width: Math.round(w), height: Math.round(h), clip: true, children } as unknown as NodeInput);
    // Frame web: una franja (lo visible cabe siempre en una) como relleno de imagen del frame; un lote, un ⌘Z.
    if (input.fillFrame !== undefined && children.length !== 1) throw new WebCommitError("convert", WEB_TOO_COMPLEX);
    const src = (children[0] as { src?: string } | undefined)?.src;
    const ops: Op[] = input.fillFrame !== undefined
      ? [{ op: "update", id: input.fillFrame, props: { fill: { type: "image", src, fit: "cover", position: [0.5, 0] } } } as Op]
      : [{ op: "insert", parent: null, node, as: ALIAS } as Op];
    const params: Params = {
      ops: await resolveAttachmentSources(ops, staged),
      intent: label,
      agent,
      docId: placement.docId,
      page: placement.page,
      [BATCH_WEB_IMPORT]: { fonts: [], signal: hooks.signal, assertCurrent: hooks.assertCurrent, verifySelection: hooks.verifySelection, operationId: hooks.operationId },
      ...(frameGuard ? { [BATCH_GUARD]: frameGuard } : {}),
    };
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    hooks.signal?.throwIfAborted();
    let result: { bindings?: Record<string, string> };
    try {
      result = (await deps.batch(params)) as { bindings?: Record<string, string> };
    } catch (e) {
      if (e instanceof CaptureError || e instanceof WebCommitError || hooks.signal?.aborted) throw e;
      throw new WebCommitError("batch", prefixedWebError(BATCH_FAILED));
    }
    const id = input.fillFrame ?? result?.bindings?.[ALIAS];
    if (typeof id !== "string") throw new WebCommitError("batch", "el lote no devolvió el id de la imagen capturada");
    return {
      id,
      name,
      origin: input.origin,
      device: input.device,
      width: Math.round(w),
      height: Math.round(h),
      nodes: children.length + (children.length > 1 ? 1 : 0),
      texts: 0,
      images: children.length,
      svgs: 0,
      placeholders: 0,
      blocked: 0,
      warnings: (input.extraWarnings ?? []).filter((x) => typeof x === "string").slice(0, MAX_WEB_WARNINGS),
    };
  };
}
