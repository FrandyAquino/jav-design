// Lista blanca de la copia de un SVG en línea (spec 025 / 066 · C2), compartida por los extractores v1
// (`extract.ts · serializeSvg`) y v2 (`snapshotHelper.ts`). Como ellos, `cleanSvgCopy` NO se ejecuta en Node: se
// inyecta con `toString()` como argumento de la función del extractor, en el mundo aislado de la página. Reglas:
// autocontenida (sin imports en tiempo de ejecución), síncrona y solo escribe en la **copia** (nunca en la página).
// Las listas llegan como opción (`core/web/webSvg.ts`, las mismas que `parseWebTree` vuelve a aplicar).

/** Listas de `core/web/webSvg.ts` (nombres locales en minúsculas). */
export interface SvgCopyLists {
  svgElements: readonly string[];
  svgAttrs: readonly string[];
}

/** Tipo de `cleanSvgCopy` para quien la recibe como argumento. */
export type CleanSvgCopy = (copy: Element, o: SvgCopyLists, src: readonly Element[]) => void;

/**
 * Primero **materializa** en la copia el estilo computado del original que lee el conversor (`svgStyle.ts`), porque
 * la limpieza quita `<style>`, `class` y `style` y sus reglas ya no aplicarían. `src` es el original en orden de
 * documento (`[svg, ...svg.querySelectorAll("*")]`) y se empareja por posición con la copia antes de quitar nada:
 * - Pintura: `fill`, `stroke`, `stroke-width`, `color`, `opacity` (si no es 1) y, en `<stop>`, `stop-color`/`stop-opacity`
 *   siempre (lo que ya hacían v1 y v2).
 * - `fill-opacity`, `stroke-opacity`, `fill-rule`, `stroke-linecap`, `stroke-linejoin` y `stroke-dasharray`: si el
 *   computado no es el inicial o la copia ya traía el atributo (así no se infla el XML de cada elemento).
 * - `display: none` → `display="none"`; si no, se quita un `display` del marcado que el CSS anulaba. En `<symbol>`
 *   no (no se pinta directamente y Chrome puede computarlo como `none`; lo decide su `use`).
 * - `visibility`: el computado si no es `visible`, si el padre no lo es (un hijo `visible` dentro de un grupo
 *   oculto) o si la copia ya traía el atributo.
 * Solo lee la página (`getComputedStyle`); escribe en la copia.
 *
 * Después deja en `copy` solo lo que usa el importador vectorial:
 * - Elementos de la lista; el resto fuera con sus hijos (`title`, `desc`, `metadata`, `text`, `foreignObject`,
 *   `script`, `style`…). Todo texto y comentario fuera.
 * - Atributos de la lista, sin espacio de nombres (`xlink:href` → `href`); `aria-*`, `data-*`, `title`, `class`,
 *   `style`, `on*`… fuera. `href` solo `#id` (o `data:image/` en `<image>`).
 * - Los `id` (texto de la página) se renombran a `j0`, `j1`… y se reescriben sus referencias (`href`, `url(#…)` en
 *   `fill`/`stroke`); una referencia a un id que no queda pasa a `none` (o se quita el `href`).
 */
