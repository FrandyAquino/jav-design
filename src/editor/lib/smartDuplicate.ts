import { locate } from "../../core/model/tree.ts";
import type { JavDocument } from "../../core/model/types.ts";
import type { Bounds } from "../../core/operations/edit.ts";
import type { Op } from "../../core/operations/ops.ts";
import { isAbsolute } from "./doc.ts";

/** Separación con la que ⌘D coloca la copia de una pantalla junto a las demás. */
export const FRAME_GAP = 80;

/** Copia → original del último duplicado confirmado. */
export type CopyPairs = ReadonlyMap<string, string>;
/** Último duplicado: copia → original, dónde nació cada copia y el paso que repetía, si lo hubo. */
export interface LastCopies { pairs: CopyPairs; at: ReadonlyMap<string, { x: number; y: number }>; repeat: Step | null }
export interface Step { dx: number; dy: number }
/** Precisión del arrastre: sin ella, dos capas movidas lo mismo dan pasos distintos (10,3 − 0,1 ≠ 31,3 − 21,1). */
export const hundredths = (n: number) => Math.round(n * 100) / 100;

/** Lo que la persona movió la copia respecto a su original, si es lo mismo en todas las elegidas. */
function repeatedOffset(doc: JavDocument, ids: readonly string[], last: CopyPairs): { dx: number; dy: number } | null {
  if (ids.length !== last.size) return null;
  let offset: { dx: number; dy: number } | null = null;
  for (const id of ids) {
    const copy = locate(doc, id), source = locate(doc, last.get(id) ?? "");
    if (!copy || !source || copy.siblings !== source.siblings || !isAbsolute(doc, id) || !isAbsolute(doc, source.node.id)) return null;
    const dx = hundredths((copy.node.x ?? 0) - (source.node.x ?? 0)), dy = hundredths((copy.node.y ?? 0) - (source.node.y ?? 0));
    if (offset && (offset.dx !== dx || offset.dy !== dy)) return null;
    offset = { dx, dy };
  }
  return offset && (offset.dx || offset.dy) ? offset : null;
}

/** Hueco libre a la derecha para unas pantallas: salta las que encuentre en su franja. */
function freeOffset(ids: readonly string[], boxes: ReadonlyMap<string, Bounds>): { dx: number; dy: number } | null {
  const own = ids.map((id) => boxes.get(id));
  if (!own.every((b): b is Bounds => !!b)) return null;
  const left = Math.min(...own.map((b) => b.x));
  let dx = Math.max(...own.map((b) => b.x + b.w)) - left + FRAME_GAP;
  const others = [...boxes.values()].sort((a, b) => a.x - b.x);
  for (let moved = true; moved; ) {
    moved = false;
    for (const o of others) {
      if (!own.some((b) => b.x + dx < o.x + o.w && b.x + dx + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y)) continue;
      const next = o.x + o.w + FRAME_GAP - left;
      // Con coordenadas enormes la suma puede no avanzar: sin hueco, se duplica en su sitio.
      if (!Number.isFinite(next) || next <= dx) return null;
      dx = next;
      moved = true;
    }
  }
  return { dx: Math.round(dx), dy: 0 };
}

/**
 * ⌘D: repite el desplazamiento si lo elegido son las copias de antes ya movidas; las pantallas van al hueco libre de su
 * derecha (encima del original no se verían); lo demás se duplica en su sitio.
 */
export function duplicateOps(doc: JavDocument, ids: readonly string[], last: LastCopies | null, rootBoxes: () => ReadonlyMap<string, Bounds>): { ops: Op[]; repeat: Step | null } {
  const screens = ids.every((id) => { const l = locate(doc, id); return !!l && !l.parent && l.node.type === "frame"; });
  // Una copia que sigue donde nació no tiene movimiento de la persona: solo continúa la serie que ya repetía.
  const untouched = !!last && ids.every((id) => { const at = last.at.get(id), node = locate(doc, id)?.node; return !!at && at.x === (node?.x ?? 0) && at.y === (node?.y ?? 0); });
  const repeat = !last ? null : untouched ? last.repeat : repeatedOffset(doc, ids, last.pairs);
  let offset = repeat;
  if (screens && !offset) offset = freeOffset(ids, rootBoxes());
  const ops = ids.map((id): Op => {
    if (!offset) return { op: "duplicate", id };
    const node = locate(doc, id)!.node;
    return { op: "duplicate", id, props: { x: hundredths((node.x ?? 0) + offset.dx), y: hundredths((node.y ?? 0) + offset.dy) } };
  });
  return { ops, repeat };
}
