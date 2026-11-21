import { useEditor } from "../../state/store.ts";

/** Measure only after canvas changes, coalescing invalidations into one animation frame.
 * The callback can request a deadline for transient highlights, without an idle polling loop.
 */
export function observeCanvas(viewport: HTMLElement, measure: () => number | void) {
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const invalidate = () => {
    if (disposed || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      clearTimeout(timer);
      bindWorld();
      const deadline = measure();
      if (deadline !== undefined) timer = setTimeout(invalidate, Math.max(1, deadline - Date.now()));
    });
  };
  let world = viewport.querySelector("[data-jav-world]");
  const resize = new ResizeObserver(invalidate);
  const observeSizes = () => {
    resize.disconnect();
    resize.observe(viewport);
    if (world) for (const child of world.children) resize.observe(child);
  };
  observeSizes();
  const mutation = new MutationObserver((records) => {
    if (records.some((r) => r.type === "childList" && r.target === world)) observeSizes();
    invalidate();
  });
  const observeWorld = () => {
    // Canvas reemplaza este hijo al cambiar de página, incluso si el mundo anterior estaba vacío.
    mutation.observe(viewport, { childList: true });
    if (world) mutation.observe(world, { subtree: true, childList: true, attributes: true, characterData: true });
  };
  const bindWorld = () => {
    const next = viewport.querySelector('[data-jav-world]');
    if (next === world) return;
    world?.removeEventListener('scroll', invalidate, { capture: true });
    mutation.disconnect();
    world = next;
    observeSizes();
    observeWorld();
    world?.addEventListener('scroll', invalidate, { capture: true, passive: true });
  };
  observeWorld();
  const unsubscribe = useEditor.subscribe((s, prev) => {
    if (s.doc !== prev.doc || s.pageId !== prev.pageId || s.camera !== prev.camera || s.patches !== prev.patches ||
      s.selection !== prev.selection || s.hover !== prev.hover || s.flash !== prev.flash ||
      s.presence !== prev.presence || s.editingText !== prev.editingText) invalidate();
  });
  viewport.addEventListener("load", invalidate, true);
  // `scroll` no burbujea: en captura, el de cualquier frame con scroll del mundo re-mide el Overlay (spec 017 · D8).
  world?.addEventListener("scroll", invalidate, { capture: true, passive: true });
  document.fonts.addEventListener("loadingdone", invalidate);
  invalidate();
  return () => {
    disposed = true;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    unsubscribe();
    mutation.disconnect();
    resize.disconnect();
    viewport.removeEventListener("load", invalidate, true);
    world?.removeEventListener("scroll", invalidate, { capture: true });
    document.fonts.removeEventListener("loadingdone", invalidate);
  };
}
