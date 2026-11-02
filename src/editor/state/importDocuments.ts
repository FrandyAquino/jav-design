import { importDocumentText, showError } from "../services/net.ts";
import {
  convertingMessage, documentsSummary, importFigFile, isFigFile, isImportingFig, onImportingFig, setImportingFig,
  type DocumentDone, type FigConverter,
} from "./importFig.ts";
import {
  IMPORT_BUSY, IMPORT_TOAST_GROUP, MAX_JAV_FILES, TOO_MANY_JAV, failureSummary, isImportingJav, javName, onImportingJav,
  progressMessage, readJavFile, type JavFailure,
} from "./importJav.ts";
import { dismissToast, pushToast } from "./toasts.ts";

/**
 * Abrir documentos (spec 026 · D11): «Importar…» y soltar con algún `.fig`. Cada archivo va, por su
 * contenido, a `importFigFile` o al flujo de `.jav` de la 024 (`readJavFile` + `importDocumentText`), **de uno
 * en uno**, con un aviso de progreso a los 300 ms, un solo resumen de éxito y un solo aviso rojo con los fallos.
 * Una importación a la vez en todo el editor (`.fig` o `.jav`).
 */

export const MAX_DOCUMENT_FILES = MAX_JAV_FILES;
const PROGRESS_DELAY_MS = 300;

/** Un archivo que puede ser `.fig` o `.jav` (un `File` lo cumple; así se prueba sin `File`). */
export interface DocumentFileLike {
  name: string;
  size: number;
  slice(start?: number, end?: number): { arrayBuffer(): Promise<ArrayBuffer>; text(): Promise<string> };
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export function isImportingDocuments(): boolean {
  return isImportingJav() || isImportingFig();
}

export function onImportingDocuments(fn: () => void): () => void {
  const offJav = onImportingJav(fn);
  const offFig = onImportingFig(fn);
  return () => {
    offJav();
    offFig();
  };
}

/**
 * `source`: de dónde viene el gesto (`"drop"` recibe ya separados los `.fig` y `.jav`, en su orden). En los
 * dos, lo que no es `.fig` ni `.jav` falla con «no es un documento .jav». `convert` solo para pruebas.
 */
export async function importDocumentFiles(
  files: readonly DocumentFileLike[],
  source: "menu" | "drop",
  convert?: FigConverter,
): Promise<void> {
  if (files.length === 0) return;
  if (isImportingDocuments()) {
    showError(IMPORT_BUSY);
    return;
  }
  if (files.length > MAX_DOCUMENT_FILES) {
    showError(TOO_MANY_JAV);
    return;
  }
  setImportingFig(true);
  const done: DocumentDone[] = [];
  const failures: JavFailure[] = [];
  const total = files.length;
  let current = progressMessage(0, total, files[0]!.name);
  const progress: { id: string | null } = { id: null };
  const showProgress = () => {
    progress.id = pushToast({ message: current, tone: "info", actions: [], duration: 0, group: IMPORT_TOAST_GROUP });
  };
  const setProgress = (message: string) => {
    current = message;
    if (progress.id) showProgress();
  };
  const timer = setTimeout(showProgress, PROGRESS_DELAY_MS);
  try {
    for (const [i, file] of files.entries()) {
      if (await isFigFile(file)) {
        setProgress(convertingMessage(i, total, file.name));
        const res = await importFigFile(file, () => setProgress(progressMessage(i, total, file.name)), convert);
        if ("reason" in res) failures.push({ file: file.name, reason: res.reason });
        else done.push(res);
        continue;
      }
      setProgress(progressMessage(i, total, file.name));
      // Al soltar ya vienen separados por cabecera; volver a mirarla cuesta 4 KB y protege igual a los dos.
      const read = await readJavFile(file, true);
      if ("reason" in read) {
        failures.push({ file: file.name, reason: read.reason });
        continue;
      }
      try {
        done.push({ kind: "jav", doc: await importDocumentText(read.text, javName(file.name)), warnings: [] });
      } catch (err) {
        failures.push({ file: file.name, reason: err instanceof Error && err.message ? err.message : String(err) });
      }
    }
  } finally {
    clearTimeout(timer);
    setImportingFig(false);
  }
  const summary = documentsSummary(done);
  if (summary) pushToast({ ...summary, tone: "info", actions: [], group: IMPORT_TOAST_GROUP });
  else if (progress.id) dismissToast(progress.id);
  const failed = failureSummary(failures);
  if (failed) showError(failed);
}
