/** Las capas visibles de interfaz poseen el teclado antes que un modo del canvas montado detrás. */
export function hasForegroundLayer(): boolean {
  return [...document.querySelectorAll<HTMLElement>('[role="menu"], [role="dialog"], [role="alertdialog"], [aria-modal="true"]')]
    .some(element => element.dataset.state !== "closed" && !element.closest('[hidden], [inert], [aria-hidden="true"]') && element.getClientRects().length > 0);
}

export function isEditableTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}
