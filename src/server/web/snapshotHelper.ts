// Ayudante del extractor v2 (spec 066 · D2.1, D2.3, C5). Como `extract.ts`, estas funciones NO se ejecutan en Node:
// se inyectan con `fn.toString()` en el mundo aislado (`Page.createIsolatedWorld`), donde la página no puede
// sustituir `getComputedStyle`, `XMLSerializer` ni prototipos. Reglas:
// - Autocontenidas: sin imports en tiempo de ejecución ni nada de fuera de su cuerpo (solo tipos).
// - Síncronas: una llamada atómica; la página no intercala código a mitad.
// - **Nunca mutan la página**: nada de `scrollTo`, `loading`, `setAttribute` ni ningún setter sobre nodos de la
//   página. Solo leen. El SVG se serializa sobre una **copia** importada en un documento inerte (sin contexto de
//   navegación: no carga recursos ni ejecuta nada), y es la copia la que recibe los estilos computados.
// El resultado vuelve como cadena JSON y el servidor la trata como dato hostil (el worker la valida).
import { WEB_LIMITS } from "../../core/web/webTree.ts";
import { WEB_SVG_ATTRS, WEB_SVG_ELEMENTS } from "../../core/web/webSvg.ts";
import { SNAPSHOT_LIMITS } from "../../core/web/snapshot/snapshotTypes.ts";
import { FONT_CAPTURE_LIMITS } from "./fonts.ts";
import { type CleanSvgCopy, cleanSvgCopy, captureSvgCopy, svgLocalReference } from "./svgCopy.ts";

/** Topes del ayudante. Los de `@font-face` son los de 025 (`FONT_CAPTURE_LIMITS`), los de SVG los de v1. */
export interface SnapshotHelperOptions {
  /** `backendNodeId` de cada argumento SVG, en el orden en que llegan los nodos. */
  svg: number[];
  selectedRoot?: number;
  /** `backendNodeId` de cada argumento de la capa superior, después de los SVG. */
  top: number[];
  /** `backendNodeId` de cada `<select>` del plan (desplegables), después de la capa superior (C2). */
  select: number[];
  maxSvgChars: number;
  /** Elementos por SVG (cada uno cuesta un `getComputedStyle`); más → el SVG se omite. */
  maxSvgElements: number;
  /** Caracteres de XML entre todos los SVG (deja sitio a las fuentes dentro de `maxHelperChars`). */
  maxSvgTotalChars: number;
  maxFaceRules: number;
  maxFaceChars: number;
  /** Hojas y reglas anidadas (`@media`, `@supports`, `@layer`) que se recorren buscando `@font-face`. */
  maxSheets: number;
  maxRulesScanned: number;
  maxColorChars: number;
  /** Lista blanca de la copia del SVG (`core/web/webSvg.ts`, C2): nombres locales en minúsculas. */
  svgElements: readonly string[];
  svgAttrs: readonly string[];
  /** Descendientes de la opción elegida que se miran por estilo propio; más → protegida (C2). */
  maxOptionElements: number;
  /** Caracteres de la etiqueta de un desplegable (`WEB_LIMITS.maxText`). */
  maxLabelChars: number;
  /**
   * `true` si `top` salió de `findTopLayer` (la capa superior real, ya enumerada): se repite en la salida para que el
   * decodificador sepa que la lista es completa (hasta el tope) y no solo la respuesta a su plan.
   */
  topKnown: boolean;
}

