import { apply, snapRotation, type Corner, type Mat2 } from "../../../core/model/transform.ts";

/** Geometría y cursores de los tiradores de la caja de selección orientada (spec 013 · D6, D7). Puro: sin DOM ni React. */

export type { Corner };

export const CORNERS: readonly Corner[] = ["nw", "ne", "sw", "se"];

/** Lado de un tirador de redimensionado (px de pantalla) y lado de una zona de rotación. */
const HANDLE = 8;
const ZONE = 16;
/** La zona de rotación empieza a 2 px de la esquina, hacia fuera: cubre el exterior, no el tirador. */
const ZONE_GAP = 2;

/** Vector de la esquina local respecto al centro en una caja cuadrada unitaria (`nw` = (−1, −1)). */
const cornerVector = (corner: Corner) => ({ x: corner.includes("w") ? -1 : 1, y: corner.includes("n") ? -1 : 1 });

/** Ángulo en pantalla (grados, y hacia abajo, 0 = este) hacia el que apunta la esquina con la orientación `m`. */
function cornerAngle(corner: Corner, m: Mat2): number {
  const v = apply(m, cornerVector(corner));
  return (Math.atan2(v.y, v.x) * 180) / Math.PI;
}

/** Octante (0…7, pasos de 45° desde el este) más cercano a un ángulo. */
const octant = (deg: number): number => (((Math.round(deg / 45) % 8) + 8) % 8);

const RESIZE_CURSORS = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"] as const;

/**
 * Cursor de un tirador de esquina según hacia dónde apunta en pantalla. Sin transformación coincide
 * con el de siempre (`nw`/`se` → `nwse-resize`, `ne`/`sw` → `nesw-resize`).
 */
export function resizeCursor(handle: Corner, m: Mat2): (typeof RESIZE_CURSORS)[number] {
  return RESIZE_CURSORS[octant(cornerAngle(handle, m)) % 4];
}

/**
 * SVG del cursor de rotación (20 × 20, punto caliente en el centro): flecha curva blanca de 2 px con
 * contorno negro. El dibujo base abraza una esquina que apunta al este; se gira al octante pedido.
 */
function rotateSvg(deg: number): string {
  const arc = "M7 4.5Q14 10 7 15.5";
  const heads = "M10 4.1L7 4.5L7.4 7.5M10 15.9L7 15.5L7.4 12.5";
  const stroke = (color: string, width: number) =>
    `<path d='${arc}' fill='none' stroke='${color}' stroke-width='${width}' stroke-linecap='round'/>` +
    `<path d='${heads}' fill='none' stroke='${color}' stroke-width='${width}' stroke-linecap='round' stroke-linejoin='round'/>`;
  return `<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20' viewBox='0 0 20 20'><g transform='rotate(${deg} 10 10)'>${stroke("black", 4)}${stroke("white", 2)}</g></svg>`;
}

const ROTATE_CURSORS: string[] = Array.from(
  { length: 8 },
  (_, i) => `url("data:image/svg+xml,${encodeURIComponent(rotateSvg(i * 45))}") 10 10, crosshair`,
);

/** Cursor de rotación de una esquina: una de 8 variantes según hacia dónde apunta en pantalla; reserva `crosshair`. */
export function rotateCursor(corner: Corner, m: Mat2): string {
  return ROTATE_CURSORS[octant(cornerAngle(corner, m))];
}

/** Posición (left/top, px) del tirador de una esquina local dentro de una caja w × h, centrado en la esquina. */
export function handlePosition(corner: Corner, w: number, h: number): { left: number; top: number } {
  return { left: (corner.includes("e") ? w : 0) - HANDLE / 2, top: (corner.includes("s") ? h : 0) - HANDLE / 2 };
}

/** Zona de rotación de una esquina local: un cuadrado de 16 px fuera de la esquina, separado 2 px. */
export function rotateZonePosition(corner: Corner, w: number, h: number): { left: number; top: number; size: number } {
  return {
    left: corner.includes("e") ? w + ZONE_GAP : -ZONE_GAP - ZONE,
    top: corner.includes("s") ? h + ZONE_GAP : -ZONE_GAP - ZONE,
    size: ZONE,
  };
}

/** Ángulo del puntero alrededor del centro, en grados de pantalla (y hacia abajo: positivo = horario). */
export function pointerAngle(center: { x: number; y: number }, p: { x: number; y: number }): number {
  return (Math.atan2(p.y - center.y, p.x - center.x) * 180) / Math.PI;
}

/**
 * Rotación durante el arrastre: `r0 + s·(angle − angle0)`, con `s = −1` si la cadena de ancestros
 * está volteada (girar en pantalla en sentido horario es girar el nodo al revés). Redondea a 1° o,
 * con Mayús, a múltiplos de 15°; normalizado a (−180, 180].
 */
export function rotationFromDrag(r0: number, angle0: number, angle: number, flippedParent: boolean, shift: boolean): number {
  const delta = angle - angle0;
  return snapRotation(r0 + (flippedParent ? -delta : delta), shift);
}
