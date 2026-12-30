import { fetchDownload } from "../services/fileDownload.ts";
import { MAX_JAV_FILE_BYTES } from "./importJav.ts";
import { pushToast } from "./toasts.ts";

const GROUP = "download-document";
const pending = new Set<string>();

/** `tooLarge`: pasa del tope de Importar archivo .jav; solo se abre copiándolo a la carpeta de documentos. */
export type DownloadResult = { ok: true; name: string; tooLarge: boolean } | { ok: false; error?: string };

const MB = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${Math.ceil(bytes / (1024 * 1024))} MB`);
export const TOO_LARGE_HINT = `Pasa de ${MB(MAX_JAV_FILE_BYTES)}, el tope de Importar archivo .jav: para abrirlo, cópialo en la carpeta de documentos de Jav.`;

/**
 * Descarga el `.jav` de un documento para abrirlo en otro equipo (Inicio › Importar archivo .jav), por `fetch` +
 * `blob:` (`services/fileDownload.ts`), el único camino que deja salir la app de escritorio.
 * `toast: false` en Inicio: allí la capa de avisos queda inerte y el error lo muestra la propia pantalla.
 */
export async function downloadDocument(docId: string, { toast = true }: { toast?: boolean } = {}): Promise<DownloadResult> {
  if (!docId || pending.has(docId)) return { ok: false };
  pending.add(docId);
  try {
    const { name, bytes } = await fetchDownload(`/api/document?docId=${encodeURIComponent(docId)}`, {
      fallbackName: `${docId}.jav`, headers: { "x-jav-client": "editor" }, errorMessage: "No se pudo preparar el archivo .jav.",
    });
    const tooLarge = bytes > MAX_JAV_FILE_BYTES;
    if (toast) {
      pushToast({
        message: `Descarga iniciada: «${name}» · ${MB(bytes)}`,
        hint: tooLarge ? TOO_LARGE_HINT : "Se abre en Jav desde Inicio › Importar archivo .jav",
        tone: "info", actions: [], duration: tooLarge ? 12_000 : 6000, group: GROUP,
      });
    }
    return { ok: true, name, tooLarge };
  } catch (err) {
    const error = err instanceof Error ? err.message : "No se pudo preparar el archivo .jav.";
    if (toast) pushToast({ message: error, tone: "info", actions: [], duration: 6000, group: GROUP });
    return { ok: false, error };
  } finally {
    pending.delete(docId);
  }
}