/** Forma del JSON que devuelve `snapshotHelper` (dato hostil para quien lo lea: lo valida el worker). */
export interface SnapshotHelperOutput {
  v: 1;
  /** SVG en línea serializados; un objetivo sin entrada no se pudo serializar (tope, nodo ausente o no SVG). */
  svg: { id: number; xml: string; w: number; h: number; x?: number; y?: number; partial?: true }[];
  /** Objetivos de la capa superior que están en ella (`:modal` / `:popover-open`), sea cual sea su `position`. */
  top: number[];
  /** Color computado de `::backdrop` de cada objetivo que está en la capa superior (`:modal` / `:popover-open`). */
  backdrop: { id: number; color: string }[];
  /** Reglas `@font-face` legibles de la página (mismos topes que v1). */
  faces: { css: string; base: string }[];
  /** Objetivos que no se pudieron leer (ausentes o con error al leerlos). */
  missing: number;
  /**
   * Etiqueta de cada desplegable pedido, por su `backendNodeId` (C2). El snapshot no trae el estilo de las opciones
   * de una lista desplegable (no tienen layout), así que aquí se leen **en la misma llamada** la opción elegida, su
   * estilo efectivo (el del select, el suyo, el heredado de un `<optgroup>` y el de sus descendientes) y su texto.
   * `secret: true` → `text` es `""` o un carácter que solo dice que había texto (nunca el contenido). Un objetivo que
   * no se pudo leer no tiene entrada (el decodificador lo enmascara).
   */
  select: { id: number; text: string; secret: boolean }[];
  /** Copia de `SnapshotHelperOptions.topKnown`: `top` es la capa superior enumerada, no solo la del plan. */
  topKnown: boolean;
}

export function snapshotHelperOptions(plan: { svg: readonly number[]; topLayer: readonly number[]; select?: readonly number[] }, topKnown = false): SnapshotHelperOptions {
  return {
    svg: [...plan.svg],
    top: [...plan.topLayer],
    select: [...(plan.select ?? [])],
    maxSvgChars: WEB_LIMITS.maxSvgChars,
    maxSvgElements: 5000,
    // Margen de 64 KB para la envoltura JSON y los colores.
    maxSvgTotalChars: SNAPSHOT_LIMITS.maxHelperChars - FONT_CAPTURE_LIMITS.maxPageRuleChars - 64 * 1024,
    maxFaceRules: FONT_CAPTURE_LIMITS.maxPageRules,
    maxFaceChars: FONT_CAPTURE_LIMITS.maxPageRuleChars,
    maxSheets: 500,
    maxRulesScanned: 20_000,
    maxColorChars: 64,
    svgElements: WEB_SVG_ELEMENTS,
    svgAttrs: WEB_SVG_ATTRS,
    maxOptionElements: 64,
    maxLabelChars: WEB_LIMITS.maxText,
    topKnown,
  };
}

/** Elementos que `findTopLayer` recorre como mucho (el sondeo ya acota la página a `maxElements`). */
export const TOP_LAYER_SCAN = 100_000;

// `tsx`/esbuild con `keepNames` mete llamadas a `__name(fn, "x")` en el cuerpo de las funciones: en la página no
// existe, así que se define antes (no hace nada). Igual que `extract.ts`.
const PRELUDE = "var __name = function (f) { return f; };";

/** Expresión del sondeo (D2.1) para `Runtime.evaluate`: `[todos, comparables]` (`countElements`), cada uno ≤ `max + 1`. */
export function countExpression(max: number): string {
  return `(function () { ${PRELUDE} return (${countElements.toString()})(${JSON.stringify(Math.max(0, Math.floor(max)))}); })()`;
}

/** Declaración para `Runtime.callFunctionOn`: `(opciones, ...nodos) → JSON`. */
export function helperDeclaration(): string {
  return `function () { ${PRELUDE} var a = Array.prototype.slice.call(arguments); return (${snapshotHelper.toString()})(a[0], a.slice(1), (${cleanSvgCopy.toString()}), (${captureSvgCopy.toString()}), (${svgLocalReference.toString()})); }`;
}

/** Declaración para `Runtime.callFunctionOn`: `(max, maxScan) → Element[]` (sin `returnByValue`; ver `findTopLayer`). */
export function topLayerDeclaration(): string {
  return `function (max, maxScan) { ${PRELUDE} return (${findTopLayer.toString()})(max, maxScan); }`;
}

/** Declaración para `Runtime.callFunctionOn`: `(selector) → Element | null` (sin `returnByValue`). */
export function selectorDeclaration(): string {
  return `function (selector) { ${PRELUDE} return (${findSelector.toString()})(selector); }`;
}

