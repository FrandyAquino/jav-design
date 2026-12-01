import { AGENT_CAPTURE_LIMITS } from "../../core/agents/toolLimits.ts";

/** Capa medida en el DOM, en px de la imagen capturada. Las banderas son medidas, no estimaciones. */
export interface CaptureLayoutEntry {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /**
   * `outside`: sale de la caja capturada · `clipped`: un ancestro con recorte la corta · `overflow`: su contenido no cabe
   * en su caja · `scrollable`: frame con scroll (lo que no cabe se desplaza a propósito; no es un defecto).
   */
  flags?: ("outside" | "clipped" | "overflow" | "scrollable")[];
}

export interface MeasuredBox { left: number; top: number; width: number; height: number }
export interface MeasuredLayer { id: string; box: MeasuredBox; clipBox: MeasuredBox | null; overflows: boolean; scrollable?: boolean }

const EPS = 1;
const exceeds = (box: MeasuredBox, frame: MeasuredBox) =>
  box.left < frame.left - EPS || box.top < frame.top - EPS ||
  box.left + box.width > frame.left + frame.width + EPS || box.top + box.height > frame.top + frame.height + EPS;

/**
 * Pasa cajas medidas en px de pantalla a px de la imagen (puro). `base` es la caja del nodo en pantalla y `nodeRect`
 * dónde quedó dentro de la imagen: la proporción cubre zoom del lienzo y escala de la captura a la vez.
 */
export function layoutEntries(base: MeasuredBox, nodeRect: { x: number; y: number; width: number; height: number }, layers: readonly MeasuredLayer[]): CaptureLayoutEntry[] {
  if (!(base.width > 0) || !(base.height > 0)) return [];
  const kx = nodeRect.width / base.width;
  const ky = nodeRect.height / base.height;
  return layers.slice(0, AGENT_CAPTURE_LIMITS.layoutItems).map((layer) => {
    const flags: NonNullable<CaptureLayoutEntry["flags"]> = [];
    if (exceeds(layer.box, base)) flags.push("outside");
    if (layer.clipBox && exceeds(layer.box, layer.clipBox)) flags.push("clipped");
    if (layer.scrollable) flags.push("scrollable");
    else if (layer.overflows) flags.push("overflow");
    return {
      id: layer.id,
      x: Math.round(nodeRect.x + (layer.box.left - base.left) * kx),
      y: Math.round(nodeRect.y + (layer.box.top - base.top) * ky),
      width: Math.round(layer.box.width * kx),
      height: Math.round(layer.box.height * ky),
      ...(flags.length ? { flags } : {}),
    };
  });
}

const boxOf = (r: DOMRect): MeasuredBox => ({ left: r.left, top: r.top, width: r.width, height: r.height });
const intersect = (a: MeasuredBox | null, b: MeasuredBox): MeasuredBox => {
  if (!a) return b;
  const left = Math.max(a.left, b.left), top = Math.max(a.top, b.top);
  return { left, top, width: Math.max(0, Math.min(a.left + a.width, b.left + b.width) - left), height: Math.max(0, Math.min(a.top + a.height, b.top + b.height) - top) };
};
type OverflowKind = "visible" | "clip" | "scroll";
/** Un eje con scroll/auto hace el frame desplazable; si no, hidden/clip recorta. */
export function overflowKind(overflowX: string, overflowY: string): OverflowKind {
  if (/scroll|auto/.test(overflowX) || /scroll|auto/.test(overflowY)) return "scroll";
  return /hidden|clip/.test(overflowX) || /hidden|clip/.test(overflowY) ? "clip" : "visible";
}
const overflowOfEl = (el: Element): OverflowKind => { const s = getComputedStyle(el); return overflowKind(s.overflowX, s.overflowY); };

/**
 * Capas visibles con `data-jav-id` hasta `layoutDepth` niveles bajo `root` (el nodo capturado no cuenta), en orden
 * de documento, medidas en su sitio del lienzo. Acotado en capas y en elementos recorridos.
 */
export function measureCaptureLayout(root: HTMLElement, nodeRect: { x: number; y: number; width: number; height: number }): CaptureLayoutEntry[] {
  const layers: MeasuredLayer[] = [];
  let visited = 0;
  const walk = (parent: Element, depth: number, clip: MeasuredBox | null) => {
    for (const child of parent.children) {
      if (layers.length >= AGENT_CAPTURE_LIMITS.layoutItems || ++visited > 4000) return;
      if (!(child instanceof HTMLElement)) continue;
      const id = child.getAttribute("data-jav-id");
      // `display: contents` no tiene cajas propias pero sus hijos sí: se recorre como un envoltorio sin id.
      if (child.getClientRects().length === 0) { if (getComputedStyle(child).display === "contents") walk(child, depth, clip); continue; }
      if (!id) { walk(child, depth, clip); continue; }
      const box = boxOf(child.getBoundingClientRect());
      if (box.width <= 0 || box.height <= 0) continue;
      const kind = overflowOfEl(child);
      const scrollable = kind === "scroll";
      const overflows = !scrollable && (child.scrollWidth > child.clientWidth + EPS || child.scrollHeight > child.clientHeight + EPS);
      layers.push({ id, box, clipBox: clip, overflows, ...(scrollable ? { scrollable } : {}) });
      // Un frame con scroll también limita lo que se ve de sus hijos, pero no se marca como recorte (es su función).
      if (depth < AGENT_CAPTURE_LIMITS.layoutDepth) walk(child, depth + 1, kind === "clip" ? intersect(clip, box) : clip);
    }
  };
  const base = boxOf(root.getBoundingClientRect());
  walk(root, 1, overflowOfEl(root) === "clip" ? base : null);
  return layoutEntries(base, nodeRect, layers);
}
