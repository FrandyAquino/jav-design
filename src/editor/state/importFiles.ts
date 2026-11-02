import { newId } from "../../core/model/id.ts";
import { SVG_LIMITS, SvgImportError, looksLikeSvg } from "../../core/model/svgXml.ts";
import { collectIds } from "../../core/model/tree.ts";
import type { Op } from "../../core/operations/ops.ts";
import { svgImportOp } from "../../core/operations/svgImport.ts";
import { sendOps, showError } from "../services/net.ts";
import { insertImages } from "./actions.ts";
import { IMPORT_BUSY, importJavFiles, isImportingJav, showIgnored, splitJavFiles } from "./importJav.ts";
import { importDocumentFiles, isImportingDocuments } from "./importDocuments.ts";
import { showIgnoredDocuments, splitFigFiles } from "./importFig.ts";
import { pushToast } from "./toasts.ts";
import { useEditor } from "./store.ts";

/**
 * Pegar y soltar SVG (spec 023 · D4). Un archivo es SVG por su contenido (los primeros 4 KB), nunca por la
 * extensión ni por `File.type`; los raster siguen por `insertImages`. Un gesto = un lote «Importar SVG».
 */

export const IMPORT_LABEL = "Importar SVG";
/** SVG por gesto: más es casi seguro un arrastre accidental de una carpeta. */
export const MAX_SVG_FILES = 10;
/** Hueco entre frames colocados en fila (como `insertImages`). */
export const IMPORT_GAP = 24;
export const SVG_HEAD_BYTES = 4096;
export const TOO_MANY_SVG = `Suelta como mucho ${MAX_SVG_FILES} SVG a la vez`;
export const IMPORT_ANNOUNCE = "SVG importado";
const TOAST_GROUP = "svg-import";

/** Un SVG por importar: su texto y, si vino de un archivo, el nombre con extensión. */
export interface SvgItem {
  text: string;
  name?: string;
}

/** Nombre de archivo sin la extensión final («logo.svg» → «logo»). */
export const baseName = (fileName: string): string => fileName.replace(/\.[^./\\]+$/, "");

/** Prefijo de los errores (D4): con nombre ««logo.svg»», pegado sin nombre «el SVG». */
export const errorPrefix = (name?: string): string => `No se pudo importar ${name ? `«${name}»` : "el SVG"}: `;

export interface SvgPlan {
  /** Una op `insert` por SVG convertido, con el id del frame ya puesto. */
  ops: Op[];
  /** Ids de los frames, en el orden de las ops. */
  ids: string[];
  /** Avisos de la conversión, ya concatenados de todos los SVG (máx. 8 por SVG). */
  warnings: string[];
  /** Mensajes de error completos (prefijo incluido), uno por SVG que no se pudo convertir. */
  errors: string[];
  /** Borde derecho (más el hueco) de lo colocado; `at.x` si no hay nada. */
  end: number;
}

/**
 * Convierte los SVG y los coloca en fila desde `at`. Puro salvo por los ids aleatorios. Lo que falla se
 * cuenta en `errors` y el resto sigue: nada del que falló llega a `ops`.
 */
export function planSvgBatch(items: readonly SvgItem[], at: { x: number; y: number }, taken: Set<string>): SvgPlan {
  const plan: SvgPlan = { ops: [], ids: [], warnings: [], errors: [], end: at.x };
  let x = at.x;
  for (const item of items) {
    try {
      const { op, warnings } = svgImportOp(item.text, { name: item.name ? baseName(item.name) : undefined, x: Math.round(x), y: Math.round(at.y) }, null);
      if (op.op !== "insert") continue;
      const id = newId(taken);
      const node = op.node as Record<string, unknown>;
      node.id = id;
      plan.ops.push(op);
      plan.ids.push(id);
      plan.warnings.push(...warnings);
      x += (typeof node.width === "number" ? node.width : 100) + IMPORT_GAP;
      plan.end = x;
    } catch (err) {
      if (!(err instanceof SvgImportError)) throw err;
      plan.errors.push(errorPrefix(item.name) + err.message);
    }
  }
  return plan;
}

/** Aviso de «SVG importado · N elementos no se importaron» o null sin avisos (la selección ya lo dice). */
export function importToast(warnings: readonly string[]): { message: string; tip: string } | null {
  if (warnings.length === 0) return null;
  const n = warnings.length;
  return { message: `${IMPORT_ANNOUNCE} · ${n === 1 ? "1 aviso" : `${n} avisos`}`, tip: warnings.join("\n") };
}

type NoticeListener = (message: string) => void;
const listeners = new Set<NoticeListener>();

/** Anuncios para la región `status` (sin avisos visibles, «SVG importado» solo lo oye el lector de pantalla). */
export function onImportNotice(fn: NoticeListener): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/**
 * Importa SVG ya leídos: un solo lote, selecciona los frames creados y vuelve a Seleccionar. Los errores salen
 * como aviso rojo (uno por SVG); los que sí se convirtieron entran igualmente. Devuelve el borde derecho de
 * lo insertado (o `at.x` si no entró nada), para colocar a continuación otros archivos.
 */
