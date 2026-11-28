import { clipsChildren, filterExtent, fontFamilies, grow, outlineExtent, SAFETY, shadowExtent, union, type PaintBounds, type WorldBox } from "./cullModel.ts";

/**
 * Caja de pintura de una raíz montada (Sprint 7 · requisito 8): unión de las cajas visuales de sus elementos
 * (`getBoundingClientRect`, ya con giros y volteos), cada una ampliada por lo que pinta fuera (sombras, contornos,
 * filtros, tinta del texto, trazos SVG). Bajo un elemento que recorta no se baja: nada de dentro pinta fuera.
 * Una lectura por elemento, una vez por cambio de la raíz; nunca en cada frame de pan.
 */
export interface Measured {
  bounds: PaintBounds;
  /** Caja de layout del elemento raíz, sin efectos: la de `getBoundingClientRect`. */
  box: WorldBox | null;
  families: Set<string>;
  keep: boolean;
  /**
   * Hay imágenes cargando: su tamaño intrínseco aún puede mover el layout de un hug. La medida no vale para
   * desmontar; quien mide la repite más tarde.
   */
  pending: boolean;
}

export function measureRoot(rootEl: HTMLElement, worldRect: DOMRect, zoom: number): Measured {
  const z = zoom > 0 ? zoom : 1;
  const toWorld = (r: DOMRect, m: number): WorldBox => grow({ x: (r.left - worldRect.left) / z, y: (r.top - worldRect.top) / z, w: r.width / z, h: r.height / z }, m);
  const families = new Set<string>();
  let box: WorldBox | null = null;
  // El recorte limita la pintura, pero no elimina el estado de scroll de sus descendientes.
  let keep = rootEl.hasAttribute("data-jav-scroll") || rootEl.querySelector("[data-jav-scroll]") !== null;
  let unknown = false;
  let pending = false;
  for (const img of rootEl.querySelectorAll("img")) if (!img.complete) pending = true;
  const rootRect = rootEl.getBoundingClientRect();
  const layoutBox = rootRect.width || rootRect.height ? toWorld(rootRect, 0) : null;
  const stack: Element[] = [rootEl];
  while (stack.length) {
    const el = stack.pop()!;
    if (el instanceof SVGElement) {
      if (el.tagName.toLowerCase() === "svg") {
        // Trazos: la caja de un trazado no incluye su grosor; el `<svg>` puede pintar fuera de su caja.
        const r = el.getBoundingClientRect();
        if (r.width || r.height) box = union(box, toWorld(r, SAFETY));
        for (const p of el.querySelectorAll<SVGGraphicsElement>("path, line, polyline, polygon, circle, ellipse, rect")) {
          if (p.hasAttribute("data-jav-hit")) continue;
          const pr = p.getBoundingClientRect();
          const sw = Number.parseFloat(p.getAttribute("stroke-width") ?? "0") || 0;
          box = union(box, toWorld(pr, sw + SAFETY));
        }
      }
      continue;
    }
    if (!(el instanceof HTMLElement)) continue;
    const st = el.style;
    if (st.display === "none") continue;
    if (el.hasAttribute("data-jav-scroll")) keep = true;
    let m = SAFETY;
    const shadow = shadowExtent(st.boxShadow);
    const filter = filterExtent(st.filter);
    const outline = outlineExtent(st.outlineWidth, st.outlineOffset, st.outlineStyle);
    if (!Number.isFinite(shadow) || !Number.isFinite(filter) || !Number.isFinite(outline)) unknown = true;
    else m += shadow + filter + outline;
    if (el.getAttribute("data-jav-type") === "text") {
      // Tinta de glifos (acentos, cursivas) fuera de la caja de línea: un cuerpo de letra entero.
      m += Number.parseFloat(st.fontSize) || 16;
      if (st.fontFamily) for (const f of fontFamilies(st.fontFamily)) families.add(f);
    }
    const r = el.getBoundingClientRect();
    if (r.width > 0 || r.height > 0 || m > SAFETY) box = union(box, toWorld(r, m));
    if (clipsChildren(st.getPropertyValue("overflow"), st.overflowX, st.overflowY)) {
      if (el.hasAttribute("data-jav-scroll")) keep = true;
      continue;
    }
    for (let c = el.lastElementChild; c; c = c.previousElementSibling) stack.push(c);
  }
  // Algo que no se sabe acotar: sin caja, la raíz se queda montada.
  if (unknown) return { bounds: { x: -Infinity, y: -Infinity, w: Infinity, h: Infinity }, box: layoutBox, families, keep: true, pending };
  return { bounds: box ?? "empty", box: layoutBox, families, keep, pending };
}
