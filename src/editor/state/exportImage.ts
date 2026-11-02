import { imagesToPdf } from "../../core/export/pdf.ts";
import { pageOf } from "../../core/model/pages.ts";
import { showError } from "../services/net.ts";
import { screenshot } from "../services/screenshot.ts";
import { captureFormat, EXPORT_MIME, exportPlan, pdfPageSize, reducedMessage, scaleReduced } from "./exportImageModel.ts";
import { useEditor } from "./store.ts";
import { pushToast } from "./toasts.ts";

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
  const shot = await screenshot({ id, page, scale: setting.scale, format: captureFormat(setting.format) });
  // Si se cambió de documento durante la captura, la capa ya no es la que se pidió.
  if (useEditor.getState().docId !== docId) throw new Error("se cambió de documento durante la exportación");
  const bytes = base64Bytes(shot.data);
  const blob =
    setting.format === "pdf"
      ? new Blob([imagesToPdf([{ jpeg: bytes, ...pdfPageSize(shot) }]) as Uint8Array<ArrayBuffer>], { type: EXPORT_MIME.pdf })
      : new Blob([bytes], { type: shot.mimeType || EXPORT_MIME[setting.format] });
  save(blob, fileName);
  return scaleReduced(setting.scale, shot.scale) ? reducedMessage(fileName, shot.scale) : null;
}

const reason = (err: unknown) => (err instanceof Error ? err.message : String(err));

function warn(messages: string[]) {
  if (!messages.length) return;
  pushToast({ message: messages.length === 1 ? messages[0]! : `${messages.length} imágenes salieron a menos escala: ninguna pasa de 4000 px por lado`, tone: "info", actions: [], duration: 6000, group: "export-image" });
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
  const ids = [...useEditor.getState().selection];
  if (!ids.length) return;
  if (running) return void busy();
  running = true;
  const reduced: string[] = [];
  const failed: string[] = [];
  try {
    for (const id of ids) {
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
