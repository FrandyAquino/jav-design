import { imagesToPdf } from "../../core/export/pdf.ts";
import { activePage } from "../lib/doc.ts";
import { pageOf } from "../../core/model/pages.ts";
import { EXPORT_MIME } from "../../core/model/types.ts";
import { showError } from "../services/net.ts";
import type { screenshot } from "../services/screenshot.ts";
import { slidesOf } from "../lib/slides.ts";
import {
  captureFormat,
  exportPlan,
  pdfPageSize,
  presentationFileName,
  presentationProgress,
  reducedMessage,
  scaleReduced,
  SLIDE_SCALE,
  slideLimitError,
} from "./exportImageModel.ts";
import { useEditor } from "./store.ts";
import { dismissToast, pushToast, toastInGroup } from "./toasts.ts";

/**
 * Descargas de imagen (spec 027 · D3/D5): captura en el editor con el ajuste guardado de cada capa y la descarga
 * con `Blob` + `<a download>`. PDF = JPEG de la captura envuelto con `imagesToPdf` (raster, no vectorial).
 */

function base64Bytes(data: string): Uint8Array<ArrayBuffer> {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function save(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // El navegador lee la URL después del clic: se revoca más tarde, no en el acto.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Captura y descarga una capa; lanza con el motivo si no se pudo. Devuelve el aviso si se redujo la escala. */
async function exportOne(id: string): Promise<string | null> {
  const { doc, docId } = useEditor.getState();
  const { setting, fileName } = exportPlan(doc, id);
  const page = doc ? pageOf(doc, id.split("/")[0]!)?.id : undefined;
  const shot = await capture({ id, page, scale: setting.scale, format: captureFormat(setting.format) });
  // Si se cambió de documento durante la captura, la capa ya no es la que se pidió.
  if (useEditor.getState().docId !== docId) throw new Error("se cambió de documento durante la exportación");
  const bytes = base64Bytes(shot.data);
  const blob =
    setting.format === "pdf"
      ? new Blob([imagesToPdf([{ jpeg: bytes, ...pdfPageSize(shot) }])], { type: EXPORT_MIME.pdf })
      : new Blob([bytes], { type: shot.mimeType || EXPORT_MIME[setting.format] });
  save(blob, fileName);
  return scaleReduced(setting.scale, shot.scale) ? reducedMessage(fileName, shot.scale) : null;
}

const reason = (err: unknown) => (err instanceof Error ? err.message : String(err));

function warn(messages: string[]) {
  if (!messages.length) return;
  pushToast({ message: messages.length === 1 ? messages[0]! : `${messages.length} imágenes salieron a menos escala: ninguna pasa de 4000 px por lado`, tone: "info", actions: [], duration: 6000, group: "export-image" });
}

/** Tope por captura: una que no termina (imagen que no carga, pestaña congelada) no puede dejar `running` puesto para siempre. */
const CAPTURE_TIMEOUT_MS = 60_000;

function capture(req: Parameters<typeof screenshot>[0]): ReturnType<typeof screenshot> {
  const docId = useEditor.getState().docId;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("la captura tardó más de 60 s; prueba con menos escala o una capa más pequeña")), CAPTURE_TIMEOUT_MS);
  });
  const rendering = import("../services/screenshot.ts").then(({ screenshot }) => {
    if (useEditor.getState().docId !== docId) throw new Error("El documento cambió antes de la captura.");
    return screenshot(req);
  });
  return Promise.race([rendering, timeout]).finally(() => clearTimeout(timer));
}

/** Una exportación a la vez (las capturas grandes no van en paralelo), para el Inspector y para el menú. */
let running = false;

function busy(): false {
  pushToast({ message: "Ya hay una exportación en curso; espera a que termine", tone: "info", actions: [], duration: 4000, group: "export-image" });
  return false;
}

/** Descarga la imagen de una capa con su ajuste guardado (o PNG 1×). `false` si falló (ya se avisó). */
export async function downloadLayerImage(id: string): Promise<boolean> {
  if (running) return busy();
  running = true;
  try {
    const reduced = await exportOne(id);
    warn(reduced ? [reduced] : []);
    return true;
  } catch (err) {
    showError(`No se pudo exportar la imagen: ${reason(err)}`);
    return false;
  } finally {
    running = false;
  }
}