/**
 * Sondeo (D2.1): `[todos, comparables]`, cada cuenta como mucho `max + 1`. Pila de cursores (hermano siguiente,
 * hijos), acotada por la profundidad, sin recursión.
 * - `todos`: los elementos del documento, también dentro de las raíces de sombra **abiertas** (las cerradas y las
 *   del agente de usuario no se ven desde aquí; el snapshot sí las trae, por eso el tope de nodos del lector es
 *   holgado). Es lo que cuesta el snapshot: decide el tope de seguridad (`tooManyElements`).
 * - `comparables`: lo que recorrería v1 (`extract.ts · visit`): desde `<body>`, sin `head`/`script`/`style`/
 *   `template`/`noscript`/… (ni su contenido), sin entrar en hojas (`svg`, `img`, campos, `iframe`…) ni en sombras.
 *   Solo mira etiquetas (nada de `getComputedStyle`: los ocultos sí cuentan). Decide el corte `preferV1` de `auto`,
 *   que se compara con `WEB_LIMITS.maxVisited` de v1.
 */
export function countElements(max: number): [number, number] {
  const root = document.documentElement;
  if (!root) return [0, 0];
  const stack: Element[] = [root];
  let n = 0;
  while (stack.length > 0) {
    const el = stack.pop() as Element;
    n++;
    if (n > max) break;
    const next = el.nextElementSibling;
    if (next && el !== root) stack.push(next);
    const shadow = el.shadowRoot;
    const shadowFirst = shadow ? shadow.firstElementChild : null;
    if (shadowFirst) stack.push(shadowFirst);
    const first = el.firstElementChild;
    if (first) stack.push(first);
  }
  // Mismas listas que `extract.ts` (SKIP, y las hojas que v1 no recorre por dentro).
  const skip: Record<string, true> = { script: true, style: true, template: true, noscript: true, head: true, meta: true, link: true, title: true, base: true };
  const leaf: Record<string, true> = { svg: true, img: true, iframe: true, video: true, canvas: true, embed: true, object: true, input: true, textarea: true, select: true, button: true };
  const body = document.body;
  let m = 0;
  const walk: Element[] = body ? [body] : [];
  while (walk.length > 0) {
    const el = walk.pop() as Element;
    const next = el.nextElementSibling;
    if (next && el !== body) walk.push(next);
    const tag = String(el.localName || "").toLowerCase();
    if (skip[tag]) continue;
    m++;
    if (m > max) break;
    if (leaf[tag]) continue;
    const first = el.firstElementChild;
    if (first) walk.push(first);
  }
  return [n, m];
}

/** Primer elemento del selector (como `extract.ts`: sin atravesar sombras) o null si no hay o no es válido. */
export function findSelector(selector: string): Element | null {
  if (typeof selector !== "string") return null;
  try {
    return document.querySelector(selector);
  } catch {
    return null;
  }
}

/**
 * Capa superior real (spec 066 · D2.3): los elementos `:modal` / `:popover-open` del documento y de las sombras
 * **abiertas**, en orden de documento, como mucho `max` (el tope cuenta solo elementos que de verdad están en la capa
 * superior; las hojas, p. ej. un `<button popover>`, también). Se pide ANTES de componer el árbol definitivo: así ningún
 * recorte de sus ancestros DOM los poda ni les presta geometría. Una sombra cerrada no se ve desde aquí (el
 * decodificador conserva ahí la heurística de `position: fixed`). Recorrer más de `maxScan` elementos o un error
 * cortan la búsqueda con lo encontrado. Solo lee.
 */
export function findTopLayer(max: number, maxScan: number): Element[] {
  const found: Element[] = [];
  const root = document.documentElement;
  if (!root || !(max > 0)) return found;
  const walk: Element[] = [root];
  let seen = 0;
  try {
    while (walk.length > 0 && found.length < max && ++seen <= maxScan) {
      const el = walk.pop() as Element;
      const next = el.nextElementSibling;
      if (next && el !== root) walk.push(next);
      const shadow = el.shadowRoot;
      const shadowFirst = shadow ? shadow.firstElementChild : null;
      if (shadowFirst) walk.push(shadowFirst);
      const first = el.firstElementChild;
      if (first) walk.push(first);
      let top = false;
      for (const sel of [":modal", ":popover-open"]) {
        try {
          if (el.matches(sel)) top = true;
        } catch {
          /* pseudo-clase no soportada por este motor */
        }
      }
      if (top) found.push(el);
    }
  } catch {
    /* lo encontrado hasta aquí */
  }
  return found;
}

