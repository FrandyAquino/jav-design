import type { CSSProperties } from "react";
import type { Camera } from "../../state/store.ts";

/** Fondo de la página ya resuelto (`resolveColor` + `isLight`, calculados solo cuando cambia). */
export interface Backdrop {
  background: string | undefined;
  light: boolean | null;
  gradient: boolean;
}

/** Paso de la cuadrícula de puntos en px del mundo. */
const DOT_STEP = 24;

/**
 * Estilo del fondo del lienzo: color o degradado de la página y cuadrícula de puntos decorativa (se repite con la
 * cámara; por debajo de 8 px no se dibuja). La rejilla de píxeles va aparte, encima del contenido.
 */
export function backdropStyle(b: Backdrop, camera: Camera, showGrid: boolean): CSSProperties {
  const grid = DOT_STEP * camera.zoom;
  const dots = showGrid && grid >= 8;
  const { background, light, gradient } = b;
  const dotLayer = dots ? `radial-gradient(${background ? "rgb(128 128 128 / 0.35)" : "var(--color-stage-dot)"} 1px, transparent 1px)` : null;
  const layers = [dotLayer, gradient ? background : null].filter((l): l is string => !!l);
  return {
    backgroundColor: background && !gradient ? background : "var(--color-stage)",
    backgroundImage: layers.length ? layers.join(", ") : "none",
    // Los puntos se repiten con la cuadrícula; el degradado de la página cubre el lienzo entero.
    backgroundSize: [dotLayer ? `${grid}px ${grid}px` : null, gradient ? "100% 100%" : null].filter(Boolean).join(", ") || undefined,
    backgroundPosition: [dotLayer ? `${camera.x}px ${camera.y}px` : null, gradient ? "0 0" : null].filter(Boolean).join(", ") || undefined,
    // Fondo propio de la página: puntos neutros y etiquetas oscuras si es claro.
    ...(light ? { ["--stage-label" as string]: "rgb(20 19 26 / 0.62)", ["--stage-label-hover" as string]: "rgb(20 19 26 / 0.92)" } : {}),
  };
}
