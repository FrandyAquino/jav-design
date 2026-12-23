import { isPenClipboardHtml } from "../../core/pen/penClipboard.ts";
import { checkPenTree } from "../../core/pen/penLimits.ts";
import type { NodeInput } from "../../core/model/schema.ts";
import { convertPenPasteInWorker } from "../services/figClient.ts";
import { sendPenEdit, showError } from "../services/net.ts";
import { penReasonOf, runPenPasteJob, type PenPasteJob, type PenPasteResult } from "../services/penPaste.ts";
import { assignPasteIds, pasteFigma, pasteToast, type PasteSource } from "./importFig.ts";
import { penDirFromFiles, penImagesSummary, planPenImageUpdates, readPenImageFolder, type PenDirHandle, type PenFolderResult } from "./penImages.ts";
import { useEditor } from "./store.ts";
import { pushToast } from "./toasts.ts";

/**
 * Pegar capas copiadas en Pen (pen.dev), spec 064: mismo flujo que el pegado de Figma (un lote, ids nuevos,
 * selección y avisos). La conversión va en el worker (`services/figClient.ts`, `kind: "pen-paste"`, 60 s como
 * máximo): el hilo principal solo lee el `text/html` del evento y lo envía. Si lo copiado trae imágenes (cuyos
 * bytes no viajan), el aviso ofrece «Elegir carpeta de imágenes» y las imágenes entran en **otro** lote, «Imágenes
 * de Pen», firmado como la persona.
 */
export const PEN_PASTE: PasteSource = {
  app: "Pen",
  intent: "Pegar de Pen",
  group: "pen-paste",
  progress: "Pegando desde Pen…",
  announce: "Pegado desde Pen",
  async insert(node, taken, docId, pageId) {
    checkPenTree([node]);
    const id = assignPasteIds(node, taken);
    const warnings = await sendPenEdit(docId, pageId, { type: "pen:paste", node });
    await waitForRoot(docId, pageId, id);
    return warnings;
  },
};
export const PEN_IMAGES_ACTION = "Elegir carpeta de imágenes";
export const PEN_IMAGES_ERRORS = {
  noPicker: "Este navegador no deja elegir carpetas: abre Jav en Chrome, Edge, Firefox, Safari o la app de escritorio para cargar las imágenes de Pen.",
  folder: "No se pudo leer la carpeta elegida.",
  moved: "Vuelve al documento y la página donde pegaste para cargar las imágenes de Pen.",
  none: "No se colocó ninguna imagen de Pen.",
} as const;
/** El acuse del commit y la publicación del árbol pueden llegar en cualquier orden. */
function waitForRoot(docId: string, pageId: string, id: string): Promise<void> {
  const ready = () => {
    const s = useEditor.getState();
    return s.docId !== docId || s.pageId !== pageId ||
      s.doc?.pages.find(p => p.id === pageId)?.children.some(n => n.id === id);
  };
  if (ready()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsubscribe();
      reject(new Error("Se confirmó la inserción, pero no llegó la capa. Revisa el documento antes de volver a pegar."));
    }, 15_000);
    const unsubscribe = useEditor.subscribe((s, prev) => {
      if (s.doc === prev.doc && s.pageId === prev.pageId && s.docId === prev.docId) return;
      if (!ready()) return;
      clearTimeout(timer);
      unsubscribe();
      resolve();
    });
  });
}

/** `text/html` del portapapeles si trae el atributo de Pen (no decodifica nada), o null. */
export function pastedPenHtml(data: { getData(type: string): string }): string | null {
  const html = data.getData("text/html");
  return html && isPenClipboardHtml(html) ? html : null;
}

/** Conversión en el hilo actual (pruebas y herramientas). El editor usa el worker (`convertPenPasteInWorker`). */
export async function convertPenPaste(html: string, at: { x: number; y: number }, images?: PenPasteJob["images"]): Promise<PenPasteResult> {
  try {
    return runPenPasteJob({ html, at, ...(images ? { images } : {}) });
  } catch (err) {
    throw new Error(penReasonOf(err), { cause: err });
  }
}

export type PenPasteConverter = (job: PenPasteJob) => Promise<PenPasteResult>;

/** Lo que hace falta para colocar después las imágenes de un pegado. */
export interface PenPasteSession {
  html: string;
  at: { x: number; y: number };
  /** El árbol tal cual se pegó, con los ids que le puso el editor. */
  node: NodeInput;
  imageUrls: string[];
  docId: string | null;
  pageId?: string;
  convert: PenPasteConverter;
}

const imagesWord = (n: number) => (n === 1 ? "1 imagen sin cargar" : `${n} imágenes sin cargar`);

export const pastePen = async (html: string, at: { x: number; y: number }, convert: PenPasteConverter = convertPenPasteInWorker): Promise<void> => {
  let done: { at: { x: number; y: number }; res: PenPasteResult } | null = null;
  const target = await pasteFigma(html, at, async (h, a) => {
    const res = await convert({ html: h, at: a });
    done = { at: a, res };
    return res;
  }, PEN_PASTE);
  const ok = done as { at: { x: number; y: number }; res: PenPasteResult } | null;
  if (!target || !ok || ok.res.imageUrls.length === 0) return;
  offerPenImages({ html, at: ok.at, node: ok.res.node, imageUrls: ok.res.imageUrls, ...target, convert }, ok.res.warnings);
};

