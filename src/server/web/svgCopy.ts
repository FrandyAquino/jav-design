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
export type CleanSvgCopy = (
  copy: Element,
  o: SvgCopyLists,
  src: readonly Element[],
  localReference?: typeof svgLocalReference,
  definitions?: ReadonlySet<Element>,
) => boolean;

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
export function cleanSvgCopy(copy: Element, o: SvgCopyLists, src: readonly Element[], localReference?: typeof svgLocalReference, definitions?: ReadonlySet<Element>): boolean {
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
  const props = ["fill", "stroke", "strokeWidth", "color"] as const;
  const reading = (style: CSSStyleDeclaration, prop: string) => str((style as unknown as Record<string, unknown>)[prop]);
  const usePaint = new Map<string, string | null>();
  const scope = definitions?.size ? src[0]?.getRootNode() as Document | ShadowRoot | undefined : undefined;
  const authorSheets = scope && (scope.styleSheets?.length || scope.adoptedStyleSheets?.length ||
    ("ownerDocument" in scope && scope.ownerDocument?.styleSheets?.length));
  if (authorSheets) {
    for (const source of src) {
      if (source.localName !== "use") continue;
      const css = getComputedStyle(source);
      for (const prop of props) {
        const old = usePaint.get(prop);
        const value = reading(css, prop);
        usePaint.set(prop, old === undefined || old === value ? value : null);
      }
    }
  }
  let partial = false;
  // Visibilidad de cada original ya visto (los padres van antes que sus hijos en orden de documento).
  const shown = new Map<Element, boolean>();
  const originals = new Map<Element, Element>();
  for (let k = 0; k < src.length && k < dst.length; k++) {
    const cs = getComputedStyle(src[k]);
    const d = dst[k];
    if (localReference) originals.set(d, src[k]);
    const name = String(d.localName).toLowerCase();
    const source = src[k];
    const parent = definitions?.has(source) && source.parentElement ? getComputedStyle(source.parentElement) : null;
    // Las propiedades sin declaración en una definición se heredan del <use>, no de su original oculto.
    const inherit = (key: string, attr: string) => {
      const value = reading(cs, key);
      if (parent) {
        const original = (source as SVGElement).style?.getPropertyValue(attr) || source.getAttribute(attr);
        if (original?.trim().toLowerCase() === "currentcolor" && value === cs.color) {
          d.setAttribute(attr, "currentColor");
          return;
        }
        if (!original && value === reading(parent, key)) {
          // El valor computado no distingue un selector con el mismo valor que el padre de una herencia real.
          // Conservamos la herencia en la copia y avisamos si una instancia puede cambiar esa pintura.
          const useValue = usePaint.get(key);
          const useColor = usePaint.get("color");
          if ((useValue !== undefined && useValue !== value) ||
            ((key === "fill" || key === "stroke") && value === cs.color && useColor !== undefined && useColor !== cs.color)) partial = true;
          return;
        }
      }
      d.setAttribute(attr, value);
    };
    inherit("fill", "fill");
    inherit("stroke", "stroke");
    inherit("strokeWidth", "stroke-width");
    const opacity = str(cs.opacity);
    if (opacity !== "" && opacity !== "1") d.setAttribute("opacity", opacity);
    inherit("color", "color");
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
  const refOf = (v: string, source: Element | undefined): string | null => {
    const t = localReference && source ? localReference(source, v) : v.trim().startsWith("#") ? v.trim().slice(1) : null;
    const to = t === null ? undefined : ids[t];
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
        const embeddedImage = localReference ? /^\s*data:image\/(?:png|jpeg|gif|webp);base64,[a-z\d+/]+={0,2}$/i : /^\s*data:image\//i;
        value = refOf(value, originals.get(d)) ?? (name === "image" && embeddedImage.test(value) ? value : null);
      } else if (/url\(/i.test(value)) {
        const source = originals.get(d);
        const m = localReference && source ? /^url\(\s*["']?([^"')]+?)["']?\s*\)/i.exec(value) : null;
        const id = localReference && source ? (m ? localReference(source, m[1]!) : null) : URL_RE.exec(value)?.[1];
        const to = id ? ids[id] : undefined;
        value = to === undefined ? "none" : "url(#" + to + ")";
      }
      if (value !== null) d.setAttribute(key, value);
    }
    const kids: Node[] = [];
    for (let c = 0; c < d.childNodes.length; c++) kids.push(d.childNodes[c]);
    for (let c = 0; c < kids.length; c++) if (kids[c].nodeType !== 1) d.removeChild(kids[c]);
  }
  return partial;
}

