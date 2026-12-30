import { pasteText } from "../state/pasteText.ts";
import { createWebFrame, pastedWebUrl, WEB_FRAME_TOAST_GROUP } from "../state/webFrame.ts";
import { viewCenter } from "../state/viewArea.ts";
import { pushToast as pushWebToast } from "../state/toasts.ts";
import { useEffect } from "react";
import { CLIPBOARD_MIME, nodeIdsText } from "../../core/operations/edit.ts";
import { clipboardPayload, copyPayload, deleteSelection, paste } from "../state/actions.ts";
import { pasteFigma, pastedFigmaHtml } from "../state/importFig.ts";
import { pastedPenHtml } from "../state/penClipboardHtml.ts";
import { importSvgTexts, insertDroppedFiles, pastedSvgText } from "../state/importFiles.ts";
import { useEditor } from "../state/store.ts";

/** Copiar/cortar/pegar con los eventos del sistema: funcionan entre pestañas y documentos sin pedir permisos. */
export function useClipboard() {
  useEffect(() => {
    const typing = () => {
      const t = document.activeElement as HTMLElement | null;
      return !!t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
    };
    // Texto seleccionado en la interfaz (el chat, un aviso…): ⌘C copia ese texto, no las capas del canvas.
    const textSelected = () => {
      const sel = window.getSelection();
      return !!sel && !sel.isCollapsed && sel.toString().trim() !== "";
    };
    const onCopy = (e: ClipboardEvent, cut: boolean) => {
      // Cortar edita la selección invisible: en Interactuar solo se copia.
      if (typing() || textSelected() || (cut && useEditor.getState().tool === "interact")) return;
      const payload = copyPayload();
      if (!payload) return;
      e.preventDefault();
      // Texto plano: solo los ids (para pegarlos en un chat o a un agente). El JSON completo, en su tipo propio.
      e.clipboardData?.setData("text/plain", nodeIdsText(payload.nodes.map((n) => n.id)));
      e.clipboardData?.setData(CLIPBOARD_MIME, JSON.stringify(payload));
      if (cut) deleteSelection({ cut: true });
    };
    const onPaste = (e: ClipboardEvent) => {
      if (typing() || !e.clipboardData || useEditor.getState().tool === "interact") return;
      const files = [...e.clipboardData.files];
      const center = viewCenter;
      // Orden (spec 023 · D4): 1) archivos: SVG por contenido a «Importar SVG», el resto a insertImages (magic bytes).
      if (files.length) {
        e.preventDefault();
        void insertDroppedFiles(files, center());
        return;
      }
      // 2) capas de Jav.
      const payload = clipboardPayload(e.clipboardData.getData("text/plain"), e.clipboardData.getData(CLIPBOARD_MIME));
      if (payload) {
        e.preventDefault();
        paste(payload);
        return;
      }
      // 2b) capas de Figma (spec 026 · D10): `text/html` con `(figma)`…`(/figma)`. Antes del SVG: Figma también pone texto.
      const figma = pastedFigmaHtml(e.clipboardData);
      if (figma) {
        e.preventDefault();
        void pasteFigma(figma, center());
        return;
      }
      // 2c) capas de Pen (pen.dev): `text/html` con `data-pen-node-clipboard` (JSON en base64).
      const pen = pastedPenHtml(e.clipboardData);
      if (pen) {
        e.preventDefault();
        // El conversor de Pen se carga al pegar; si entretanto cambió el documento o la página, no se pega en otro sitio.
        const at = center(), { docId, pageId } = useEditor.getState();
        void import("../state/importPen.ts").then(({ pastePen }) => {
          const now = useEditor.getState();
          if (now.docId === docId && now.pageId === pageId) return pastePen(pen, at);
        });
        return;
      }
      // 2d) una dirección web sola (http/https): un frame web en el centro del lienzo; no carga nada hasta activarlo.
      const url = pastedWebUrl(e.clipboardData.getData("text/plain"));
      if (url && !e.clipboardData.getData("text/html").includes("(figma)")) {
        e.preventDefault();
        const problem = createWebFrame(url);
        if (problem) pushWebToast({ message: problem, tone: "info", actions: [], duration: 4000, group: WEB_FRAME_TOAST_GROUP });
        return;
      }
      // 3) texto SVG (Figma, Illustrator, un editor de código): `image/svg+xml` o `text/plain` que lo parece.
      const svg = pastedSvgText(e.clipboardData);
      if (svg) {
        e.preventDefault();
        void importSvgTexts([{ text: svg }], center());
        return;
      }
      // 4) cualquier otro texto: una capa de texto.
      if (pasteText(e.clipboardData.getData("text/plain"))) e.preventDefault();
    };
    const copy = (e: ClipboardEvent) => onCopy(e, false);
    const cut = (e: ClipboardEvent) => onCopy(e, true);
    window.addEventListener("copy", copy);
    window.addEventListener("cut", cut);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("copy", copy);
      window.removeEventListener("cut", cut);
      window.removeEventListener("paste", onPaste);
    };
  }, []);
}
