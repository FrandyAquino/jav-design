import type { CSSProperties } from "react";
import type { Camera } from "../../state/store.ts";

/** Fondo de la página ya resuelto (`resolveColor` + `isLight`, calculados solo cuando cambia). */
export interface Backdrop {
  background: string | undefined;
  light: boolean | null;
  gradient: boolean;
}

/** Paso de la cuadrícula de puntos en px del mundo (Pen · shader «fine-grid», `u_cell` 16). */
export const DOT_STEP = 16;

/**
 * Viñeteado del shader del diseño (`u_fade` 0,35 desde el centro, distancia en alturas del lienzo): una capa del
 * color del lienzo encima de los puntos que los apaga hasta un 35 % hacia los bordes. Fija, no sigue a la cámara.
 * Las unidades `cqh` miden el `<main>` (`.jav-canvas-main`, `container-type: size`).
 */
export const DOT_VIGNETTE = "radial-gradient(circle at 50% 50%, transparent 10cqh, color-mix(in srgb, var(--shell-canvas) 17.5%, transparent) 50cqh, color-mix(in srgb, var(--shell-canvas) 35%, transparent) 90cqh)";

/**
 * Estilo del fondo del lienzo: color o degradado de la página y cuadrícula de puntos decorativa (se repite con la
 * cámara; por debajo de 8 px no se dibuja). La rejilla de píxeles va aparte, encima del contenido.
 */
export function backdropStyle(b: Backdrop, camera: Camera, showGrid: boolean): CSSProperties {
  const grid = DOT_STEP * camera.zoom;
  const dots = showGrid && grid >= 8;
  const { background, light, gradient } = b;
  // Punto de 1 px que se difumina hasta 2 px, centrado en cada cruce de la cuadrícula.
  const dotLayer = dots ? `radial-gradient(circle, ${background ? "rgb(128 128 128 / 0.35)" : "var(--shell-dot)"} 1px, transparent 2px)` : null;
  const vignette = dotLayer && !background ? DOT_VIGNETTE : null;
  const layers = [vignette, dotLayer, gradient ? background : null].filter((l): l is string => !!l);
  const offset = (v: number) => `${v - grid / 2}px`;
  return {
    backgroundColor: background && !gradient ? background : "var(--shell-canvas)",
    backgroundImage: layers.length ? layers.join(", ") : "none",
    // Los puntos se repiten con la cuadrícula; el viñeteado y el degradado de la página cubren el lienzo entero.
    backgroundSize: [vignette ? "100% 100%" : null, dotLayer ? `${grid}px ${grid}px` : null, gradient ? "100% 100%" : null].filter(Boolean).join(", ") || undefined,
    backgroundPosition: [vignette ? "0 0" : null, dotLayer ? `${offset(camera.x)} ${offset(camera.y)}` : null, gradient ? "0 0" : null].filter(Boolean).join(", ") || undefined,
    // Fondo propio de la página: puntos neutros y etiquetas oscuras si es claro.
    ...(light ? { ["--stage-label" as string]: "rgb(20 19 26 / 0.62)", ["--stage-label-hover" as string]: "rgb(20 19 26 / 0.92)" } : {}),
  };
}