/** La URL computada puede ser absoluta. Solo cuenta el fragmento del documento de ese elemento. */
export function svgLocalReference(el: Element, value: string): string | null {
  const raw = value.trim();
  if (!raw.includes("#") || raw.length > 4096) return null;
  try {
    const url = new URL(raw, el.baseURI);
    const own = new URL(el.ownerDocument.URL);
    const id = raw.startsWith("#") ? raw.slice(1) : url.hash.slice(1);
    url.hash = "";
    own.hash = "";
    return id && (raw.startsWith("#") || url.href === own.href) ? decodeURIComponent(id) : null;
  } catch {
    return null;
  }
}

/** Copia v2, también para una rama SVG sin su viewport. Solo resuelve dependencias del mismo árbol DOM. */
export function captureSvgCopy(el: Element, inert: XMLDocument, o: SvgCopyLists & { maxSvgElements: number }, clean: CleanSvgCopy, localReference: typeof svgLocalReference, selected: boolean): { copy: Element; partial: boolean } | null {
  const ns = "http://www.w3.org/2000/svg";
  const fragment = el.localName !== "svg";
  const graphics = el as SVGGraphicsElement;
  const owner = fragment ? graphics.ownerSVGElement : el;
  if (!owner) return null;
  const copy = fragment ? inert.createElementNS(ns, "svg") : inert.importNode(el, false);
  const sources: Element[] = fragment ? [owner] : [];
  const seen = new Set<Element>();
  const definitions = new Set<Element>();
  const allowed = new Set(o.svgElements);
  let partial = false;
  // El orden de los originales coincide con el preorden de la copia. No se visita el interior de
  // foreignObject/metadata ni se duplica texto. El límite incluye ramas de definiciones y sus referencias.
  let visited = sources.length;
  function append(source: Element, dest: Element, depth: number, inDefinition = false): boolean {
    if (++visited > o.maxSvgElements || depth >= 64) return false;
    const name = source.localName.toLowerCase();
    if (source.namespaceURI !== ns || !allowed.has(name)) {
      if (name !== "title" && name !== "desc" && name !== "metadata" && name !== "style" && name !== "script") partial = true;
      return true;
    }
    const child = source === el && !fragment ? copy : inert.importNode(source, false);
    if (child !== dest) dest.appendChild(child);
    sources.push(source);
    seen.add(source);
    const definition = inDefinition || name === "symbol" || name === "defs";
    if (definition) definitions.add(source);
    for (let k = source.firstElementChild; k; k = k.nextElementSibling) {
      if (!append(k, child, depth + 1, definition)) return false;
    }
    return true;
  }
  if (!append(el, copy, fragment ? 1 : 0)) return null;
  let defs: Element | null = null;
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
    if (["use", "linearGradient", "radialGradient", "image"].includes(from.localName)) {
      const href = from.getAttribute("href") ?? from.getAttributeNS("http://www.w3.org/1999/xlink", "href");
      const id = href && localReference(from, href);
      if (id) ids.push(id);
      else if (href && !(from.localName === "image" && /^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(href))) partial = true;
    }
    for (const paint of [css.fill, css.stroke]) {
      const match = /^url\(\s*["']?([^"')]+?)["']?\s*\)/i.exec(paint);
      const id = match && localReference(from, match[1]!);
      if (id) ids.push(id);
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
      if (!append(ref, defs, 2, true)) return null;
    }
  }
  if (clean(copy, o, sources, localReference, definitions)) partial = true;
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
