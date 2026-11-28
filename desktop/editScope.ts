/** Fixed, read-only renderer query used by the native Edit menu. No user text is interpolated. */
export const NATIVE_EDIT_SCOPE = `(() => {
  const active = document.activeElement;
  if (active && (active.isContentEditable || ["INPUT", "TEXTAREA"].includes(active.tagName))) return "text";
  const foreground = [...document.querySelectorAll('[data-jav-home], [aria-modal="true"], dialog[open]')].some(element =>
    element.getClientRects().length > 0 && !element.closest('[inert], [aria-hidden="true"]') && element.getAttribute('data-state') !== 'closed');
  return foreground ? "blocked" : "document";
})()`;
