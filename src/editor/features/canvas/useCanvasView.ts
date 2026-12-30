import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { largePage } from "./overviewModel.ts";
import { modelBox } from "./cullModel.ts";
import type { JavNode } from "../../../core/model/types.ts";
import { pageRoots } from "../../lib/doc.ts";
import { materialize, measuredRootBox, overviewEnabled, virtualizationEnabled } from "../../lib/canvasMount.ts";
import { nodeEl } from "../../lib/dom.ts";
import { EMPTY_CAMERA, useEditor, type EditorState } from "../../state/store.ts";
import { useResponsive } from "../../state/responsive.ts";
import { clampZoom } from "../../lib/camera.ts";
import type { Point } from "./canvasDrag.ts";
import { fitBoxes } from "./fitBoxes.ts";
import { unionRect } from "./groupDrag.ts";
import type { WorldRect } from "./snap.ts";

/**
 * Conversiones pantalla ↔ mundo con la cámara actual y el encuadre «Ajustar a pantalla» (`requestFit`).
 * Leen la cámara del store al momento: valen dentro de manejadores sin depender del render.
 */
/**
 * Raíces que el lienzo pinta distintas del modelo y se miden en el DOM, como antes de F3: la de la vista previa
 * responsive (otro ancho) y, con un gesto o una edición de texto en curso, todas (parches locales y texto sin confirmar).
 */
function domOnly(s: EditorState): ReadonlySet<string> | "all" {
  if (s.editingText || Object.keys(s.patches).length) return "all";
  const preview = useResponsive.getState().preview;
  return preview && preview.docId === s.docId ? new Set([preview.rootId]) : new Set();
}

export function useCanvasView(viewportRef: RefObject<HTMLDivElement | null>, roots: readonly JavNode[]) {
  const fitRequest = useEditor((s) => s.fitRequest);

  const toWorld = useCallback((clientX: number, clientY: number): Point => {
    const r = viewportRef.current!.getBoundingClientRect();
    const c = useEditor.getState().camera;
    return { x: (clientX - r.left - c.x) / c.zoom, y: (clientY - r.top - c.y) / c.zoom };
  }, [viewportRef]);

  const worldRectOf = useCallback(
    (el: Element): WorldRect => {
      const b = el.getBoundingClientRect();
      const p = toWorld(b.left, b.top);
      const z = useEditor.getState().camera.zoom;
      return { x: p.x, y: p.y, w: b.width / z, h: b.height / z };
    },
    [toWorld],
  );

  const toScreen = useCallback((p: Point): Point => {
    const c = useEditor.getState().camera;
    return { x: p.x * c.zoom + c.x, y: p.y * c.zoom + c.y };
  }, []);

  const fit = useCallback(async () => {
    const vp = viewportRef.current;
    const s = useEditor.getState();
    const request = s.fitRequest;
    const kids = pageRoots(s.doc, s.pageId);
    const fitTarget = s.fitTarget;
    if (!vp) return;
    // Página vacía: vista por defecto (no se hereda la cámara de la página anterior).
    if (kids.length === 0) return s.setCamera({ ...EMPTY_CAMERA });
    const ids = fitTarget ?? kids.map((n) => n.id);
    // Solo se montan y miden las raíces sin caja conocida: antes se montaba la página entera (488 ms con 10.000 nodos, F3).
    const { known, measure } = fitBoxes(ids, kids, measuredRootBox, domOnly(s));
    let box: WorldRect | null;
    if (measure.length) {
      // Las raíces lejanas pueden estar desmontadas (culling): se montan para medirlas y se sueltan después.
      const releases = [await materialize({ ids: measure })];
      try {
        const mounted = new Set(measure);
        let after: ReturnType<typeof fitBoxes>;
        for (;;) {
          // Mientras se montaba pudo llegar otra petición de encuadre o cambiar de página: gana la última.
          const now = useEditor.getState();
          if (now.fitRequest !== request || now.pageId !== s.pageId) return;
          // El documento (o un gesto) pudo cambiar durante la espera: cajas del snapshot de ahora y DOM de ahora.
          after = fitBoxes(ids, pageRoots(now.doc, now.pageId), measuredRootBox, domOnly(now));
          const more = after.measure.filter((id) => !mounted.has(id));
          if (!more.length) break;
          // Lo que ahora hay que medir y no se montó (p. ej. empezó un gesto): se monta también.
          for (const id of more) mounted.add(id);
          releases.push(await materialize({ ids: more }));
        }
        box = unionRect([...after.known, ...after.measure.map((id) => nodeEl(id)).filter((el) => !!el).map(worldRectOf)]);
      } finally {
        for (const release of releases) release();
      }
    } else {
      box = unionRect(known);
    }
    if (!box) return;
    const r = vp.getBoundingClientRect();
    const pad = 80;
    // Todo el documento no pasa del 100 %; una selección pequeña puede acercarse más.
    const zoom = clampZoom(Math.min((r.width - pad * 2) / Math.max(box.w, 1), (r.height - pad * 2) / Math.max(box.h, 1), fitTarget ? 4 : 1));
    useEditor.getState().setCamera({ zoom, x: (r.width - box.w * zoom) / 2 - box.x * zoom, y: (r.height - box.h * zoom) / 2 - box.y * zoom });
  }, [viewportRef, worldRectOf]);

  // El encuadre inicial exacto no necesita montar antes todas las hojas a la escala anterior.
  const checked = useRef(0);
  const handled = useRef(0);
  useLayoutEffect(() => {
    if (!fitRequest || checked.current === fitRequest) return;
    checked.current = fitRequest;
    const s = useEditor.getState();
    const vp = viewportRef.current;
    if (!vp || !vp.clientWidth || !vp.clientHeight || s.fitTarget || !largePage(roots) ||
        !overviewEnabled() || !virtualizationEnabled() || s.editingText || Object.keys(s.patches).length ||
        useResponsive.getState().preview || !roots.every(n => n.visible !== false && modelBox(n))) return;
    handled.current = fitRequest;
    void fit();
  }, [fitRequest, roots, fit, viewportRef]);

  useEffect(() => {
    if (!fitRequest || handled.current === fitRequest) return;
    let raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => void fit()); });
    return () => cancelAnimationFrame(raf);
  }, [fitRequest, fit]);

  return { toWorld, worldRectOf, toScreen };
}
