import { apply, HANDLES, snapRotation, type Corner, type Handle, type Mat2 } from "../../../core/model/transform.ts";
import type { Tool } from "../../state/store.ts";

/** Geometría y cursores de los tiradores de la caja de selección orientada (specs 013 · D6, D7 y 014 · D1). Puro: sin DOM ni React. */

export type { Corner, Handle };
/** Los 8 tiradores de redimensionado (`core/model/transform.ts`). */
export { HANDLES };
export type Side = "n" | "e" | "s" | "w";

export const CORNERS: readonly Corner[] = ["nw", "ne", "sw", "se"];
const FLOW_HANDLES: readonly Handle[] = ["e", "s", "se"];
const NONE: readonly Handle[] = [];

/** Lado de un tirador de redimensionado (px de pantalla) y lado de una zona de rotación. */
const HANDLE = 8;
const ZONE = 16;
/** La zona de rotación empieza a 2 px de la esquina, hacia fuera: cubre el exterior, no el tirador. */
const ZONE_GAP = 2;

/** Grosor de la franja de un lado. Un lado más corto que `SIDE_SHORT` (px de pantalla) la lleva por fuera; por debajo de `SIDE_MIN` no tiene. */
const SIDE = 8;
const SIDE_SHORT = 24;
const SIDE_MIN = 12;

/** Vector del tirador local respecto al centro en una caja cuadrada unitaria (`nw` = (−1, −1), `e` = (1, 0)). */
const handleVector = (h: Handle) => ({
  x: h.includes("w") ? -1 : h.includes("e") ? 1 : 0,
  y: h.includes("n") ? -1 : h.includes("s") ? 1 : 0,
});

/** Ángulo en pantalla (grados, y hacia abajo, 0 = este) hacia el que apunta el tirador con la orientación `m`. */
function handleAngle(handle: Handle, m: Mat2): number {
  const v = apply(m, handleVector(handle));
  return (Math.atan2(v.y, v.x) * 180) / Math.PI;
}

/** Octante (0…7, pasos de 45° desde el este) más cercano a un ángulo. */
const octant = (deg: number): number => (((Math.round(deg / 45) % 8) + 8) % 8);

const RESIZE_CURSORS = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"] as const;

/**
 * Cursor de un tirador (esquina o lado) según hacia dónde apunta en pantalla, por octante. Sin
 * transformación coincide con el de siempre (`nw`/`se` → `nwse-resize`, `ne`/`sw` → `nesw-resize`,
 * `n`/`s` → `ns-resize`, `e`/`w` → `ew-resize`).
 */
export function resizeCursor(handle: Handle, m: Mat2): (typeof RESIZE_CURSORS)[number] {
  return RESIZE_CURSORS[octant(handleAngle(handle, m)) % 4];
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
  return ROTATE_CURSORS[octant(handleAngle(corner, m))];
}

/** Posición (left/top, px) del tirador de una esquina local dentro de una caja w × h, centrado en la esquina. */
export function handlePosition(corner: Corner, w: number, h: number): { left: number; top: number } {
  return { left: (corner.includes("e") ? w : 0) - HANDLE / 2, top: (corner.includes("s") ? h : 0) - HANDLE / 2 };
}

/**
 * Franja invisible de un lado local dentro de una caja w × h (px de pantalla): 8 px de grosor centrada
 * en el borde, entre las esquinas (4 px libres a cada extremo, los del cuadrado). En un borde de menos de
 * 24 px (una línea de texto vista de lejos) va por fuera, con 1 px dentro, para no tapar el cuerpo; con menos
 * de 12 no cabe y es `null`.
 */
export function sideHandleRect(side: Side, w: number, h: number): { left: number; top: number; width: number; height: number } | null {
  const horizontal = side === "n" || side === "s";
  const length = horizontal ? w : h;
  if (length < SIDE_MIN) return null;
  const half = SIDE / 2;
  const inside = length < SIDE_SHORT ? 1 : half;
  const start = side === "s" ? h - inside : side === "e" ? w - inside : inside - SIDE;
  if (horizontal) return { left: half, top: start, width: w - SIDE, height: SIDE };
  return { left: start, top: half, width: SIDE, height: h - SIDE };
}

export interface HandleContext {
  /** La capa (única) es libre: raíz o hijo de un frame sin layout. */
  absolute: boolean;
  /** Interno de una instancia (`inst/hijo`). */
  internal: boolean;
  /** La capa (única) está bloqueada. */
  locked: boolean;
  /** Hay ≥ 2 capas no bloqueadas: caja común. */
  multi: boolean;
  tool: Tool | "scale";
  editingText: boolean;
}

/**
 * Qué tiradores de redimensionado/escala y si hay zonas de rotación (spec 014 · D1). Varias capas: 8
 * sobre la caja común, sin rotación. Una: bloqueada, nada; interno de instancia, solo rotación; en
 * auto layout, `e`, `s`, `se`; libre, 8. Con Escala, sin zonas de rotación; editando texto, nada.
 */
export function visibleHandles(c: HandleContext): { handles: readonly Handle[]; rotate: boolean } {
  // Con una herramienta de dibujo, empezar sobre la capa elegida dibuja: sus tiradores no roban el gesto.
  if (c.editingText || (c.tool !== "select" && c.tool !== "scale")) return { handles: NONE, rotate: false };
  const scale = c.tool === "scale";
  if (c.multi) return { handles: HANDLES, rotate: false };
  if (c.locked) return { handles: NONE, rotate: false };
  if (c.internal) return { handles: NONE, rotate: !scale };
  return { handles: c.absolute ? HANDLES : FLOW_HANDLES, rotate: !scale };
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
