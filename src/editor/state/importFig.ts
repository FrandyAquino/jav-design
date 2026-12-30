import { FIG_ERRORS, FIG_LIMITS, sniffFig } from "../../core/figma/figArchive.ts";
import { isFigmaClipboardHtml } from "../../core/figma/figClipboard.ts";
import { FIG_CONVERT_ERRORS, FIG_CONVERT_LIMITS } from "../../core/figma/figConvertLimits.ts";
import { newId } from "../../core/model/id.ts";
import type { NodeInput } from "../../core/model/schema.ts";
import { collectIds } from "../../core/model/tree.ts";
import type { Op } from "../../core/operations/ops.ts";
import { convertFigFile, convertFigPaste, type ConvertedFigFile, type ConvertedFigPaste } from "../services/figClient.ts";
import { importDocumentText, sendOps, showError, type ImportedDocument } from "../services/net.ts";
import { REASON_OFFLINE, REASON_UNREADABLE, importSummary } from "./importJav.ts";
import { useEditor } from "./store.ts";
import { dismissToast, pushToast } from "./toasts.ts";

/**
 * Importar Figma en el editor (spec 026 · D1, D10, D11): abrir un `.fig` como documento nuevo y pegar capas
 * copiadas en Figma. La conversión va en un worker (`services/figClient.ts`); aquí quedan los topes antes de
 * leer, el envío por el camino de la 024 (`importDocumentText`), el pegado como **un** `insert` y el copy.
 * Un archivo es de Figma por sus 8 primeros bytes (`sniffFig`), nunca por la extensión ni el MIME.
 */

export const MAX_FIG_FILE_BYTES = FIG_LIMITS.maxFileBytes;
export const FIG_HEAD_BYTES = 8;
export const PASTE_INTENT = "Pegar de Figma";
export const PASTE_TOAST_GROUP = "figma-paste";
export const PASTE_PROGRESS = "Pegando desde Figma…";
export const PASTE_ANNOUNCE = "Pegado desde Figma";
const PROGRESS_DELAY_MS = 300;
const NAME_MAX = 120;
const REASON_MAX = 300;
/** Avisos que caben en el `tip`, en total. */
const TIP_WARNINGS = 20;

