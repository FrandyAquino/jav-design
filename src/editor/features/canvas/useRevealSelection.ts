import { useEffect } from "react";
import { nodeEl } from "../../lib/dom.ts";
import { useEditor } from "../../state/store.ts";
import type { ScrollAxis } from "../../../core/model/overflow.ts";
import { intersects, revealScroll, type Box } from "./revealModel.ts";

const AXES: ReadonlySet<string> = new Set(["x", "y", "both"]);

/** Caja del elemento en unidades de contenido (px del canvas): la del navegador está a escala del zoom. */
const contentBox = (el: Element, zoom: number): Box => {
  const r = el.getBoundingClientRect();
  return { x: r.left / zoom, y: r.top / zoom, w: r.width / zoom, h: r.height / zoom };
};

/**
 * Desplaza cada frame con scroll que tape la capa recién seleccionada lo mínimo para mostrarla, del más
 * interno al de fuera. Nunca mueve la cámara ni anima (`behavior: "instant"`). Si la capa asoma, no toca
 * nada: un clic o un arrastre en el canvas nunca hacen saltar el contenido bajo el puntero.
 */
export function revealInScrollers(id: string, zoom: number) {
  const el = nodeEl(id);
  if (!el) return;
  for (let s = el.parentElement?.closest<HTMLElement>("[data-jav-scroll]"); s; s = s.parentElement?.closest<HTMLElement>("[data-jav-scroll]")) {
    const axis = s.getAttribute("data-jav-scroll") ?? "";
    if (!AXES.has(axis)) continue;
    const outer = contentBox(s, zoom);
    // Girado o volteado: su caja en pantalla no es su vista; mejor no desplazar que desplazar mal.
    if (Math.abs(outer.w - s.offsetWidth) > 1 || Math.abs(outer.h - s.offsetHeight) > 1) continue;
    const view: Box = { x: outer.x + s.clientLeft, y: outer.y + s.clientTop, w: s.clientWidth, h: s.clientHeight };
    const target = contentBox(el, zoom);
    if (intersects(view, target)) continue;
    const next = revealScroll(view, target, { left: s.scrollLeft, top: s.scrollTop }, axis as ScrollAxis);
    if (next) s.scrollTo({ left: next.left, top: next.top, behavior: "instant" });
  }
}

/** Revelar al seleccionar (spec 017 · D8): solo con la capa que entra en la selección (la última añadida). */
export function useRevealSelection() {
  useEffect(() => {
    let frame = 0;
    const unsubscribe = useEditor.subscribe((s, prev) => {
      if (s.selection === prev.selection) return;
      const before = new Set(prev.selection);
      const added = s.selection.filter((id) => !before.has(id)).at(-1);
      if (!added) return;
      cancelAnimationFrame(frame);
      // Tras pintar: la capa puede ser nueva (pegada, insertada) y aún no estar en el DOM.
      frame = requestAnimationFrame(() => {
        frame = 0;
        const now = useEditor.getState();
        if (now.selection.includes(added)) revealInScrollers(added, now.camera.zoom || 1);
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      unsubscribe();
    };
  }, []);
}
