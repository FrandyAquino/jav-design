import { copyPageName, MAX_PAGES, nextPageName } from "../../../core/model/pages.ts";
import type { JavPage } from "../../../core/model/types.ts";
import { sendOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { pageMoveIndex, visiblePages } from "../libraries/sharedLibrariesModel.ts";
import { revealPages, usePagesUi, type Anchor } from "./pagesUi.ts";

/** Acciones de página del panel, su menú y la paleta de comandos (los `*FromCommand`). */

export function createPage() {
  const { doc, docId, pageId } = useEditor.getState();
  if (!doc || doc.pages.length >= MAX_PAGES) return;
  const name = nextPageName(doc);
  const at = doc.pages.findIndex((p) => p.id === pageId);
  usePagesUi.setState({ pending: { docId, name, before: new Set(doc.pages.map((p) => p.id)), rename: true, at: Date.now() } });
  sendOps([{ op: "addPage", name, index: at < 0 ? doc.pages.length : at + 1 }], "Nueva página");
}

export function duplicatePage(page: JavPage) {
  const { doc, docId } = useEditor.getState();
  if (!doc || doc.pages.length >= MAX_PAGES) return;
  const name = copyPageName(doc, page.name);
  usePagesUi.setState({ pending: { docId, name, before: new Set(doc.pages.map((p) => p.id)), rename: false, at: Date.now() } });
  sendOps([{ op: "duplicatePage", page: page.id, name }], "Duplicar página");
}

/**
 * Mueve la página a la posición final `index` entre las visibles (0 = la primera); las páginas ocultas de
 * librería (spec 032) no cuentan y el índice real de `movePage` sale de `pageMoveIndex`.
 */
export function movePage(pageId: string, index: number, keepFocus: boolean) {
  const doc = useEditor.getState().doc;
  if (!doc) return;
  const real = pageMoveIndex(doc, pageId, index);
  if (real === null) return;
  if (keepFocus) usePagesUi.setState({ refocus: pageId });
  sendOps([{ op: "movePage", page: pageId, index: real }], "Mover página");
}

/** Borra sin preguntar. Si era la activa, antes activa la siguiente (o la anterior si era la última). */
export function deletePage(pageId: string, keepFocus: boolean) {
  const s = useEditor.getState();
  const doc = s.doc;
  const shown = doc ? visiblePages(doc) : [];
  if (!doc || shown.length <= 1) return;
  const i = shown.findIndex((p) => p.id === pageId);
  if (i < 0) return;
  const neighbor = (shown[i + 1] ?? shown[i - 1])!;
  if (s.pageId === pageId) s.setPage(neighbor.id);
  // El foco pasa a la fila vecina (la que ocupa su sitio), como al borrar una capa.
  if (keepFocus) usePagesUi.setState({ refocus: neighbor.id });
  sendOps([{ op: "deletePage", page: pageId }], "Borrar página");
}

/** Borrar desde el menú o el teclado: vacía, directo; con capas, diálogo de confirmación. */
export function requestDelete(page: JavPage, anchor: Anchor | null, keyboard: boolean) {
  const doc = useEditor.getState().doc;
  if (!doc || visiblePages(doc).length <= 1) return;
  if (page.children.length === 0) {
    usePagesUi.setState({ floating: null });
    deletePage(page.id, keyboard);
  } else {
    usePagesUi.setState({ floating: { kind: "delete", pageId: page.id, anchor, keyboard } });
  }
}

/** Paleta de comandos: nueva página (muestra la lista; la fila nueva entra en renombrado con foco al llegar el documento). */
export function newPageFromCommand() {
  revealPages();
  createPage();
}

/** Paleta de comandos: duplicar (la copia recibe el foco al llegar). */
export function duplicatePageFromCommand(pageId: string) {
  const page = useEditor.getState().doc?.pages.find((p) => p.id === pageId);
  if (!page) return;
  revealPages();
  duplicatePage(page);
}

/** Paleta de comandos: renombrar con el campo de la fila (valida y confirma igual que el panel). */
export function renamePageFromCommand(pageId: string) {
  const doc = useEditor.getState().doc;
  if (!doc || !visiblePages(doc).some((p) => p.id === pageId)) return;
  revealPages();
  usePagesUi.setState({ floating: null, renaming: pageId });
}

/** Paleta de comandos: borrar con la misma confirmación del menú de la fila (vacía = directo; con capas, diálogo). */
export function deletePageFromCommand(pageId: string) {
  const doc = useEditor.getState().doc;
  if (!doc) return;
  const page = visiblePages(doc).find((p) => p.id === pageId);
  if (!page) return;
  if (page.children.length > 0) revealPages();
  // Sin ancla: el panel la mide cuando la fila ya se ve.
  requestDelete(page, null, true);
}
