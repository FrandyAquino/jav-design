export interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const worldEl = () => document.querySelector<HTMLElement>("[data-jav-world]");

export function nodeEl(id: string): HTMLElement | null {
  return worldEl()?.querySelector<HTMLElement>(`[data-jav-id="${CSS.escape(id)}"]`) ?? null;
}

/** Ids desde el nodo de primer nivel hasta el más profundo bajo el elemento. */
export function idPath(target: Element | null): string[] {
  const path: string[] = [];
  let el = target?.closest<HTMLElement>("[data-jav-id]") ?? null;
  while (el && !el.hasAttribute("data-jav-world")) {
    const id = el.getAttribute("data-jav-id");
    if (id) path.unshift(id);
    el = el.parentElement?.closest<HTMLElement>("[data-jav-id], [data-jav-world]") ?? null;
  }
  return path;
}

export function parentIdOf(id: string): string | null {
  const path = idPath(nodeEl(id));
  return path.length > 1 ? path[path.length - 2] : null;
}

export function rectIn(el: Element, container: DOMRect): ScreenRect {
  const r = el.getBoundingClientRect();
  return { x: r.left - container.left, y: r.top - container.top, w: r.width, h: r.height };
}