const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;
function oneLine(text: string, max = NAME_MAX): string {
  const line = text.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
const shownFile = (fileName: string): string => oneLine(fileName) || "sin nombre";

/** Lo mínimo que se usa de un archivo para decidir si es de Figma (8 bytes). */
export interface FigHeadLike {
  slice(start?: number, end?: number): { arrayBuffer(): Promise<ArrayBuffer> };
}
export interface FigFileLike extends FigHeadLike {
  name: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** ¿Es de Figma (o un ZIP, que solo acepta este camino)? Lee 8 bytes; si no se pueden leer, no. */
export async function isFigFile(file: FigHeadLike): Promise<boolean> {
  try {
    return sniffFig(new Uint8Array(await file.slice(0, FIG_HEAD_BYTES).arrayBuffer())) !== null;
  } catch {
    return false;
  }
}

/** Separa por contenido (como `splitJavFiles`/`splitSvgFiles`): todo ZIP y todo prelude de Figma van a `figs`. */
export async function splitFigFiles<F extends FigHeadLike>(files: readonly F[]): Promise<{ figs: F[]; others: F[] }> {
  const out: { figs: F[]; others: F[] } = { figs: [], others: [] };
  for (const file of files) (await isFigFile(file) ? out.figs : out.others).push(file);
  return out;
}

let importing = false;
const importingListeners = new Set<() => void>();

/** Lo marca `importDocumentFiles` durante todo el gesto (sin tocar store.ts). */
export function setImportingFig(value: boolean): void {
  if (importing === value) return;
  importing = value;
  importingListeners.forEach((fn) => fn());
}

export function isImportingFig(): boolean {
  return importing;
}

export function onImportingFig(fn: () => void): () => void {
  importingListeners.add(fn);
  return () => void importingListeners.delete(fn);
}

/** «Convirtiendo «diseño.fig»…» / «Convirtiendo 2 de 3: «diseño.fig»…». */
export function convertingMessage(index: number, total: number, fileName: string): string {
  const name = `«${shownFile(fileName)}»`;
  return total > 1 ? `Convirtiendo ${index + 1} de ${total}: ${name}…` : `Convirtiendo ${name}…`;
}

/** Un documento que entró, `.fig` o `.jav`, con lo que hace falta para el resumen. */
export interface DocumentDone {
  kind: "fig" | "jav";
  doc: ImportedDocument;
  /** Solo `.fig`. */
  pages?: number;
  /** Solo `.fig`: avisos de la conversión. */
  warnings: string[];
}

export type FigConverter = (bytes: ArrayBuffer, fileName: string) => Promise<ConvertedFigFile>;

/**
 * Un `.fig`: tamaño y conexión antes de leer, `arrayBuffer()`, conversión en el worker e `importDocumentText`.
 * `onSend` avisa al pasar de convertir a enviar (para el progreso). Devuelve el documento o el motivo.
 */
export async function importFigFile(
  file: FigFileLike,
  onSend: () => void = () => {},
  convert: FigConverter = convertFigFile,
): Promise<DocumentDone | { reason: string }> {
  if (file.size > MAX_FIG_FILE_BYTES) return { reason: FIG_ERRORS.tooBig };
  // Sin conexión no tiene sentido leer ni convertir 256 MB que no se van a poder enviar.
  if (!useEditor.getState().connected) return { reason: REASON_OFFLINE };
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    return { reason: REASON_UNREADABLE };
  }
  let converted: ConvertedFigFile;
  try {
    converted = await convert(bytes, file.name);
  } catch (err) {
    return { reason: reasonOf(err) };
  }
  onSend();
  try {
    const doc = await importDocumentText(converted.json, converted.name);
    return { kind: "fig", doc, pages: converted.stats.pages, warnings: converted.warnings };
  } catch (err) {
    return { reason: reasonOf(err) };
  }
}

const reasonOf = (err: unknown): string => (err instanceof Error && err.message ? err.message : String(err));

const pagesWord = (n: number) => (n === 1 ? "1 página" : `${n} páginas`);
const warningsWord = (n: number) => (n === 1 ? "1 aviso" : `${n} avisos`);
const valuesWord = (n: number) => (n === 1 ? "1 valor no válido descartado" : `${n} valores no válidos descartados`);

/** «Avisos:» y una línea por aviso (máx. 20 en total, «y N más»); con varios documentos, «Nombre:» por documento. */
export function warningsTip(done: readonly DocumentDone[]): string | undefined {
  const withWarnings = done.filter((d) => d.warnings.length > 0);
  if (withWarnings.length === 0) return undefined;
  const lines = ["Avisos:"];
  let budget = TIP_WARNINGS;
  for (const d of withWarnings) {
    if (done.length > 1) lines.push(`${oneLine(d.doc.name)}:`);
    const shown = d.warnings.slice(0, budget);
    budget -= shown.length;
    lines.push(...shown.map((w) => oneLine(w, REASON_MAX)));
    const rest = d.warnings.length - shown.length;
    if (rest > 0) lines.push(`y ${rest} más`);
  }
  return lines.join("\n");
}

/**
 * Aviso de éxito de un gesto (o null si no entró ninguno). Un solo `.jav` → el de la 024 tal cual; un `.fig`
 * → «Figma importado: «Nombre» · N páginas · N avisos · N valores no válidos descartados»; varios →
 * «N documentos importados · abierto «Nombre»» con avisos y descartes sumados. 4 s, u 8 s con `tip`.
 */
export function documentsSummary(done: readonly DocumentDone[]): { message: string; tip?: string; duration: number } | null {
  const last = done[done.length - 1];
  if (!last) return null;
  if (done.length === 1 && last.kind === "jav") return importSummary([last.doc]);
  const warnings = done.reduce((n, d) => n + d.warnings.length, 0);
  const dropped = done.reduce((n, d) => n + d.doc.droppedCount, 0);
  const parts = [
    done.length === 1
      ? `Figma importado: «${oneLine(last.doc.name)}» · ${pagesWord(last.pages ?? 1)}`
      : `${done.length} documentos importados · abierto «${oneLine(last.doc.name)}»`,
  ];
  if (warnings > 0) parts.push(warningsWord(warnings));
  if (dropped > 0) parts.push(valuesWord(dropped));
  // La lista de descartados sale igual que en la 024 (su `tip`), debajo de los avisos.
  const tips = [warningsTip(done), importSummary(done.map((d) => d.doc))?.tip].filter((t): t is string => !!t);
  const message = parts.join(" · ");
  return tips.length > 0 ? { message, tip: tips.join("\n\n"), duration: 8000 } : { message, duration: 4000 };
}

/** «Se ignoró 1 archivo que no es un documento (.fig o .jav)…» al soltar `.fig` junto con otros archivos. */
export function ignoredDocumentsMessage(count: number): string {
  return count === 1
    ? "Se ignoró 1 archivo que no es un documento (.fig o .jav). Suéltalo por separado."
    : `Se ignoraron ${count} archivos que no son documentos (.fig o .jav). Suéltalos por separado.`;
}

/** Mismo grupo que el de la 024 («jav-import-ignored»): aparte del de progreso/resultado. */
export function showIgnoredDocuments(count: number): void {
  if (count > 0) pushToast({ message: ignoredDocumentsMessage(count), tone: "info", actions: [], duration: 6000, group: "jav-import-ignored" });
}

/** `text/html` del portapapeles si trae los marcadores de Figma (no decodifica nada), o null. */
export function pastedFigmaHtml(data: { getData(type: string): string }): string | null {
  const html = data.getData("text/html");
  return html && isFigmaClipboardHtml(html) ? html : null;
}

/** Nodos del subárbol (raíz incluida). */
export function countInputNodes(node: NodeInput): number {
  let n = 0;
  const stack: NodeInput[] = [node];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    n++;
    if (cur.children) stack.push(...cur.children);
  }
  return n;
}