export function importSvgTexts(items: readonly SvgItem[], at: { x: number; y: number }): number {
  const state = useEditor.getState();
  if (!state.doc || items.length === 0) return at.x;
  if (items.length > MAX_SVG_FILES) {
    showError(TOO_MANY_SVG);
    return at.x;
  }
  const plan = planSvgBatch(items, at, collectIds(state.doc));
  for (const message of plan.errors) showError(message);
  if (plan.ops.length === 0) return at.x;
  sendOps(plan.ops, IMPORT_LABEL);
  const s = useEditor.getState();
  s.setSelection(plan.ids);
  s.setTool("select");
  const toast = importToast(plan.warnings);
  // Sin avisos no hay toast: la selección ya lo dice y la región `status` lo anuncia.
  if (toast) pushToast({ message: toast.message, tip: toast.tip, tone: "info", actions: [], duration: 6000, group: TOAST_GROUP });
  listeners.forEach((fn) => fn(IMPORT_ANNOUNCE));
  return plan.end;
}

/** Lo mínimo que usa de un archivo (así se prueba sin `File`). */
export interface FileLike {
  name: string;
  size: number;
  slice(start?: number, end?: number): { text(): Promise<string> };
  text(): Promise<string>;
}

export interface SplitFiles<F> {
  svgs: F[];
  others: F[];
}

/** Separa SVG de lo demás mirando solo la cabecera de cada archivo (nunca extensión ni tipo MIME). */
export async function splitSvgFiles<F extends FileLike>(files: readonly F[]): Promise<SplitFiles<F>> {
  const out: SplitFiles<F> = { svgs: [], others: [] };
  for (const file of files) {
    let head = "";
    try {
      head = await file.slice(0, SVG_HEAD_BYTES).text();
    } catch {
      head = "";
    }
    (looksLikeSvg(head) ? out.svgs : out.others).push(file);
  }
  return out;
}

/** Lee los SVG de archivo; uno que pesa más del tope no se lee entero. Los errores son mensajes completos. */
export async function readSvgFiles<F extends FileLike>(files: readonly F[]): Promise<{ items: SvgItem[]; errors: string[] }> {
  const items: SvgItem[] = [];
  const errors: string[] = [];
  for (const file of files) {
    if (file.size > SVG_LIMITS.maxBytes) {
      errors.push(`${errorPrefix(file.name)}pesa más de 1 MB`);
      continue;
    }
    try {
      items.push({ text: await file.text(), name: file.name });
    } catch {
      errors.push(`${errorPrefix(file.name)}no se pudo leer el archivo`);
    }
  }
  return { items, errors };
}

/**
 * Suelta o pega archivos: los SVG van a un lote «Importar SVG» y los raster a `insertImages` (lote «Imagen»)
 * a continuación, sin pisarse. Más de 10 SVG: aviso y ninguno de ellos entra.
 */
export async function insertDroppedFiles(files: File[], at: { x: number; y: number }): Promise<void> {
  // Spec 026 · D11: los `.fig` (por sus 8 primeros bytes; todo ZIP) van antes que los `.jav` y los SVG. Si hay
  // alguno, el gesto importa los `.fig` y los `.jav` como documentos, en su orden; lo demás se ignora con aviso.
  if (files.length > 0) {
    const { figs, others: notFig } = await splitFigFiles(files);
    if (figs.length > 0) {
      if (isImportingDocuments()) {
        showError(IMPORT_BUSY);
        return;
      }
      const { javs } = await splitJavFiles(notFig);
      const docs = files.filter((f) => figs.includes(f) || javs.includes(f));
      showIgnoredDocuments(files.length - docs.length);
      await importDocumentFiles(docs, "drop");
      return;
    }
  }
  // Spec 024 · D4: los `.jav` (por contenido) se separan antes que los SVG y antes de mirar `doc`; si hay alguno,
  // el gesto solo importa documentos y lo demás se ignora con aviso (cambiar de documento escondería lo insertado).
  if (files.length > 0) {
    const { javs, others: rest } = await splitJavFiles(files);
    if (javs.length > 0) {
      // Spec 026: también mientras se importa un `.fig`.
      if (isImportingJav() || isImportingDocuments()) {
        showError(IMPORT_BUSY);
        return;
      }
      showIgnored(rest.length);
      await importJavFiles(javs, "drop");
      return;
    }
  }
  if (!useEditor.getState().doc || files.length === 0) return;
  const { svgs, others } = await splitSvgFiles(files);
  let x = at.x;
  if (svgs.length > MAX_SVG_FILES) showError(TOO_MANY_SVG);
  else if (svgs.length > 0) {
    const { items, errors } = await readSvgFiles(svgs);
    for (const message of errors) showError(message);
    // Los raster van a la derecha de lo que acaba de entrar.
    x = importSvgTexts(items, at);
  }
  if (others.length > 0) await insertImages(others, { x, y: at.y });
}

/** Texto SVG del portapapeles (`image/svg+xml` o `text/plain` que lo parece), o null. */
export function pastedSvgText(data: { getData(type: string): string }): string | null {
  for (const type of ["image/svg+xml", "text/plain"]) {
    const text = data.getData(type);
    if (text && looksLikeSvg(text.slice(0, SVG_HEAD_BYTES))) return text;
  }
  return null;
}
