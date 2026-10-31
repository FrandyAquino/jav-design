// Herramienta Interactuar y scroll de frames en el lienzo (spec 017 · D4–D6). La posición de scroll vive en el
// DOM (D2): aquí solo se recuerda qué frame es el «activo» (el último que recibió rueda) y dónde está el puntero.
import { pushToast } from "./toasts.ts";

/** Lo que devuelve `linkAction` (features/canvas/interactModel.ts); se repite la forma por la regla de capas. */
export type CanvasLink = { kind: "open"; url: string; label: string } | { kind: "copy"; href: string; label: string };

let active: HTMLElement | null = null;
let pointer: { x: number; y: number } | null = null;

/** Frames con scroll bajo el punto (px de pantalla), del más interno al más externo. Solo contenido del lienzo. */
export function scrollersAt(x: number, y: number): HTMLElement[] {
  // `elementsFromPoint` y no `elementFromPoint`: etiquetas, tiradores y barras del Overlay pueden estar encima.
  const hit = document.elementsFromPoint(x, y).find((el) => el.closest("[data-jav-world]"));
  const chain: HTMLElement[] = [];
  let el = hit?.closest<HTMLElement>("[data-jav-scroll]") ?? null;
  while (el) {
    chain.push(el);
    el = el.parentElement?.closest<HTMLElement>("[data-jav-scroll]") ?? null;
  }
  return chain;
}

/** Último punto del puntero sobre el lienzo: sirve de reserva para las flechas si ningún frame recibió rueda. */
export function notePointer(x: number, y: number) {
  pointer = { x, y };
}

export function setActiveScroller(el: HTMLElement | null) {
  active = el;
}

/** El frame que desplazan las flechas: el último que recibió rueda o, si no, el más interno bajo el puntero. */
export function activeScroller(): HTMLElement | null {
  // Un frame que se desmontó o dejó de hacer scroll (cambio de página, otro modo) ya no cuenta.
  if (active && (!active.isConnected || !active.hasAttribute("data-jav-scroll"))) active = null;
  if (active) return active;
  return pointer ? (scrollersAt(pointer.x, pointer.y)[0] ?? null) : null;
}

/** Desplaza el frame activo en px de contenido (solo en sus ejes). Devuelve false si no hay frame activo. */
export function scrollActiveBy(dx: number, dy: number): boolean {
  const el = activeScroller();
  if (!el) return false;
  const axis = el.dataset.javScroll;
  // El navegador recorta a [0, máx.]; instantáneo siempre (nada se anima en el lienzo).
  el.scrollTo({
    left: axis === "y" ? el.scrollLeft : el.scrollLeft + dx,
    top: axis === "x" ? el.scrollTop : el.scrollTop + dy,
    behavior: "instant",
  });
  return true;
}

/**
 * Aviso de un enlace pulsado en Interactuar (D6). El lienzo nunca navega: `https` se abre solo con «Abrir»
 * (el enlace pudo escribirlo un agente) y el resto se copia. El `href` va como texto, nunca como HTML.
 */
export function openCanvasLink(link: CanvasLink | null) {
  if (!link) return;
  if (link.kind === "open") {
    pushToast({
      message: `Enlace a «${link.label}»`,
      tip: link.url,
      tone: "info",
      group: "interact-link",
      duration: 6000,
      actions: [{ label: "Abrir", run: () => void window.open(link.url, "_blank", "noopener,noreferrer") }],
    });
    return;
  }
  pushToast({
    message: `Este enlace funciona en la exportación: «${link.label}»`,
    tip: link.href,
    tone: "info",
    group: "interact-link",
    duration: 6000,
    actions: [{ label: "Copiar enlace", run: () => void copyLink(link.href) }],
  });
}

async function copyLink(href: string) {
  try {
    await navigator.clipboard.writeText(href);
    pushToast({ message: "Enlace copiado", tone: "info", group: "interact-link", duration: 3000, actions: [] });
  } catch {
    pushToast({ message: "No se pudo copiar el enlace", tone: "info", group: "interact-link", duration: 4000, actions: [] });
  }
}
