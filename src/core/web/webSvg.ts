/**
 * Lista blanca del SVG en línea de importar web (spec 025 / 066 · C2). Puro.
 *
 * Un SVG de la página puede llevar texto que no se pinta pero duplica lo que la página protege (`aria-label`,
 * `title`, `data-*`, `<title>`, `<desc>`, `<metadata>`, `<text>`, `foreignObject`…). El lienzo solo usa lo que lee
 * el importador vectorial (`core/operations/svgImport.ts` con `svgStyle.ts` y `svgGeometry.ts`): geometría,
 * pintura, `transform`, `viewBox` e `id`/`href` internos para `use` y degradados. La copia que sale de la página se
 * construye **solo** con eso:
 *
 * - Los extractores (`server/web/extract.ts` v1 y `server/web/snapshotHelper.ts` v2) reciben estas listas como
 *   opción y las aplican con `server/web/svgCopy.ts · cleanSvgCopy` (inyectada por `toString`): fuera el resto de
 *   elementos, atributos, texto y comentarios; los `id` se renombran (`j0`, `j1`…).
 * - `<style>` tampoco pasa: la pintura ya va computada en atributos (sin `class`, sus reglas no aplicarían salvo
 *   por etiqueta, y pisarían el valor computado) y su texto es de la página.
 * - `parseWebTree` vuelve a aplicar la lista (`cleanWebSvg`) sobre lo que llega, por si el JSON no viene de
 *   ellos: lo que no la pasa queda como `""` (SVG inválido → rectángulo gris).
 *
 * Nada de lo quitado cambia el resultado de `svgToNode`: los elementos fuera de la lista ya los saltaba (con sus
 * hijos), los nombres de capa los borra `webImport · sanitizeSvg` y el texto de `<text>` nunca se importa.
 */
import { parseSvgXml, type SvgElement } from "../model/svgXml.ts";

/** Elementos que se conservan (nombre local en minúsculas). */
export const WEB_SVG_ELEMENTS: readonly string[] = Object.freeze([
  "svg", "g", "a", "defs", "symbol", "use", "image", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon",
  "lineargradient", "radialgradient", "stop",
]);

/** Atributos que se conservan (nombre local en minúsculas). `href` solo con `#id` o, en `<image>`, `data:image/`. */
export const WEB_SVG_ATTRS: readonly string[] = Object.freeze([
  // Geometría y encuadre.
  "x", "y", "width", "height", "viewbox", "preserveaspectratio", "d", "points", "cx", "cy", "r", "rx", "ry",
  "x1", "y1", "x2", "y2", "transform", "offset",
  // Pintura (los atributos de presentación que lee `svgStyle · declared`).
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-opacity", "stroke-width", "stroke-linecap", "stroke-linejoin",
  "stroke-dasharray", "opacity", "display", "visibility", "color", "stop-color", "stop-opacity",
  // Referencias internas.
  "id", "href",
]);

const ELEMENTS = new Set(WEB_SVG_ELEMENTS);
const ATTRS = new Set(WEB_SVG_ATTRS);
const SVG_NS = "http://www.w3.org/2000/svg";