/** Sustituye el aviso del pegado (mismo grupo) por uno que también ofrece la carpeta de imágenes. */
export function offerPenImages(session: PenPasteSession, warnings: readonly string[] = []): void {
  const names = new Set(session.imageUrls);
  const state = useEditor.getState();
  const here = session.docId === state.docId && (!session.pageId || session.pageId === state.pageId);
  pushToast({
    message: `${PEN_PASTE.announce}${here ? "" : " en la página de origen"} · ${imagesWord(names.size)}`,
    hint: here ? "Elige la carpeta del .pen para verlas" : PEN_IMAGES_ERRORS.moved,
    ...(warnings.length ? { tip: pasteToast(warnings)?.tip } : {}),
    tone: "info",
    actions: [{ label: PEN_IMAGES_ACTION, run: () => void choosePenImageFolder(session) }],
    duration: 15000,
    group: PEN_PASTE.group,
  });
}

type DirectoryPicker = (opts?: { mode?: "read"; id?: string }) => Promise<PenDirHandle>;
const directoryPicker = (): DirectoryPicker | null => {
  const fn = (globalThis as { showDirectoryPicker?: unknown }).showDirectoryPicker;
  if (typeof fn === "function") return fn as DirectoryPicker;
  return typeof document !== "undefined" ? inputDirectoryPicker : null;
};

/**
 * Respaldo sin `showDirectoryPicker` (Firefox, Safari): `<input webkitdirectory>` oculto. Cancelar llega como
 * evento `cancel` (Chrome 113+, Firefox 91+, Safari 16.4+) y libera la guarda de `choosePenImageFolder`.
 */
const inputDirectoryPicker: DirectoryPicker = () =>
  new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.hidden = true;
    input.setAttribute("webkitdirectory", "");
    const done = () => input.remove();
    input.addEventListener("change", () => {
      done();
      resolve(penDirFromFiles([...(input.files ?? [])]));
    }, { once: true });
    input.addEventListener("cancel", () => {
      done();
      reject(new DOMException("cancelado", "AbortError"));
    }, { once: true });
    document.body.append(input);
    input.click();
  });

let choosing = false;

/** Abre el selector de carpetas (gesto de la persona), lee las imágenes y las coloca en un lote. */
export async function choosePenImageFolder(session: PenPasteSession, pick: DirectoryPicker | null = directoryPicker()): Promise<void> {
  if (choosing) return;
  if (!pick) {
    showError(PEN_IMAGES_ERRORS.noPicker);
    return;
  }
  // La guarda va antes del selector: un doble clic abriría dos y el segundo fallaría con un error falso.
  choosing = true;
  try {
    let dir: PenDirHandle;
    try {
      dir = await pick.call(globalThis, { mode: "read", id: "pen-images" });
    } catch (err) {
      // Cancelar el selector no es un error.
      if (!(err instanceof DOMException && err.name === "AbortError")) showError(PEN_IMAGES_ERRORS.folder);
      return;
    }
    let folder: PenFolderResult;
    try {
      folder = await readPenImageFolder(dir, session.imageUrls);
    } catch {
      showError(PEN_IMAGES_ERRORS.folder);
      return;
    }
    await applyPenImages(session, folder);
  } finally {
    choosing = false;
  }
}

/** Convierte otra vez con las imágenes (en el worker) y envía solo los rellenos que ganaron imagen. */
export async function applyPenImages(session: PenPasteSession, folder: PenFolderResult): Promise<void> {
  const retry = { label: PEN_IMAGES_ACTION, run: () => void choosePenImageFolder(session) };
  if (folder.images.size === 0) {
    const { message, tip } = penImagesSummary({ applied: 0, stale: 0 }, folder);
    pushToast({ message, ...(tip ? { tip } : {}), tone: "info", actions: [retry], duration: 10000, group: PEN_PASTE.group });
    return;
  }
  let res: PenPasteResult;
  try {
    res = await session.convert({ html: session.html, at: session.at, images: [...folder.images] });
  } catch (err) {
    showError(`${PEN_IMAGES_ERRORS.none} ${err instanceof Error ? err.message : ""}`.trim());
    return;
  }
  const state = useEditor.getState();
  if (!state.doc || !state.docId || state.docId !== session.docId || (session.pageId && session.pageId !== state.pageId)) {
    showError(PEN_IMAGES_ERRORS.moved);
    return;
  }
  const plan = planPenImageUpdates(session.node, res.node, state.doc);
  if (plan.ops.length > 0) {
    try {
      await sendPenEdit(state.docId, state.pageId, { type: "pen:images", rootId: session.node.id!, updates: plan.ops });
    } catch (err) {
      showError(err instanceof Error ? err.message : PEN_IMAGES_ERRORS.none);
      return;
    }
    // Un segundo «Elegir carpeta» parte de lo que se acaba de enviar (con los mismos ids).
    copyIds(session.node, res.node);
    session.node = res.node;
  }
  const { message, tip } = penImagesSummary(plan, folder);
  const missingSome = folder.missing.length + folder.rejected.length > 0;
  pushToast({ message, ...(tip ? { tip } : {}), tone: "info", actions: missingSome ? [retry] : [], duration: tip ? 10000 : 5000, group: PEN_PASTE.group });
}

/** El árbol reconvertido no trae ids: se copian del pegado por posición (la estructura no depende de las imágenes). */
export function copyIds(from: NodeInput, to: NodeInput): void {
  const stack: [NodeInput, NodeInput][] = [[from, to]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    if (a.id !== undefined) b.id = a.id;
    const ka = a.children ?? [];
    const kb = b.children ?? [];
    if (ka.length === kb.length) for (let i = 0; i < ka.length; i++) stack.push([ka[i]!, kb[i]!]);
  }
}
