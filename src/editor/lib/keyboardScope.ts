/** Las capas visibles de interfaz poseen el teclado antes que un modo del canvas montado detrás. */
export function hasForegroundLayer(): boolean {
  return [...document.querySelectorAll<HTMLElement>('[role="menu"], [role="dialog"], [role="alertdialog"], [aria-modal="true"]')]
    .some(element => element.dataset.state !== "closed" && !element.closest('[hidden], [inert], [aria-hidden="true"]') && element.getClientRects().length > 0);
}

export function isEditableTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}

/**
 * ¿La tecla es de lo que tiene el foco y no de un atajo? Campos (también de solo lectura), contenteditable, las zonas
 * de texto que se leen y copian (el chat, `[data-text-region]`) y el código en el canvas (`[data-jav-code-runtime]`).
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  // Sin `instanceof`: vale también fuera del DOM (pruebas) y para nodos de otra ventana.
  const el = target as (Element & Partial<HTMLElement>) | null;
  if (el?.nodeType !== 1) return false;
  if (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) return true;
  return !!el.closest("[data-text-region], [data-jav-code-runtime]");
}

/** Plataforma con la que se resuelven las teclas del registro en este navegador. */
export function keyPlatform(): "mac" | "windows" | "linux" {
  const p = typeof navigator === "undefined" ? "" : navigator.platform || navigator.userAgent;
  return /Mac|iPhone|iPad/.test(p) ? "mac" : /Win/.test(p) ? "windows" : "linux";
}
