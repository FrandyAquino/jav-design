import { MAX_DIAGNOSTIC_NODES } from "../../core/agents/canvasChanges.ts";
import type { FrameObservation } from "../../core/agents/diagnosticEvents.ts";
import type { TreeIndex } from "../../core/model/treeIndex.ts";

const selectors = { canvas: '[aria-label="Canvas de diseño"]', world: '[data-jav-world]' };

function intersects(element: Element, viewport: Element): boolean {
  const box = element.getBoundingClientRect(), limits = viewport.getBoundingClientRect();
  let left = Math.max(box.left, limits.left, 0), right = Math.min(box.right, limits.right, innerWidth);
  let top = Math.max(box.top, limits.top, 0), bottom = Math.min(box.bottom, limits.bottom, innerHeight);
  for (let parent: Element | null = element; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (style.visibility !== "visible" || style.display === "none" || Number(style.opacity) === 0) return false;
    if (parent !== element && parent !== viewport) {
      const clip = parent.getBoundingClientRect();
      if (style.overflowX !== "visible") { left = Math.max(left, clip.left); right = Math.min(right, clip.right); }
      if (style.overflowY !== "visible") { top = Math.max(top, clip.top); bottom = Math.min(bottom, clip.bottom); }
    }
    if (parent === viewport) break;
  }
  return right > left && bottom > top;
}

function canvas() {
  const viewport = document.querySelector(selectors.canvas);
  const world = viewport?.querySelector(selectors.world);
  return viewport && world ? { viewport, world } : null;
}

function find(world: Element, id: string) {
  return world.querySelector(`[data-jav-id="${CSS.escape(id)}"]`);
}

/** La muestra anterior vive durante la comprobación. Al informe solo llegan estados y tiempos. */
export function prepareDiagnosticFrame(ids: string[], previous: TreeIndex, updated: TreeIndex, backgroundChanged: boolean) {
  const view = canvas();
  if (!view || !Array.isArray(ids) || ids.length > MAX_DIAGNOSTIC_NODES ||
      !ids.every(id => typeof id === "string" && id.length <= 256)) return;
  const before = ids.map(id => {
    const element = find(view.world, id);
    const from = previous.owner(id), to = updated.owner(id);
    return { id, element, parent: element?.parentElement, existed: !!from, survives: !!to,
      moved: !!from && !!to && from !== to, visible: !!element && intersects(element, view.viewport) };
  });
  const background = backgroundChanged ? getComputedStyle(view.viewport).backgroundColor : undefined;
  const changed = new Set<Element>();
  let schedule: (() => void) | undefined;
  // Atributos editoriales/controles ajenos a la pintura no prueban un cambio del lienzo.
  const paintAttributes = ["style", "class", "src", "d", "fill", "stroke", "stroke-width", "opacity", "transform", "href", "viewBox", "width", "height"];
  const observer = new MutationObserver(records => {
    for (const { target } of records) {
      const node = target.nodeType === Node.ELEMENT_NODE ? target as Element : target.parentElement;
      const layer = node?.closest("[data-jav-id]");
      if (layer && changed.size < MAX_DIAGNOSTIC_NODES) changed.add(layer);
    }
    schedule?.();
  });
  observer.observe(view.world, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: paintAttributes });

  const start = (current: () => FrameObservation | undefined, done: (status: FrameObservation) => void) => {
    let frame: number | undefined, timer: ReturnType<typeof setTimeout>;
    let visible = backgroundChanged || before.some(node => node.visible);
    const finish = (status: FrameObservation) => {
      observer.disconnect();
      schedule = undefined;
      if (frame !== undefined) cancelAnimationFrame(frame);
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      done(status);
    };
    const onVisibility = () => { if (document.visibilityState !== "visible") finish("hidden"); };
    const check = () => {
      frame = undefined;
      const state = current();
      if (state) { finish(state); return; }
      if (document.visibilityState !== "visible") { finish("hidden"); return; }
      if (!view.world.isConnected) { finish("superseded"); return; }
      if (background !== undefined && intersects(view.viewport, view.viewport) && getComputedStyle(view.viewport).backgroundColor !== background) {
        finish("observed");
        return;
      }
      for (const old of before) {
        const next = find(view.world, old.id);
        const shown = !!next && intersects(next, view.viewport);
        visible ||= shown;
        const inserted = shown && !old.existed && old.survives;
        const removed = old.visible && !old.survives && !next;
        const repainted = !!next && next === old.element && changed.has(next) && (shown || old.visible);
        const moved = old.moved && (old.visible || shown) && (next !== old.element || next?.parentElement !== old.parent);
        if (inserted || removed || moved || repainted) {
          finish("observed");
          return;
        }
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    timer = setTimeout(() => finish(current() ?? (document.visibilityState !== "visible" ? "hidden" : visible ? "unobserved" : "outside-view")), 650);
    schedule = () => {
      if (frame === undefined) frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(check);
      });
    };
    schedule();
  };
  return { start, dispose: () => observer.disconnect() };
}