/** ¿Se conserva este `href`? Solo referencias internas o una imagen raster incrustada (lo que usa `svgImport`). */
export function keepWebSvgHref(element: string, value: string): boolean {
  const v = value.trim();
  return v.startsWith("#") || (element === "image" && /^data:image\//i.test(v));
}

const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const URL_RE = /url\(\s*["']?[^"'#)]*#([^"')]*)["']?\s*\)/i;
const CAMEL: Readonly<Record<string, string>> = { lineargradient: "linearGradient", radialgradient: "radialGradient" };

/**
 * Reescribe `xml` con la lista blanca (mismas reglas que `cleanSvgCopy`): solo los elementos y atributos de arriba,
 * sin texto, con los `id` renombrados y sus referencias reescritas. `""` si no es un `<svg>` que `parseSvgXml`
 * acepte (los mismos topes que el importador). Nunca lanza.
 */
export function cleanWebSvg(xml: string): string {
  let root: SvgElement;
  try {
    root = parseSvgXml(xml);
  } catch {
    return "";
  }
  if (root.name !== "svg") return "";
  // Ids nuevos en orden de documento (gana el primero, como en el importador).
  const ids = new Map<string, string>();
  const walk: SvgElement[] = [root];
  while (walk.length > 0) {
    const el = walk.pop()!;
    if (!ELEMENTS.has(el.name)) continue;
    const id = el.attrs.id;
    if (id !== undefined && !ids.has(id)) ids.set(id, `j${ids.size}`);
    for (let i = el.children.length - 1; i >= 0; i--) walk.push(el.children[i]!);
  }
  const refOf = (v: string) => (v.trim().startsWith("#") ? ids.get(v.trim().slice(1)) : undefined);

  let out = "";
  const stack: (SvgElement | string)[] = [root];
  while (stack.length > 0) {
    const item = stack.pop()!;
    if (typeof item === "string") {
      out += item;
      continue;
    }
    const name = item.name;
    if (!ELEMENTS.has(name)) continue;
    // El nombre sale de la lista (no de la página); los atributos, con la forma de `svgXml` (`viewBox`…).
    const tagName = CAMEL[name] ?? name;
    let tag = `<${tagName}`;
    if (item === root) tag += ` xmlns="${SVG_NS}"`;
    for (const key of Object.keys(item.attrs)) {
      if (!ATTRS.has(key.toLowerCase())) continue;
      let value: string | undefined = item.attrs[key]!;
      if (key === "id") value = ids.get(value);
      else if (key === "href") {
        const to = refOf(value);
        value = to !== undefined ? `#${to}` : keepWebSvgHref(name, value) && !value.trim().startsWith("#") ? value : undefined;
      } else if (/url\(/i.test(value)) {
        const m = URL_RE.exec(value);
        const to = m ? ids.get(m[1]!) : undefined;
        value = to === undefined ? "none" : `url(#${to})`;
      }
      if (value !== undefined) tag += ` ${key}="${escAttr(value)}"`;
    }
    if (item.children.length === 0) {
      out += tag + "/>";
      continue;
    }
    out += tag + ">";
    stack.push(`</${tagName}>`);
    for (let i = item.children.length - 1; i >= 0; i--) stack.push(item.children[i]!);
  }
  return out;
}

const ID_RE = /^j\d{1,6}$/;
const REF_RE = /^#j\d{1,6}$/;
const URL_REF_RE = /^url\(#j\d{1,6}\)$/;
/** Un valor con `&` solo puede llevar las cinco entidades con nombre. */
const ENTITY_ONLY_RE = /^(?:[^&]|&(?:amp|lt|gt|quot|apos);)*$/;
const MAX_CHECK_DEPTH = 64;
const isWs = (c: number) => c === 32 || c === 10 || c === 9 || c === 13;
const isAlpha = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const isNameRest = (c: number) => isAlpha(c) || (c >= 48 && c <= 57);
const isAttrRest = (c: number) => isAlpha(c) || c === 45;

/**
 * ¿Ya cumple `xml` la lista blanca? Comprobación **lineal y sin reescribir** (C2, spec 066 · #5), para el hilo
 * principal: solo acepta una forma estricta y cerrada, la que dan `cleanSvgCopy` (página, v1) y `cleanWebSvg` (worker,
 * v2), y ante cualquier otra cosa dice `false` y quien llama reescribe con `cleanWebSvg`. Acepta:
 * - Solo etiquetas de `WEB_SVG_ELEMENTS` (sin prefijo), bien anidadas (≤ 64), con `<svg` como raíz única, y entre
 *   etiquetas solo blancos: ni texto, ni comentarios, ni CDATA, ni `<!DOCTYPE`/`<?…?>`.
 * - Atributos de `WEB_SVG_ATTRS` (más `xmlns` con el espacio de nombres de SVG), con comillas dobles, sin repetir y
 *   con solo las cinco entidades con nombre (ni numéricas: nada escondido tras `&#…;`).
 * - `id` = `jN`; `href` = `#jN` (o `data:image/` en `<image>`); un valor con `url(` = exactamente `url(#jN)`.
 * Nunca lanza. Los topes de tamaño y de elementos los vuelve a aplicar el importador (`parseSvgXml`).
 */
export function isCleanWebSvg(xml: string): boolean {
  // Recorrido por índice (sin expresiones regulares sobre el texto entero): `indexOf` para los valores, que es lo largo.
  const n = xml.length;
  const stack: string[] = [];
  let pos = 0;
  let roots = 0;
  while (pos < n && isWs(xml.charCodeAt(pos))) pos++;
  while (pos < n) {
    if (xml.charCodeAt(pos) !== 60 /* < */) return false;
    pos++;
    const closing = xml.charCodeAt(pos) === 47; /* / */
    if (closing) pos++;
    const start = pos;
    if (!isAlpha(xml.charCodeAt(pos))) return false;
    while (pos < n && isNameRest(xml.charCodeAt(pos))) pos++;
    const name = xml.slice(start, pos);
    const lower = name.toLowerCase();
    if (!ELEMENTS.has(lower) || (CAMEL[lower] ?? lower) !== name) return false;
    if (closing) {
      if (stack.pop() !== name) return false;
      while (pos < n && isWs(xml.charCodeAt(pos))) pos++;
      if (xml.charCodeAt(pos) !== 62 /* > */) return false;
      pos++;
    } else {
      if (stack.length === 0) {
        if (name !== "svg" || ++roots > 1) return false;
      } else if (stack.length >= MAX_CHECK_DEPTH) return false;
      // Pocos atributos por etiqueta: una lista es más barata que un `Set` por elemento.
      const seen: string[] = [];
      let selfClosing = false;
      for (;;) {
        const before = pos;
        while (pos < n && isWs(xml.charCodeAt(pos))) pos++;
        const c = xml.charCodeAt(pos);
        if (c === 62) {
          pos++;
          break;
        }
        if (c === 47) {
          if (xml.charCodeAt(pos + 1) !== 62) return false;
          pos += 2;
          selfClosing = true;
          break;
        }
        // Un atributo va siempre tras un blanco.
        if (pos === before || !isAlpha(c)) return false;
        const ks = pos;
        while (pos < n && isAttrRest(xml.charCodeAt(pos))) pos++;
        const key = xml.slice(ks, pos);
        if (xml.charCodeAt(pos) !== 61 /* = */ || xml.charCodeAt(pos + 1) !== 34 /* " */) return false;
        const vs = pos + 2;
        const ve = xml.indexOf('"', vs);
        if (ve < 0) return false;
        // Sub-cadena (V8 no copia); los `indexOf` sobre ella no pasan de su final.
        const value = xml.slice(vs, ve);
        pos = ve + 1;
        if (value.indexOf("<") >= 0 || (value.indexOf("&") >= 0 && !ENTITY_ONLY_RE.test(value))) return false;
        if (seen.includes(key)) return false;
        seen.push(key);
        const k = key.toLowerCase();
        if (k === "xmlns") {
          if (key !== "xmlns" || value !== SVG_NS) return false;
          continue;
        }
        if (!ATTRS.has(k)) return false;
        if (k === "id") {
          if (!ID_RE.test(value)) return false;
        } else if (k === "href") {
          if (!REF_RE.test(value) && !(lower === "image" && /^data:image\//i.test(value))) return false;
        } else if (value.indexOf("(") >= 0 && /url\(/i.test(value) && !URL_REF_RE.test(value)) return false;
      }
      if (!selfClosing) stack.push(name);
    }
    while (pos < n && isWs(xml.charCodeAt(pos))) pos++;
  }
  return roots === 1 && stack.length === 0;
}
