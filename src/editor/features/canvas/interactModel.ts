// Herramienta Interactuar (spec 017 · D4, D6). Puro: qué hace un enlace, si un punto cae en la barra de scroll
// nativa de un frame, cuándo un arrastre es un clic y cuánto desplazan las flechas.
import { isSafeHref } from "../../../core/model/safe.ts";

/** Un clic no se mueve más que esto (px de pantalla); por encima, es un arrastre del lienzo. */
export const CLICK_SLOP = 3;

/** Px de contenido que desplaza una flecha; con Mayús, `ARROW_BIG_PX`. */
export const ARROW_PX = 40;
export const ARROW_BIG_PX = 400;

const OPEN_LABEL_MAX = 40;
const COPY_LABEL_MAX = 60;

export type LinkAction =
  /** `https:`: se ofrece abrirlo en el navegador del sistema (siempre con un segundo clic). */
  | { kind: "open"; url: string; label: string }
  /** Ancla, ruta, `mailto:`, `tel:` (y `http:`): solo funcionan en la exportación; se ofrece copiarlos. */
  | { kind: "copy"; href: string; label: string };

/** Recorta a `max` caracteres con «…» al final. */
export function truncateLabel(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/**
 * Qué hacer con el `href` de un nodo al pulsarlo en Interactuar. Se revalida (es dato del documento, pudo
 * escribirlo un agente): fuera de la lista blanca de `isSafeHref` (`javascript:`, `data:`, `//host`…) → null.
 * Solo `https:` se abre, y nunca sin que la persona pulse «Abrir» (D6).
 */
export function linkAction(href: unknown): LinkAction | null {
  if (!isSafeHref(href)) return null;
  if (/^https:/i.test(href)) {
    let url: URL;
    try {
      url = new URL(href);
    } catch {
      return null;
    }
    if (url.protocol !== "https:" || !url.host) return null;
    const path = url.pathname === "/" ? "" : url.pathname;
    return { kind: "open", url: url.href, label: truncateLabel(url.host + path, OPEN_LABEL_MAX) };
  }
  return { kind: "copy", href, label: truncateLabel(href, COPY_LABEL_MAX) };
}

/**
 * ¿Cae `point` (px de pantalla) sobre una barra de scroll nativa del elemento? `rect` es su caja en pantalla
 * (`getBoundingClientRect`, ya con zoom) y `client` su área útil en px de contenido (`clientLeft/Top/Width/Height`):
 * lo que queda fuera de ella dentro de la caja es barra (o borde). Frames girados: se mide sobre la AABB.
 */
export function onScrollbar(
  rect: { left: number; top: number; width: number; height: number },
  client: { left?: number; top?: number; width: number; height: number },
  zoom: number,
  point: { x: number; y: number },
): boolean {
  const z = zoom > 0 ? zoom : 1;
  const x = (point.x - rect.left) / z;
  const y = (point.y - rect.top) / z;
  if (x < 0 || y < 0 || x > rect.width / z || y > rect.height / z) return false;
  return x >= (client.left ?? 0) + client.width || y >= (client.top ?? 0) + client.height;
}

/** ¿El puntero volvió sin moverse más de `CLICK_SLOP` px de pantalla? */
export function isClick(start: { x: number; y: number }, end: { x: number; y: number }): boolean {
  return Math.hypot(end.x - start.x, end.y - start.y) <= CLICK_SLOP;
}

/** Desplazamiento (px de contenido) de una flecha en Interactuar, o null si la tecla no es una flecha. */
export function arrowScroll(key: string, shift: boolean): { dx: number; dy: number } | null {
  const step = shift ? ARROW_BIG_PX : ARROW_PX;
  switch (key) {
    case "ArrowUp":
      return { dx: 0, dy: -step };
    case "ArrowDown":
      return { dx: 0, dy: step };
    case "ArrowLeft":
      return { dx: -step, dy: 0 };
    case "ArrowRight":
      return { dx: step, dy: 0 };
    default:
      return null;
  }
}
