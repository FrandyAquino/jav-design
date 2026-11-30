import { isPenClipboardHtml, PEN_PASTE_ERRORS, readPenClipboard } from "../../core/pen/penClipboard.ts";
import { penToPasteNode } from "../../core/pen/penConvert.ts";
import { pasteFigma, type PasteSource } from "./importFig.ts";

/**
 * Pegar capas copiadas en Pen (pen.dev): mismo flujo que el pegado de Figma (un lote, ids nuevos, selección y
 * avisos), con su propia conversión. El JSON de Pen ya es un árbol de capas: se convierte en el hilo principal
 * con topes de tamaño, profundidad y capas (`core/pen`), sin worker.
 */
export const PEN_PASTE: PasteSource = {
  app: "Pen",
  intent: "Pegar de Pen",
  group: "pen-paste",
  progress: "Pegando desde Pen…",
  announce: "Pegado desde Pen",
};

/** `text/html` del portapapeles si trae el atributo de Pen (no decodifica nada), o null. */
export function pastedPenHtml(data: { getData(type: string): string }): string | null {
  const html = data.getData("text/html");
  return html && isPenClipboardHtml(html) ? html : null;
}

export async function convertPenPaste(html: string, at: { x: number; y: number }) {
  const roots = readPenClipboard(html);
  if (!roots) throw new Error(PEN_PASTE_ERRORS.unreadable);
  return penToPasteNode(roots, at);
}

export const pastePen = (html: string, at: { x: number; y: number }): Promise<void> => pasteFigma(html, at, convertPenPaste, PEN_PASTE);
