/** Intento de crear documento, independiente de que el menú de la cabecera esté montado. */
let open = false;
let opener: HTMLElement | null = null;
const listeners = new Set<() => void>();
export const newDocumentIsOpen = () => open;
export function subscribeNewDocument(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function openNewDocument(from?: HTMLElement | null) {
  opener = from ?? document.querySelector<HTMLElement>('[data-jav-header-actions]') ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  open = true;
  listeners.forEach(listener => listener());
}
export function closeNewDocument() {
  open = false;
  listeners.forEach(listener => listener());
}
export function restoreNewDocumentFocus() { if (opener?.isConnected) opener.focus(); }
