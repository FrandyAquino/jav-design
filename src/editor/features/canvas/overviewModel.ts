import type { JavNode } from "../../../core/model/types.ts";
import { overflowOf } from "../../../core/model/overflow.ts";

// Una fila de 16 px ocupa como máximo 1,6 px de pantalla. Fuera de este intervalo el DOM es el de edición.
export const OVERVIEW_ZOOM = 0.1;
const MAX_BATCH = 128;
const base = ["type", "id", "name", "x", "y", "locked"];
const textKeys = new Set([...base, "text", "color", "fontSize", "fontWeight", "fontFamily", "lineHeight"]);
const rectKeys = new Set([...base, "width", "height", "fill"]);
const solid = (value: unknown) => typeof value === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);
const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const position = (n: JavNode) => Number.isFinite(n.x ?? 0) && Number.isFinite(n.y ?? 0);

export interface TextRows {
  kind: "text";
  first: JavNode;
  step: number;
  text: string;
}
export interface RectBatch {
  kind: "rect";
  fill: string;
  path: string;
  nodes: JavNode[];
  x: number;
  y: number;
  width: number;
  height: number;
}
export type Overview = TextRows | RectBatch[];

/** No atravesar ramas que puedan cambiar la caja, el orden de pintura o la interacción de sus hijos. */
export function fixedOverviewFrame(n: JavNode) {
  return n.type === "frame" && positive(n.width) && positive(n.height) && position(n) &&
    overflowOf(n) === "hidden" && (!n.layout || n.layout === "none") && n.visible !== false &&
    !n.rotation && !n.flipX && !n.flipY && !n.mask && !n.code && !n.note && !n.insetClip &&
    !n.blur && !n.backdropBlur && !n.blendMode && !n.shadow && !n.stroke && !n.padding &&
    !n.reusable && !n.href && !n.responsive && !n.minWidth && !n.maxWidth && !n.minHeight && !n.maxHeight;
}

function textRows(nodes: JavNode[]): TextRows | null {
  const first = nodes[0];
  const size = first.fontSize ?? 16;
  const leading = first.lineHeight ?? 1.4;
  const step = (nodes[1].y ?? 0) - (first.y ?? 0);
  if (nodes.length > MAX_BATCH || !positive(size) || size > 16 || !positive(leading) ||
      !positive(step) || step < size * leading || step > 3 * size ||
      (first.fontWeight !== undefined && !positive(first.fontWeight)) ||
      (first.fontFamily !== undefined && first.fontFamily.startsWith("$")) ||
      (first.color !== undefined && !solid(first.color))) return null;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.type !== "text" || !position(n) || n.x !== first.x || (n.y ?? 0) !== (first.y ?? 0) + i * step ||
        n.fontFamily !== first.fontFamily || n.fontWeight !== first.fontWeight || n.fontSize !== first.fontSize ||
        n.color !== first.color || n.lineHeight !== first.lineHeight || !n.text || n.text.length > 256 ||
        /[\r\n\u2028\u2029]/.test(n.text) || !Object.keys(n).every(key => textKeys.has(key))) return null;
  }
  return { kind: "text", first, step, text: nodes.map(n => n.text).join("\n") };
}

/** Un trazado por lote opaco. No agrupar transparencias, efectos, colores variables ni otras formas. */
function rectBatches(nodes: JavNode[]): RectBatch[] | null {
  const fill = nodes[0].fill;
  if (typeof fill !== "string" || !solid(fill)) return null;
  const batches: RectBatch[] = [];
  for (let i = 0; i < nodes.length; i += MAX_BATCH) {
    const part = nodes.slice(i, i + MAX_BATCH);
    let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
    for (const n of part) {
      if (n.type !== "rect" || !position(n) || !positive(n.width) || !positive(n.height) ||
          n.fill !== fill || !Object.keys(n).every(key => rectKeys.has(key))) return null;
      x = Math.min(x, n.x ?? 0);
      y = Math.min(y, n.y ?? 0);
      right = Math.max(right, (n.x ?? 0) + n.width);
      bottom = Math.max(bottom, (n.y ?? 0) + n.height);
    }
    const path = part.map(n => `M${(n.x ?? 0) - x} ${(n.y ?? 0) - y}h${n.width}v${n.height}h-${n.width}Z`).join("");
    batches.push({ kind: "rect", nodes: part, x, y, width: right - x, height: bottom - y, path, fill });
  }
  return batches;
}

const plans = new WeakMap<JavNode, Overview | null>();
export function overviewOf(node: JavNode): Overview | null {
  if (!fixedOverviewFrame(node) || !node.children || node.children.length < 8) return null;
  const cached = plans.get(node);
  if (cached !== undefined) return cached;
  const children = node.children;
  const result = children[0].type === "text" ? textRows(children) : rectBatches(children);
  plans.set(node, result);
  return result;
}

/** Reconocer páginas grandes sin recorrer los descendientes de cada tarjeta. */
export function largePage(roots: readonly JavNode[]) {
  if (roots.length >= 500) return true;
  for (const root of roots) {
    const children = root.children;
    if (!children) continue;
    if (children.length >= 500) return true;
    if (children.length >= 32 && children.some(child => (child.children?.length ?? 0) >= 64)) return true;
  }
  return false;
}
