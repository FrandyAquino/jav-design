import { exportFileName } from "../../core/model/safe.ts";
import { locate } from "../../core/model/tree.ts";
import { DEFAULT_EXPORT, EXPORT_FORMATS, EXPORT_SCALES, type ExportFormat, type ExportScale, type ExportSetting, type JavDocument, type JavNode } from "../../core/model/types.ts";

/**
 * Modelo puro de las descargas de imagen (spec 027 · D5): ajuste efectivo de una capa, nombre del archivo,
 * formato que se pide a la captura y tamaño de la página PDF. `exportImage.ts` hace el DOM y la red.
 */

/** Formatos que codifica la captura del editor (PDF se captura en JPEG y se envuelve aquí). */
export type CaptureFormat = "png" | "jpeg" | "webp";

export const FORMAT_LABEL: Record<ExportFormat, string> = { png: "PNG", jpeg: "JPEG", webp: "WebP", pdf: "PDF" };

export const EXPORT_MIME: Record<ExportFormat, string> = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp", pdf: "application/pdf" };

const isFormat = (v: unknown): v is ExportFormat => typeof v === "string" && (EXPORT_FORMATS as readonly string[]).includes(v);
const isScale = (v: unknown): v is ExportScale => typeof v === "number" && (EXPORT_SCALES as readonly number[]).includes(v);

/** Ajuste guardado en la capa, o `DEFAULT_EXPORT` (PNG 1×) si no hay o no es válido. */
export function exportSettingOf(node: Pick<JavNode, "export"> | null | undefined): ExportSetting {
  const e = node?.export;
  return e && isFormat(e.format) && isScale(e.scale) ? { format: e.format, scale: e.scale } : { ...DEFAULT_EXPORT };
}

/** Lo que se escribe en `export` al cambiar formato o escala: `null` (borrar) si queda igual que el de por defecto. */
export function exportPatch(current: ExportSetting, change: Partial<ExportSetting>): ExportSetting | null {
  const next: ExportSetting = { ...current, ...change };
  return next.format === DEFAULT_EXPORT.format && next.scale === DEFAULT_EXPORT.scale ? null : next;
}

/** Formato que se pide a la captura: PDF es un JPEG envuelto. */
export const captureFormat = (format: ExportFormat): CaptureFormat => (format === "pdf" ? "jpeg" : format);

/** «PNG 2×». */
export const exportLabel = (s: ExportSetting) => `${FORMAT_LABEL[s.format]} ${s.scale}×`;

/** Tamaño de la página PDF en px CSS a partir de la captura (la imagen va a `scale`× de resolución). */
export function pdfPageSize(shot: { width: number; height: number; scale: number }): { width: number; height: number } {
  const s = shot.scale > 0 ? shot.scale : 1;
  return { width: shot.width / s, height: shot.height / s };
}

/** ¿La captura salió a menos escala que la pedida (tope de 4000 px por lado)? */
export const scaleReduced = (requested: number, actual: number) => actual < requested - 1e-6;

/** Aviso cuando se redujo la escala. */
export function reducedMessage(fileName: string, actual: number): string {
  const s = (Math.round(actual * 100) / 100).toLocaleString("es-ES");
  return `«${fileName}» salió a ${s}×: ninguna imagen pasa de 4000 px por lado`;
}

/** Ajuste y nombre de archivo de una capa (los hijos de instancia no guardan ajuste: van con el de por defecto). */
export function exportPlan(doc: JavDocument | null, id: string): { setting: ExportSetting; fileName: string } {
  const node = doc && !id.includes("/") ? locate(doc, id)?.node : undefined;
  const setting = exportSettingOf(node);
  const name = node?.name || id.slice(id.lastIndexOf("/") + 1) || id;
  return { setting, fileName: exportFileName(name, setting) };
}

/**
 * Detalle del item «Imagen» del menú Exportar: el ajuste guardado de la selección (`null` sin selección).
 * Varias capas con el mismo ajuste lo nombran; con ajustes distintos, «cada una con su formato».
 */
export function selectionExportDetail(doc: JavDocument | null, selection: readonly string[]): string | null {
  if (!selection.length) return null;
  const labels = new Set(selection.map((id) => exportLabel(exportPlan(doc, id).setting)));
  if (selection.length === 1) return `${[...labels][0]} · formato guardado en la capa`;
  if (labels.size === 1) return `${selection.length} capas · ${[...labels][0]} · una descarga por capa`;
  return `${selection.length} capas · cada una con su formato guardado`;
}

/* ── Presentación en PDF (spec 029 · D4) ── */

/** Tope de diapositivas por PDF de presentación. */
export const MAX_SLIDES = 200;

/** Escala de captura de cada diapositiva. */
export const SLIDE_SCALE = 2;

/** Error si hay demasiadas diapositivas para un PDF; `null` si cabe. */
export function slideLimitError(count: number): string | null {
  return count > MAX_SLIDES ? `La página tiene ${count} diapositivas y el PDF admite como mucho ${MAX_SLIDES}; reparte los frames en varias páginas` : null;
}

/** Nombre del PDF: «documento · página» saneado, sin sufijo de escala. */
export const presentationFileName = (docName: string, pageName: string) => exportFileName(`${docName} · ${pageName}`, { format: "pdf", scale: 1 });

/** «Exportando 3/12…» (la diapositiva que se está capturando, 1-based). */
export const presentationProgress = (current: number, total: number) => `Exportando ${current}/${total}…`;

/** Texto de cantidad: «1 diapositiva» / «12 diapositivas». */
const slidesWord = (count: number) => `${count} ${count === 1 ? "diapositiva" : "diapositivas"}`;

/** Detalle del item «Presentación (PDF)»: «12 diapositivas de la página», o `null` si no hay ninguna. */
export const presentationDetail = (count: number): string | null => (count > 0 ? `${slidesWord(count)} de la página` : null);

/** Motivo para deshabilitar el item (`null` si se puede exportar). */
export function presentationBlocked(count: number): string | null {
  if (count <= 0) return "La página no tiene diapositivas: cada frame de primer nivel es una diapositiva";
  return count > MAX_SLIDES ? `Demasiadas diapositivas (${count}); como mucho ${MAX_SLIDES} por PDF` : null;
}