/**
 * Ayudante (D2.3). `nodes` llega en el orden de `o.svg`, después `o.top` y después `o.select`; un hueco (`null`) es un objetivo que el
 * servidor no pudo resolver. Cada resultado va con su `backendNodeId`: nunca se empareja por orden fuera de aquí.
 */
export function snapshotHelper(o: SnapshotHelperOptions, nodes: unknown[], clean: CleanSvgCopy, capture: typeof captureSvgCopy, localReference: typeof svgLocalReference): string {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const out: SnapshotHelperOutput = { v: 1, svg: [], top: [], backdrop: [], faces: [], missing: 0, select: [], topKnown: o.topKnown === true };
  const r2 = (n: number) => (Number.isFinite(n) ? Math.round(Math.max(0, Math.min(100000, n)) * 100) / 100 : 0);
  const isElement = (v: unknown): v is Element => typeof v === "object" && v !== null && (v as Node).nodeType === 1;

  // ── SVG en línea, serializados sobre una copia inerte ─────────────────────────────────────────────
  let svgChars = 0;
  // Documento sin contexto de navegación: lo importado aquí no carga imágenes ni ejecuta scripts.
  let inert: XMLDocument | null = null;
  for (let i = 0; i < o.svg.length; i++) {
    const id = o.svg[i];
    const el = nodes[i];
    if (!isElement(el) || el.namespaceURI !== SVG_NS) {
      out.missing++;
      continue;
    }
    try {
      if (!inert) inert = document.implementation.createDocument(SVG_NS, null, null);
      const scoped = capture(el, inert, o, clean, localReference, id === o.selectedRoot);
      if (!scoped) continue;
      const { copy, partial } = scoped;
      // Tamaño de la caja CSS sin transformar (no `getBoundingClientRect`, que es la caja girada).
      const cs = getComputedStyle(el);
      let w = parseFloat(cs.width);
      let h = parseFloat(cs.height);
      if (el.localName !== "svg" || !Number.isFinite(w) || !Number.isFinite(h)) {
        const r = el.getBoundingClientRect();
        w = r.width;
        h = r.height;
      }
      w = r2(w);
      h = r2(h);
      copy.setAttribute("width", String(w));
      copy.setAttribute("height", String(h));
      if (!copy.getAttribute("xmlns")) copy.setAttribute("xmlns", SVG_NS);
      const xml = new XMLSerializer().serializeToString(copy);
      if (xml.length > o.maxSvgChars || svgChars + xml.length > o.maxSvgTotalChars) continue;
      svgChars += xml.length;
      if (el.localName === "svg") out.svg.push({ id, xml, w, h, ...(partial ? { partial: true } : {}) });
      else {
        const rect = el.getBoundingClientRect();
        out.svg.push({ id, xml, w, h, ...(partial ? { partial: true } : {}), x: Math.round((rect.left + window.scrollX) * 100) / 100, y: Math.round((rect.top + window.scrollY) * 100) / 100 });
      }
    } catch {
      out.missing++;
    }
  }

  // ── Color de `::backdrop` de los elementos de la capa superior ───────────────────────────────────
  for (let i = 0; i < o.top.length; i++) {
    const id = o.top[i];
    const el = nodes[o.svg.length + i];
    if (!isElement(el)) {
      out.missing++;
      continue;
    }
    try {
      let top = false;
      for (const sel of [":modal", ":popover-open"]) {
        try {
          if (el.matches(sel)) top = true;
        } catch {
          /* pseudo-clase no soportada por este motor */
        }
      }
      if (!top) continue;
      out.top.push(id);
      const color = getComputedStyle(el, "::backdrop").backgroundColor;
      if (typeof color === "string" && color.length > 0 && color.length <= o.maxColorChars) out.backdrop.push({ id, color });
    } catch {
      out.missing++;
    }
  }

  // ── Etiqueta de cada desplegable pedido (C2) ─────────────────────────────────────────────────────────────
  // Selección, estilo efectivo y texto en esta misma llamada síncrona: la página no puede cambiar la opción entre
  // la lectura del estilo y la del texto. Cualquier duda (tope, error) → protegida.
  const secured = (el: Element): boolean => {
    const v = getComputedStyle(el).getPropertyValue("-webkit-text-security");
    return v !== "" && v !== "none";
  };
  const base = o.svg.length + o.top.length;
  for (let i = 0; i < o.select.length; i++) {
    const id = o.select[i];
    const el = nodes[base + i];
    if (!isElement(el) || String(el.localName).toLowerCase() !== "select") {
      out.missing++;
      continue;
    }
    try {
      const sel = el as HTMLSelectElement;
      const options = sel.options;
      const opt = options ? options[sel.selectedIndex] || options[0] : null;
      if (!opt) {
        out.select.push({ id, text: "", secret: false });
        continue;
      }
      const raw = String(opt.textContent || "");
      let secret = secured(sel) || secured(opt);
      if (!secret) {
        // Una opción con contenido propio (`appearance: base-select`) puede proteger solo una parte.
        const inner = opt.querySelectorAll("*");
        if (inner.length > o.maxOptionElements) secret = true;
        for (let k = 0; k < inner.length && !secret; k++) if (secured(inner[k])) secret = true;
      }
      if (secret) out.select.push({ id, text: /\S/u.test(raw) ? "*" : "", secret: true });
      else out.select.push({ id, text: raw.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim().slice(0, o.maxLabelChars), secret: false });
    } catch {
      out.missing++;
    }
  }

  // ── `@font-face` legibles (hojas en línea, del mismo origen y adoptadas; también dentro de @media/@supports) ──
  let faceChars = 0;
  let scanned = 0;
  const sheets: CSSStyleSheet[] = [];
  const seenSheets = new Set<CSSStyleSheet>();
  const addSheet = (sheet: CSSStyleSheet) => {
    if (sheets.length >= o.maxSheets || seenSheets.has(sheet)) return;
    seenSheets.add(sheet);
    sheets.push(sheet);
  };
  const docSheets = document.styleSheets;
  for (let i = 0; i < docSheets.length && sheets.length < o.maxSheets; i++) addSheet(docSheets[i]);
  const adopted = document.adoptedStyleSheets;
  if (adopted) for (let i = 0; i < adopted.length && sheets.length < o.maxSheets; i++) addSheet(adopted[i]);
  for (let i = 0; i < sheets.length && out.faces.length < o.maxFaceRules; i++) {
    const sheet = sheets[i];
    const base = sheet.href || document.baseURI;
    const stack: CSSRuleList[] = [];
    try {
      stack.push(sheet.cssRules);
    } catch {
      continue; // La captura en vivo conserva la política de lectura del CSSOM.
    }
    while (stack.length > 0 && out.faces.length < o.maxFaceRules && scanned < o.maxRulesScanned) {
      const rules = stack.pop() as CSSRuleList;
      for (let j = 0; j < rules.length && out.faces.length < o.maxFaceRules; j++) {
        if (++scanned > o.maxRulesScanned) break;
        const rule = rules[j];
        if (rule.type === 5) {
          const css = rule.cssText;
          if (faceChars + css.length > o.maxFaceChars) continue;
          faceChars += css.length;
          out.faces.push({ css, base });
          continue;
        }
        if (rule.type === 3) {
          const imported = (rule as CSSImportRule).styleSheet;
          if (imported) addSheet(imported);
          continue;
        }
        const nested = (rule as CSSGroupingRule).cssRules;
        if (nested && nested.length > 0) stack.push(nested);
      }
    }
  }

  return JSON.stringify(out);
}
