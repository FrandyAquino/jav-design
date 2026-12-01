import type { DragEvent } from "react";
import { dropTarget } from "../../../core/library/catalogLayout.ts";
import { idPath, nodeEl } from "../../lib/dom.ts";
import { insertDroppedFiles } from "../../state/importFiles.ts";
import { useEditor } from "../../state/store.ts";
import { LIBRARY_MIME, clearLibraryDrag, currentLibraryDrag, insertLibraryItem, readLibraryDrag } from "../libraries/insert.ts";
import type { CanvasCtl } from "./canvasController.ts";

/** Soltar en el lienzo: piezas de Librerías (resalta el destino y la línea de inserción) y archivos. */
export function libraryDropHandlers(ctl: CanvasCtl) {
  const dragOver = (clientX: number, clientY: number) => {
    const state = useEditor.getState();
    if (!state.doc) return;
    // `getData` no está disponible en dragover: se usa un tamaño provisional.
    const t = dropTarget(
      state.doc,
      idPath(document.elementFromPoint(clientX, clientY)),
      ctl.toWorld(clientX, clientY),
      { w: 24, h: 24 },
      (id) => {
        const el = nodeEl(id);
        return el ? ctl.worldRectOf(el) : null;
      },
      // Con la ref se evita resaltar un frame que el drop rechazará por ciclo.
      (() => {
        const d = currentLibraryDrag();
        return d?.kind === "component" ? d.ref : undefined;
      })(),
    );
    if (t.parent !== state.hover) state.setHover(t.parent);
    if (t.marker) {
      const a = ctl.toScreen(t.marker);
      const z = state.camera.zoom;
      ctl.setDropLine({ x: a.x, y: a.y, w: t.marker.w * z, h: t.marker.h * z });
    } else ctl.setDropLine(null);
  };

  const clear = () => {
    ctl.setDropLine(null);
    useEditor.getState().setHover(null);
  };

  return {
    onDragOver: (e: DragEvent<HTMLDivElement>) => {
      if (e.dataTransfer.types.includes(LIBRARY_MIME)) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        dragOver(e.clientX, e.clientY);
        return;
      }
      if (e.dataTransfer.types.includes("Files")) e.preventDefault();
    },
    onDragLeave: (e: DragEvent<HTMLDivElement>) => {
      if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
      clear();
    },
    onDrop: (e: DragEvent<HTMLDivElement>) => {
      if (e.dataTransfer.types.includes(LIBRARY_MIME)) {
        e.preventDefault();
        clear();
        clearLibraryDrag();
        const item = readLibraryDrag(e);
        if (item) void insertLibraryItem(item, { clientX: e.clientX, clientY: e.clientY });
        return;
      }
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      void insertDroppedFiles([...e.dataTransfer.files], ctl.toWorld(e.clientX, e.clientY));
    },
  };
}
