import { defaultSize } from "../render/style.ts";
import { pageById } from "./pages.ts";
import type { JavDocument, JavNode } from "./types.ts";

/** Diapositivas por PDF de presentación (spec 029 · D4): cada una es una captura en serie del editor. */
export const MAX_SLIDES = 200;

/**
 * Diapositivas (spec 029 · D1): raíces `frame` visibles que no son notas, en el orden de capas. Vive en `core`
 * porque la usan el editor (panel, presentador, PDF) y el servidor (`exportPresentation` para agentes).
 */
export interface Slide {
  id: string;
  name: string;
  index: number;
  width: number;
  height: number;
}

/** Tamaño cuando el frame no tiene medida numérica (p. ej. `hug`/`fill`): el del render o un lienzo 16:9. */
const FALLBACK = { width: 1280, height: 720 } as const;

function numericSize(node: JavNode, axis: "width" | "height"): number {
  const raw = node[axis] ?? defaultSize(node, axis);
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : FALLBACK[axis];
}

/** Diapositivas de una página. Sin dato nuevo en el documento: se derivan de `page.children`. */
export function slidesOf(doc: JavDocument, pageId: string): Slide[] {
  const page = pageById(doc, pageId);
  if (!page) return [];
  const slides: Slide[] = [];
  for (const node of page.children) {
    if (node.type !== "frame" || node.visible === false || node.note === true) continue;
    slides.push({
      id: node.id,
      name: node.name?.trim() || node.id,
      index: slides.length,
      width: numericSize(node, "width"),
      height: numericSize(node, "height"),
    });
  }
  return slides;
}