export function cleanSvgCopy(copy: Element, o: SvgCopyLists, src: readonly Element[]): void {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const dstAll = copy.querySelectorAll("*");
  const dst: Element[] = [copy];
  for (let k = 0; k < dstAll.length; k++) dst.push(dstAll[k]);
  const str = (v: unknown): string => (typeof v === "string" ? v : "");
  const INITIAL: [string, string, string][] = [
    ["fillOpacity", "fill-opacity", "1"],
    ["strokeOpacity", "stroke-opacity", "1"],
    ["fillRule", "fill-rule", "nonzero"],
    ["strokeLinecap", "stroke-linecap", "butt"],
    ["strokeLinejoin", "stroke-linejoin", "miter"],
    ["strokeDasharray", "stroke-dasharray", "none"],
  ];
  // Visibilidad de cada original ya visto (los padres van antes que sus hijos en orden de documento).
  const shown = new Map<Element, boolean>();
  for (let k = 0; k < src.length && k < dst.length; k++) {
    const cs = getComputedStyle(src[k]);
    const d = dst[k];
    const name = String(d.localName).toLowerCase();
    d.setAttribute("fill", str(cs.fill));
    d.setAttribute("stroke", str(cs.stroke));
    d.setAttribute("stroke-width", str(cs.strokeWidth));
    const opacity = str(cs.opacity);
    if (opacity !== "" && opacity !== "1") d.setAttribute("opacity", opacity);
    d.setAttribute("color", str(cs.color));
    // Paradas: su color computado (una regla CSS por clase no llega a la copia).
    if (name === "stop") {
      d.setAttribute("stop-color", str(cs.stopColor));
      d.setAttribute("stop-opacity", str(cs.stopOpacity));
    }
    for (let i = 0; i < INITIAL.length; i++) {
      const v = str((cs as unknown as Record<string, unknown>)[INITIAL[i][0]]);
      if (v !== "" && (v !== INITIAL[i][2] || d.hasAttribute(INITIAL[i][1]))) d.setAttribute(INITIAL[i][1], v);
    }
    if (name !== "symbol") {
      if (str(cs.display) === "none") d.setAttribute("display", "none");
      else d.removeAttribute("display");
    }
    const vis = str(cs.visibility);
    const up = k === 0 ? null : src[k].parentElement;
    const parentShown = up ? shown.get(up) !== false : true;
    shown.set(src[k], vis !== "hidden" && vis !== "collapse");
    if (vis !== "" && (vis !== "visible" || !parentShown || d.hasAttribute("visibility"))) d.setAttribute("visibility", vis);
  }

  const okEl: Record<string, true> = Object.create(null);
  for (let k = 0; k < o.svgElements.length; k++) okEl[o.svgElements[k]] = true;
  const okAttr: Record<string, true> = Object.create(null);
  for (let k = 0; k < o.svgAttrs.length; k++) okAttr[o.svgAttrs[k]] = true;

  const all = copy.querySelectorAll("*");
  for (let k = all.length - 1; k >= 0; k--) {
    const d = all[k];
    if (d.namespaceURI !== SVG_NS || !okEl[String(d.localName).toLowerCase()]) d.remove();
  }
  const kept: Element[] = [copy];
  const rest = copy.querySelectorAll("*");
  for (let k = 0; k < rest.length; k++) kept.push(rest[k]);

  // Ids nuevos (los primeros ganan, como en el importador).
  const ids: Record<string, string> = Object.create(null);
  let next = 0;
  for (let k = 0; k < kept.length; k++) {
    const id = kept[k].getAttribute("id");
    if (id !== null && !(id in ids)) ids[id] = "j" + next++;
  }
  const refOf = (v: string): string | null => {
    const t = v.trim();
    if (t.charAt(0) !== "#") return null;
    const to = ids[t.slice(1)];
    return to === undefined ? null : "#" + to;
  };
  const URL_RE = /url\(\s*["']?[^"'#)]*#([^"')]*)["']?\s*\)/i;

  for (let k = 0; k < kept.length; k++) {
    const d = kept[k];
    const name = String(d.localName).toLowerCase();
    // Nombres calificados (`xlink:href`); se quitan todos y se vuelven a poner solo los de la lista, sin prefijo.
    const names = d.getAttributeNames();
    const pairs: [string, string][] = [];
    for (let a = 0; a < names.length; a++) {
      const q = names[a];
      const local = (q.indexOf(":") >= 0 ? q.slice(q.indexOf(":") + 1) : q).toLowerCase();
      const value = d.getAttribute(q);
      d.removeAttribute(q);
      if (value !== null && okAttr[local]) pairs.push([local === "viewbox" ? "viewBox" : local === "preserveaspectratio" ? "preserveAspectRatio" : local, value]);
    }
    let hasId = false;
    for (let a = 0; a < pairs.length; a++) {
      const key = pairs[a][0];
      let value: string | null = pairs[a][1];
      if (key === "id") {
        value = hasId || ids[value] === undefined ? null : ids[value];
        hasId = true;
      } else if (key === "href") {
        value = refOf(value) ?? (name === "image" && /^\s*data:image\//i.test(value) ? value : null);
      } else if (/url\(/i.test(value)) {
        const m = URL_RE.exec(value);
        const to = m ? ids[m[1]] : undefined;
        value = to === undefined ? "none" : "url(#" + to + ")";
      }
      if (value !== null) d.setAttribute(key, value);
    }
    const kids: Node[] = [];
    for (let c = 0; c < d.childNodes.length; c++) kids.push(d.childNodes[c]);
    for (let c = 0; c < kids.length; c++) if (kids[c].nodeType !== 1) d.removeChild(kids[c]);
  }
}

/** Copia v2, también para una rama SVG sin su viewport. Solo resuelve dependencias del mismo árbol DOM. */
export function captureSvgCopy(el: Element, inert: XMLDocument, o: SvgCopyLists & { maxSvgElements: number }, clean: CleanSvgCopy, selected: boolean): { copy: Element; partial: boolean } | null {
  const ns = "http://www.w3.org/2000/svg";
  const fragment = el.localName !== "svg";
  const graphics = el as SVGGraphicsElement;
  const owner = fragment ? graphics.ownerSVGElement : el;
  if (!owner) return null;
  const copy = fragment ? inert.createElementNS(ns, "svg") : inert.importNode(el, false);
  const sources: Element[] = fragment ? [owner] : [];
  const seen = new Set<Element>();
  const allowed = new Set(o.svgElements);
  // El orden de los originales coincide con el preorden de la copia. No se visita el interior de
  // foreignObject/metadata ni se duplica texto. El límite incluye ramas de definiciones y sus referencias.
  let visited = sources.length;
  function append(source: Element, dest: Element, depth: number): boolean {
    if (++visited > o.maxSvgElements || depth >= 64) return false;
    if (source.namespaceURI !== ns || !allowed.has(source.localName.toLowerCase())) return true;
    const child = source === el && !fragment ? copy : inert.importNode(source, false);
    if (child !== dest) dest.appendChild(child);
    sources.push(source);
    seen.add(source);
    for (let k = source.firstElementChild; k; k = k.nextElementSibling) {
      if (!append(k, child, depth + 1)) return false;
    }
    return true;
  }
  if (!append(el, copy, fragment ? 1 : 0)) return null;
  let defs: Element | null = null;
  let partial = false;
  const omitsEffects = (css: CSSStyleDeclaration) => ["clip-path", "mask-image", "marker-start", "marker-mid", "marker-end", "filter"]
    .some(key => { const value = css.getPropertyValue(key); return value !== "" && value !== "none"; });
  // La referencia a una pintura puede venir del CSS. Solo fragmentos locales, sin seguir URLs ni leer otros documentos.
  const scope = el.getRootNode() as Document | ShadowRoot;
  for (let i = fragment ? 1 : 0; i < sources.length; i++) {
    const from = sources[i]!;
    if (i !== 0 && from === owner) continue;
    const css = getComputedStyle(from);
    if (omitsEffects(css)) partial = true;
    const ids: string[] = [];
    if (["use", "linearGradient", "radialGradient"].includes(from.localName)) {
      const href = from.getAttribute("href") ?? from.getAttributeNS("http://www.w3.org/1999/xlink", "href");
      if (href?.startsWith("#")) ids.push(href.slice(1));
      else if (href) partial = true;
    }
    for (const paint of [css.fill, css.stroke]) {
      const match = /^url\(\s*["']?#([^"')]+)["']?\s*\)$/.exec(paint);
      if (match) ids.push(match[1]!);
      else if (paint.includes("url(")) partial = true;
    }
    for (const id of ids) {
      const ref = scope.getElementById(id);
      if (!ref || ref.namespaceURI !== ns || ref.contains(el) || !allowed.has(ref.localName.toLowerCase())) {
        partial = true;
        continue;
      }
      if (seen.has(ref)) continue;
      if (!defs) {
        defs = inert.createElementNS(ns, "defs");
        copy.appendChild(defs);
        sources.push(owner);
        visited++;
      }
      if (!append(ref, defs, 2)) return null;
    }
  }
  clean(copy, o, sources);
  if (fragment) {
    // getScreenCTM incluye viewBox, aspecto, grupos y transformaciones CSS. Llevarlo al origen de la caja
    // elegida evita copiar los hermanos o escalar el trazado a todo el viewport del icono.
    const matrix = graphics.getScreenCTM();
    const rect = graphics.getBoundingClientRect();
    if (!matrix || !rect.width || !rect.height || !copy.firstElementChild) return null;
    const terms = [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e - rect.left, matrix.f - rect.top];
    if (!terms.every(Number.isFinite)) return null;
    copy.firstElementChild.setAttribute("transform", "matrix(" + terms.join(" ") + ")");
    copy.setAttribute("viewBox", "0 0 " + rect.width + " " + rect.height);
  }
  // Solo al aislar la raíz SVG: en una tarjeta el conversor ya conserva la opacidad de sus contenedores.
  if (selected || fragment) {
    let opacity = fragment ? 1 : Number(getComputedStyle(el).opacity);
    let depth = 0;
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      if (++depth > 64) return null;
      const css = getComputedStyle(parent);
      opacity *= Number(css.opacity);
      if (omitsEffects(css)) partial = true;
    }
    if (opacity < 1) copy.setAttribute("opacity", String(opacity));
    else copy.removeAttribute("opacity");
  }
  return { copy, partial };
}