/**
 * Ids nuevos en todo el subárbol (sin repetir con `taken`, que se amplía) y la op `insert` en la raíz de la
 * página activa. Lo que traiga el nodo como `id` se sustituye. Más de 2000 nodos → error (no se corta).
 */
export function planFigPaste(node: NodeInput, taken: Set<string>): { op: Op; id: string } {
  if (countInputNodes(node) > FIG_CONVERT_LIMITS.maxPasteNodes) throw new Error(FIG_CONVERT_ERRORS.tooManyPasteLayers);
  const id = assignPasteIds(node, taken);
  return { op: { op: "insert", parent: null, node }, id };
}

export function assignPasteIds(node: NodeInput, taken: Set<string>): string {
  const stack: NodeInput[] = [node];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    cur.id = newId(taken);
    if (cur.children) stack.push(...cur.children);
  }
  return node.id!;
}

/** «Pegado desde Figma · N avisos» con la lista en el `tip`, o null sin avisos (la selección ya lo dice). */
export function pasteToast(warnings: readonly string[], announce = PASTE_ANNOUNCE): { message: string; tip: string } | null {
  if (warnings.length === 0) return null;
  return { message: `${announce} · ${warningsWord(warnings.length)}`, tip: warnings.map((w) => oneLine(w, REASON_MAX)).join("\n") };
}

/** Motivo cuando el documento o la página activa cambian durante la conversión. */
export const REASON_PASTE_MOVED = "cambiaste de documento o de página mientras se convertía; vuelve a pegar";

