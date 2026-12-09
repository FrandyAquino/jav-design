/**
 * Geometría de los bloques de texto del decodificador v2 (spec 066 · D3; F1-T8). Puro. Separado de
 * `snapshotDecode.ts` solo por tamaño.
 */
import { apply, invert, nodeMatrix } from "../../model/transform.ts";
import { WEB_MAX_COORD, type WebBox, type WebRun } from "../webTree.ts";
import { solveUnrotatedSize } from "./snapshotGeometry.ts";
import type { WebTextBlock } from "./snapshotText.ts";
import type { ComposedNode } from "./snapshotTree.ts";

const r2 = (n: number) => Math.round(Math.max(-WEB_MAX_COORD, Math.min(WEB_MAX_COORD, n)) * 100) / 100 || 0;

export interface PlacedText {
  box: WebBox;
  runs?: WebRun[];
  rot?: number;
  flipX?: true;
  transformed?: true;
}

const shift = (b: { x: number; y: number; w: number; h: number }, dx: number, dy: number): WebBox => ({ x: r2(b.x + dx), y: r2(b.y + dy), w: r2(b.w), h: r2(b.h) });

/**
 * Cajas de un bloque (de `textBoxes`: documento, alineadas a los ejes) → caja del nodo de texto y tramos. Suma
 * `dx`/`dy` (fijos y capa superior) y, con `rot`, pasa cada caja al sistema sin girar: el centro de cada fragmento
 * se lleva al marco sin girar alrededor del centro del elemento, el tamaño se despeja del AABB, la caja del texto
 * es la unión (centrada en su centro visual real) y los tramos quedan en su mismo sistema. Si el tamaño no se
 * puede despejar (cerca de 45°), AABB sin giro y `transformed`.
 */
export function placeText(block: WebTextBlock, n: ComposedNode): PlacedText {
  const dx = n.dx ?? 0, dy = n.dy ?? 0;
  const box = shift(block.box, dx, dy);
  const runs = block.runs?.map((r): WebRun => ({ text: r.text, font: r.font, box: shift(r.box, dx, dy) }));
  const rot = n.rot ?? 0;
  if (!rot && !n.flipX) return runs ? { box, runs } : { box };
  const px = n.box.x + n.box.w / 2, py = n.box.y + n.box.h / 2;
  const matrix = nodeMatrix({ rotation: rot, flipX: n.flipX });
  const inverse = invert(matrix);
  const unrot = (b: WebBox): WebBox | null => {
    const size = solveUnrotatedSize(b, rot);
    if (!size) return null;
    const vx = b.x + b.w / 2 - px, vy = b.y + b.h / 2 - py;
    const center = apply(inverse, { x: vx, y: vy });
    return { x: px + center.x - size.w / 2, y: py + center.y - size.h / 2, w: size.w, h: size.h };
  };
  const parts = runs ? runs.map((r) => unrot(r.box)) : [unrot(box)];
  if (parts.some((p) => p === null)) return runs ? { box, runs, transformed: true } : { box, transformed: true };
  const list = parts as WebBox[];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of list) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x + p.w);
    y1 = Math.max(y1, p.y + p.h);
  }
  // Centro de la unión en el marco sin girar → centro visual real (R(θ)); todo se traslada a él.
  const ux = (x0 + x1) / 2 - px, uy = (y0 + y1) / 2 - py;
  const center = apply(matrix, { x: ux, y: uy });
  const tx = center.x - ux, ty = center.y - uy;
  const out: PlacedText = { box: { x: r2(x0 + tx), y: r2(y0 + ty), w: r2(x1 - x0), h: r2(y1 - y0) }, ...(rot ? { rot } : {}), ...(n.flipX ? { flipX: true } : {}) };
  if (runs) out.runs = runs.map((r, i): WebRun => ({ text: r.text, font: r.font, box: shift(list[i]!, tx, ty) }));
  return out;
}

/**
 * Corrección vertical (px, hacia arriba) de un texto de `textBoxes` con `line-height` propio. Chrome da el área de
 * contenido (ascendente + descendente redondeados), que empieza la parte entera del medio interlineado por debajo
 * de la línea; Jav coloca la línea en `y` y el navegador centra la letra con el medio interlineado redondeado. Si
 * su parte fraccionaria es ≥ 0,5, la letra de Jav cae 1 px más abajo que en la página (medido en Chrome 158:
 * `pseudo` 14 px/20,3 se corrige; `grid` 13 px/18,85 y `formulario` 15 px/21,75 ya coinciden). Con `n` líneas la
 * caja mide (n − 1) líneas + un área de contenido. `0` sin `line-height` propio o si la caja no encaja.
 */
export function lineTopShift(h: number, lineHeight: number | null): number {
  if (lineHeight === null || !(lineHeight > 0) || !(h > 0)) return 0;
  const lines = Math.max(1, Math.round(h / lineHeight));
  const content = h - (lines - 1) * lineHeight;
  if (!(content > 0) || content >= lineHeight) return 0;
  const half = (lineHeight - content) / 2;
  return Math.round(half) - Math.floor(half);
}
