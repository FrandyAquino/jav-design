import type { FileTarget } from "../../core/export/batch.ts";
import { findResolvedInEditor, locateInEditor } from "../lib/documentLookup.ts";
import { useEditor } from "../state/store.ts";

/** Una salida iniciada en un documento se invalida incluso si se vuelve a abrir enseguida. */
export function watchExportDocument(docId: string) {
  const controller = new AbortController();
  const check = (state: { docId: string }) => {
    if (state.docId !== docId) controller.abort(new Error("Se cambió de documento durante la exportación"));
  };
  const stop = useEditor.subscribe(check);
  check(useEditor.getState());
  return { signal: controller.signal, stop };
}

/** Resuelve cada destino sobre la revisión actual. Si la capa se movió, sigue su nueva página. */
export function liveExportTarget(target: FileTarget, signal: AbortSignal): FileTarget {
  signal.throwIfAborted();
  const { doc } = useEditor.getState();
  if (!doc) throw new Error("El documento ya no está abierto");
  if (target.id) {
    const found = locateInEditor(doc, target.id.split("/")[0]!);
    if (!found || (target.id.includes("/") && !findResolvedInEditor(doc, target.id))) {
      throw new Error("La capa ya no existe en el documento");
    }
    return { ...target, page: found.page.id };
  }
  if (!doc.pages.some(page => page.id === target.page)) throw new Error("La página ya no existe en el documento");
  return target;
}

export async function withExportDeadline<T>(signal: AbortSignal, work: (deadline: AbortSignal) => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(new Error("La exportación del elemento tardó más de 60 s")), 60_000);
  const deadline = AbortSignal.any([signal, timeout.signal]);
  let onAbort: () => void;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(deadline.reason);
    deadline.addEventListener("abort", onAbort, { once: true });
  });
  try {
    const result = await Promise.race([Promise.resolve().then(() => work(deadline)), aborted]);
    deadline.throwIfAborted();
    return result;
  } catch (error) {
    deadline.throwIfAborted();
    throw error;
  } finally {
    clearTimeout(timer);
    deadline.removeEventListener("abort", onAbort!);
  }
}