export const pasteErrorMessage = (reason: string, app = "Figma"): string => `No se pudo pegar desde ${app}: ${oneLine(reason, REASON_MAX)}`;

/** Textos del pegado según la app de origen (Figma, Pen): el flujo es el mismo. */
export interface PasteSource {
  app: string; intent: string; group: string; progress: string; announce: string;
  insert?(node: NodeInput, taken: Set<string>, docId: string, pageId: string): Promise<string[]>;
}
export const FIGMA_PASTE: PasteSource = { app: "Figma", intent: PASTE_INTENT, group: PASTE_TOAST_GROUP, progress: PASTE_PROGRESS, announce: PASTE_ANNOUNCE };

type NoticeListener = (message: string) => void;
const noticeListeners = new Set<NoticeListener>();
/** Anuncio «Pegado desde Figma» para la región `status` (sin avisos no hay toast). */
export function onFigmaPasteNotice(fn: NoticeListener): () => void {
  noticeListeners.add(fn);
  return () => void noticeListeners.delete(fn);
}

let pasting = false;

export type FigPasteConverter = (html: string, at: { x: number; y: number }) => Promise<Pick<ConvertedFigPaste, "node" | "warnings">>;

/**
 * Pega el `text/html` de Figma: conversión en el worker, ids nuevos, **un** lote «Pegar de Figma» con una op
 * `insert`, selecciona la capa y vuelve a Seleccionar. Un pegado a la vez (otro ⌘V mientras tanto se ignora).
 */
export async function pasteFigma(html: string, at: { x: number; y: number }, convert: FigPasteConverter = convertFigPaste, source: PasteSource = FIGMA_PASTE) {
  if (!useEditor.getState().doc || pasting) return;
  pasting = true;
  const progress: { id: string | null } = { id: null };
  const timer = setTimeout(() => {
    progress.id = pushToast({ message: source.progress, tone: "info", actions: [], duration: 0, group: source.group });
  }, PROGRESS_DELAY_MS);
  // Documento y página de entrada: si cambian mientras se convierte, lo pegado no entra en otro sitio.
  const { docId, pageId } = useEditor.getState();
  try {
    // Coordenadas enteras (como el resto del lienzo): sin X 1004.65.
    const res = await convert(html, { x: Math.round(at.x), y: Math.round(at.y) });
    // El documento pudo cambiar durante la conversión: los ids se reservan ahora.
    const now = useEditor.getState();
    const doc = now.doc;
    if (!doc) {
      if (progress.id) dismissToast(progress.id);
      return;
    }
    if (now.docId !== docId || now.pageId !== pageId) {
      if (progress.id) dismissToast(progress.id);
      showError(pasteErrorMessage(REASON_PASTE_MOVED, source.app));
      return;
    }
    const taken = collectIds(doc);
    if (source.insert) {
      res.warnings.push(...await source.insert(res.node, taken, docId, pageId));
    } else {
      const { op } = planFigPaste(res.node, taken);
      sendOps([op], source.intent);
    }
    const s = useEditor.getState();
    const here = s.docId === docId && s.pageId === pageId;
    if (here) {
      s.setSelection([res.node.id!]);
      s.setTool("select");
    }
    const announce = here ? source.announce : `${source.announce} en la página de origen`;
    const toast = pasteToast(res.warnings, announce) ?? (!here ? { message: announce } : null);
    if (toast) pushToast({ ...toast, tone: "info", actions: [], duration: 6000, group: source.group });
    else if (progress.id) dismissToast(progress.id);
    noticeListeners.forEach((fn) => fn(announce));
    return { docId, pageId };
  } catch (err) {
    if (progress.id) dismissToast(progress.id);
    showError(pasteErrorMessage(reasonOf(err), source.app));
  } finally {
    clearTimeout(timer);
    pasting = false;
  }
}