/** Una descarga por capa seleccionada, en serie (las capturas grandes no van en paralelo). */
export async function downloadSelectionImages(): Promise<void> {
  const { selection, docId: batchDocId } = useEditor.getState();
  const ids = [...selection];
  if (!ids.length) return;
  if (running) return void busy();
  running = true;
  const reduced: string[] = [];
  const failed: string[] = [];
  try {
    for (const [i, id] of ids.entries()) {
      // Los ids son de la selección del documento de partida: tras cambiar de documento, un id repetido sería otra capa.
      if (useEditor.getState().docId !== batchDocId) {
        failed.push(`${ids.length - i} capas: se cambió de documento durante la exportación`);
        break;
      }
      try {
        const r = await exportOne(id);
        if (r) reduced.push(r);
      } catch (err) {
        failed.push(`${exportPlan(useEditor.getState().doc, id).fileName}: ${reason(err)}`);
      }
    }
  } finally {
    running = false;
  }
  warn(reduced);
  if (failed.length) showError(failed.length === 1 ? `No se pudo exportar ${failed[0]}` : `No se pudieron exportar ${failed.length} imágenes. ${failed[0]}`);
}

/* ── Presentación en PDF (spec 029 · D4) ── */

const PROGRESS_GROUP = "export-presentation";

/** Exportación de presentación en curso (para cancelarla); `null` si no hay ninguna. */
let presentation: { cancelled: boolean } | null = null;

/** Pide parar la exportación de la presentación en curso (se detiene antes de la siguiente captura). */
export function cancelPresentationPdf(): void {
  if (presentation) presentation.cancelled = true;
}

function closeProgress() {
  const open = toastInGroup(PROGRESS_GROUP);
  if (open) dismissToast(open.id);
}

function progress(current: number, total: number) {
  pushToast({
    message: presentationProgress(current, total),
    tone: "info",
    actions: [{ label: "Cancelar", run: cancelPresentationPdf }],
    duration: 0,
    group: PROGRESS_GROUP,
  });
}

/**
 * PDF con una página por diapositiva (frame raíz visible) de la página, cada una capturada en JPEG a 2×, en serie
 * y cancelable. `false` si no se descargó (ya se avisó del motivo).
 */
export async function downloadPresentationPdf(pageId?: string): Promise<boolean> {
  if (running) return busy();
  const state = useEditor.getState();
  const { doc, docId } = state;
  const pid = pageId ?? activePage(state)?.id ?? "";
  const page = doc?.pages.find((p) => p.id === pid);
  if (!doc || !page) {
    showError("No se pudo exportar la presentación: no hay página abierta");
    return false;
  }
  const slides = slidesOf(doc, page.id);
  if (!slides.length) {
    pushToast({ message: "La página no tiene diapositivas: cada frame de primer nivel es una diapositiva", tone: "info", actions: [], duration: 5000, group: "export-image" });
    return false;
  }
  const limit = slideLimitError(slides.length);
  if (limit) {
    showError(limit);
    return false;
  }
  const fileName = presentationFileName(doc.name, page.name);
  const run = { cancelled: false };
  running = true;
  presentation = run;
  let minScale = SLIDE_SCALE;
  try {
    const pages: { jpeg: Uint8Array; width: number; height: number }[] = [];
    for (const [i, slide] of slides.entries()) {
      if (run.cancelled) break;
      progress(i + 1, slides.length);
      const shot = await capture({ id: slide.id, page: page.id, scale: SLIDE_SCALE, format: "jpeg" });
      // Cambiar de documento a mitad deja diapositivas de dos documentos: se aborta.
      if (useEditor.getState().docId !== docId) throw new Error("se cambió de documento durante la exportación");
      pages.push({ jpeg: base64Bytes(shot.data), ...pdfPageSize(shot) });
      if (scaleReduced(SLIDE_SCALE, shot.scale)) minScale = Math.min(minScale, shot.scale);
    }
    if (run.cancelled) {
      pushToast({ message: "Exportación de la presentación cancelada", tone: "info", actions: [], duration: 3000, group: PROGRESS_GROUP });
      return false;
    }
    save(new Blob([imagesToPdf(pages)], { type: EXPORT_MIME.pdf }), fileName);
    closeProgress();
    if (minScale < SLIDE_SCALE) warn([reducedMessage(fileName, minScale)]);
    return true;
  } catch (err) {
    closeProgress();
    showError(`No se pudo exportar la presentación: ${reason(err)}`);
    return false;
  } finally {
    running = false;
    presentation = null;
  }
}
