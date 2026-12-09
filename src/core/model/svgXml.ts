import { RESERVED_KEYS } from "./safe.ts";
/**
 * Tokenizador XML propio para SVG (spec 023 · D1): puro, lineal y acotado. Lo comparten el editor (pegar y
 * soltar) y el servidor (`jav_import_svg`), así que no usa DOM.
 *
 * Defensas, antes de construir nada: tope de bytes, de elementos, de profundidad, de atributos por elemento y
 * de longitud de cada valor. Sin DOCTYPE (ni entidades declaradas: billion laughs, XXE) y con solo las cinco
 * entidades predefinidas y las numéricas. Un único recorrido por índice; nada de expresiones regulares sobre
 * el texto entero (ReDoS). Los atributos van en objetos sin prototipo y sin `__proto__`/`constructor`/`prototype`.
 *
 * Convención de errores: `SvgImportError.message` es solo la causa («pesa más de 1 MB», «el XML no es válido
 * (línea 12: falta cerrar <g>)»). Quien lo muestra antepone el prefijo («No se pudo importar «logo.svg»: »).
 */

export interface SvgElement {
  /** Nombre local en minúsculas, sin prefijo de espacio de nombres (`svg:rect` → `rect`). */
  name: string;
  /** Atributos por nombre local (minúsculas salvo los de SVG con mayúsculas: viewBox, preserveAspectRatio…). Objeto sin prototipo. */
  attrs: Record<string, string>;
  children: SvgElement[];
  /** Texto (solo se guarda en <style> y <title>, con CDATA ya desenvuelto). */
  text?: string;
}

export const SVG_LIMITS = {
  maxBytes: 1_000_000, // texto de entrada (UTF-16 length ≈ bytes en SVG ASCII; se mide con length)
  maxElements: 5000, // elementos parseados en total
  maxDepth: 32, // anidación
  maxAttrs: 64, // por elemento
  maxAttrLength: 200_000, // por valor (MAX_PATH_DATA)
} as const;

/**
 * Error de importación de SVG. `message` es la causa sin prefijo (textos de la spec 023 · Experiencia ·
 * Errores, lo que va tras «No se pudo importar «X»: »); el editor y el RPC anteponen el suyo.
 */
export class SvgImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SvgImportError";
  }
}

/** Número con separador de miles a partir de 10 000 («61 200», «5000»), como en los textos de la spec. */
export function formatCount(n: number): string {
  const s = String(Math.trunc(n));
  if (Math.abs(n) < 10_000) return s;
  const neg = s.startsWith("-");
  const digits = neg ? s.slice(1) : s;
  let out = "";
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) out += " ";
    out += digits[i];
  }
  return neg ? "-" + out : out;
}

const DOCTYPE_MESSAGE = "usa DOCTYPE o entidades, que no se admiten";
/** Elementos cuyo texto se guarda (`<style>` para D3, `<title>` para el nombre del frame). */
const KEEP_TEXT = new Set(["style", "title"]);

/** Atributos de SVG con mayúsculas: el resto se guarda en minúsculas. */
const CAMEL_ATTRS: ReadonlyMap<string, string> = new Map(
  [
    "viewBox", "preserveAspectRatio", "gradientUnits", "gradientTransform", "patternUnits", "patternTransform",
    "patternContentUnits", "clipPathUnits", "maskUnits", "maskContentUnits", "markerWidth", "markerHeight",
    "markerUnits", "refX", "refY", "spreadMethod", "startOffset", "textLength", "lengthAdjust", "pathLength",
    "primitiveUnits", "filterUnits", "stdDeviation", "baseFrequency", "numOctaves", "attributeName",
    "repeatCount", "repeatDur", "keyTimes", "keySplines", "calcMode",
  ].map((n) => [n.toLowerCase(), n]),
);

const PREDEFINED: Readonly<Record<string, string>> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

const isSpace = (c: string | undefined) => c === " " || c === "\n" || c === "\t" || c === "\r";
const isNameChar = (c: string | undefined) =>
  c !== undefined && !isSpace(c) && c !== "/" && c !== ">" && c !== "=" && c !== "<" && c !== '"' && c !== "'";

/** Parte local de un nombre calificado (`xlink:href` → `href`). */
function localName(qname: string): string {
  const i = qname.indexOf(":");
  return i >= 0 ? qname.slice(i + 1) : qname;
}

function attrKey(qname: string): string {
  const lower = localName(qname).toLowerCase();
  return CAMEL_ATTRS.get(lower) ?? lower;
}

/** ¿Empieza `s` por `word` en la posición `at`? Sin crear subcadenas. */
function startsAt(s: string, at: number, word: string, ignoreCase = false): boolean {
  if (at + word.length > s.length) return false;
  for (let k = 0; k < word.length; k++) {
    const a = s[at + k]!;
    const b = word[k]!;
    if (a === b) continue;
    if (!ignoreCase || a.toLowerCase() !== b.toLowerCase()) return false;
  }
  return true;
}

/** Línea (1 = primera) de la posición `pos`; solo se calcula al fallar. */
function lineAt(s: string, pos: number): number {
  let line = 1;
  const end = Math.min(pos, s.length);
  for (let k = 0; k < end; k++) if (s.charCodeAt(k) === 10) line++;
  return line;
}

/** Código numérico permitido en XML 1.0: tab, LF, CR y desde el espacio, sin sustitutos ni U+FFFE/FFFF. */
function allowedCode(code: number): boolean {
  if (code === 0x9 || code === 0xa || code === 0xd) return true;
  if (code < 0x20) return false;
  if (code >= 0xd800 && code <= 0xdfff) return false;
  if (code === 0xfffe || code === 0xffff) return false;
  return code <= 0x10ffff;
}

interface Open {
  xlink?: boolean;
  el: SvgElement;
  pos: number;
}

/** Raíz `<svg>`; lanza SvgImportError con el texto de «Experiencia · Errores». */
export function parseSvgXml(text: string, options: { externalImage?: boolean } = {}): SvgElement {
  if (typeof text !== "string") throw new SvgImportError("no tiene nada que importar");
  if (text.length > SVG_LIMITS.maxBytes) throw new SvgImportError("pesa más de 1 MB");
  const s = text;
  const len = s.length;
  let i = s.charCodeAt(0) === 0xfeff ? 1 : 0;

  const invalid = (pos: number, why: string): never => {
    throw new SvgImportError(`el XML no es válido (línea ${lineAt(s, pos)}: ${why})`);
  };

  /** Decodifica entidades de `raw` (atributos y texto que se guarda). */
  const decode = (raw: string, pos: number): string => {
    if (raw.indexOf("&") < 0) return raw;
    let out = "";
    let k = 0;
    while (k < raw.length) {
      const amp = raw.indexOf("&", k);
      if (amp < 0) {
        out += raw.slice(k);
        break;
      }
      out += raw.slice(k, amp);
      const semi = raw.indexOf(";", amp + 1);
      // Una referencia razonable es corta: «&#x10FFFF;» son 10 caracteres.
      if (semi < 0 || semi - amp > 12) invalid(pos, "«&» sin cerrar; escríbelo como &amp;");
      const ref = raw.slice(amp + 1, semi);
      if (ref.startsWith("#")) {
        const hex = ref[1] === "x" || ref[1] === "X";
        const digits = ref.slice(hex ? 2 : 1);
        let code = 0;
        if (digits.length === 0) invalid(pos, "referencia numérica vacía");
        for (const c of digits) {
          const v = hex ? parseInt(c, 16) : c >= "0" && c <= "9" ? c.charCodeAt(0) - 48 : NaN;
          if (Number.isNaN(v)) invalid(pos, `referencia numérica «&${ref};» no válida`);
          code = code * (hex ? 16 : 10) + v;
          if (code > 0x10ffff) invalid(pos, `referencia numérica «&${ref};» fuera de rango`);
        }
        if (!allowedCode(code)) invalid(pos, `«&${ref};» es un carácter de control`);
        out += String.fromCodePoint(code);
      } else {
        const ch = Object.hasOwn(PREDEFINED, ref) ? PREDEFINED[ref] : undefined;
        if (ch === undefined) throw new SvgImportError(DOCTYPE_MESSAGE);
        out += ch;
      }
      k = semi + 1;
    }
    return out;
  };

  const stack: Open[] = [];
  let root: SvgElement | null = null;
  let closedRoot = false;
  let elements = 0;

  const appendText = (raw: string, pos: number, decoded: boolean) => {
    const top = stack[stack.length - 1];
    if (!top) {
      for (let k = 0; k < raw.length; k++) if (!isSpace(raw[k])) invalid(pos, closedRoot ? "contenido después de </svg>" : "texto antes de <svg>");
      return;
    }
    if (!KEEP_TEXT.has(top.el.name)) return;
    const value = decoded ? raw : decode(raw, pos);
    top.el.text = (top.el.text ?? "") + value;
  };

  while (i < len) {
    const lt = s.indexOf("<", i);
    if (lt < 0) {
      appendText(s.slice(i), i, false);
      break;
    }
    if (lt > i) appendText(s.slice(i, lt), i, false);
    i = lt;

    if (startsAt(s, i, "<!--")) {
      const end = s.indexOf("-->", i + 4);
      if (end < 0) invalid(i, "comentario sin cerrar");
      i = end + 3;
      continue;
    }
    if (startsAt(s, i, "<?")) {
      const end = s.indexOf("?>", i + 2);
      if (end < 0) invalid(i, "instrucción <? sin cerrar");
      i = end + 2;
      continue;
    }
    if (startsAt(s, i, "<![CDATA[")) {
      const end = s.indexOf("]]>", i + 9);
      if (end < 0) invalid(i, "CDATA sin cerrar");
      if (stack.length === 0) invalid(i, "CDATA fuera de <svg>");
      appendText(s.slice(i + 9, end), i, true);
      i = end + 3;
      continue;
    }
    if (startsAt(s, i, "<!")) {
      // <!DOCTYPE, <!ENTITY, <!ELEMENT…: nunca. Sin DOCTYPE no hay entidades declaradas.
      throw new SvgImportError(DOCTYPE_MESSAGE);
    }

    const tagPos = i;
    if (s[i + 1] === "/") {
      // Cierre </nombre>
      let k = i + 2;
      while (k < len && isNameChar(s[k])) k++;
      const qname = s.slice(i + 2, k);
      while (k < len && isSpace(s[k])) k++;
      if (s[k] !== ">") invalid(tagPos, `etiqueta </${qname}> mal cerrada`);
      const name = localName(qname).toLowerCase();
      const top = stack[stack.length - 1];
      if (!top) invalid(tagPos, `</${qname}> sin abrir`);
      if (options.externalImage && qname !== name) invalid(tagPos, "nombre no admitido en imagen SVG");
      if (top!.el.name !== name) {
        const opened = stack.some((o) => o.el.name === name);
        invalid(opened ? top!.pos : tagPos, opened ? `falta cerrar <${top!.el.name}>` : `</${qname}> sin abrir`);
      }
      stack.pop();
      if (stack.length === 0) closedRoot = true;
      i = k + 1;
      continue;
    }

    // Apertura <nombre atributos…> o <nombre … />
    let k = i + 1;
    while (k < len && isNameChar(s[k])) k++;
    const qname = s.slice(i + 1, k);
    if (!qname) invalid(tagPos, "«<» suelto; escríbelo como &lt;");
    const name = localName(qname).toLowerCase();
    if (closedRoot || (stack.length === 0 && root)) invalid(tagPos, "contenido después de </svg>");
    if (stack.length === 0 && name !== "svg") invalid(tagPos, "el elemento raíz debe ser <svg>");
    if (++elements > SVG_LIMITS.maxElements) throw new SvgImportError(`tiene más de ${formatCount(SVG_LIMITS.maxElements)} elementos`);
    if (stack.length + 1 > SVG_LIMITS.maxDepth) throw new SvgImportError(`anida más de ${SVG_LIMITS.maxDepth} niveles`);

    const attrs = Object.create(null) as Record<string, string>;
    // Las imágenes externas se interpretan como XML; un nombre local por sí solo no acredita su espacio SVG.
    if (options.externalImage && qname !== name) invalid(tagPos, "nombre no admitido en imagen SVG");
    let xlink = stack.at(-1)?.xlink ?? false;
    let usesXlink = false;
    let attrCount = 0;
    let selfClosing = false;
    while (true) {
      const before = k;
      while (k < len && isSpace(s[k])) k++;
      if (k >= len) invalid(tagPos, `etiqueta <${qname}> sin cerrar`);
      if (s[k] === ">") {
        k++;
        break;
      }
      if (s[k] === "/") {
        if (s[k + 1] !== ">") invalid(k, `«/» inesperado en <${qname}>`);
        selfClosing = true;
        k += 2;
        break;
      }
      if (k === before) invalid(k, `falta un espacio entre atributos de <${qname}>`);
      const nameStart = k;
      while (k < len && isNameChar(s[k])) k++;
      const attrQName = s.slice(nameStart, k);
      if (!attrQName) invalid(k, `carácter inesperado en <${qname}>`);
      while (k < len && isSpace(s[k])) k++;
      if (s[k] !== "=") invalid(k, `al atributo «${attrQName}» le falta el valor`);
      k++;
      while (k < len && isSpace(s[k])) k++;
      const quote = s[k];
      if (quote !== '"' && quote !== "'") invalid(k, `el valor de «${attrQName}» va entre comillas`);
      const end = s.indexOf(quote!, k + 1);
      if (end < 0) invalid(k, `el valor de «${attrQName}» no cierra la comilla`);
      const key = attrKey(attrQName);
      if (options.externalImage) {
        if (attrQName === "xlink:href") usesXlink = true;
        else if (attrQName.includes(":") && attrQName !== "xmlns:xlink" && attrQName !== "xml:space")
          invalid(tagPos, "prefijo no admitido en imagen SVG");
        if ((key === "xmlns" && attrQName !== "xmlns") || (key === "xlink" && attrQName !== "xmlns:xlink") || Object.hasOwn(attrs, key))
          invalid(tagPos, "atributo ambiguo en imagen SVG");
      }
      // Una imagen incrustada (`href` en base64) solo está acotada por el tope del texto entero.
      if (key !== "href" && end - k - 1 > SVG_LIMITS.maxAttrLength) {
        invalid(k, `«${attrQName}» de <${qname}> pasa de ${formatCount(SVG_LIMITS.maxAttrLength)} caracteres`);
      }
      const raw = s.slice(k + 1, end);
      if (raw.indexOf("<") >= 0) invalid(k, `«<» dentro del valor de «${attrQName}»`);
      k = end + 1;
      if (++attrCount > SVG_LIMITS.maxAttrs) invalid(tagPos, `<${qname}> tiene más de ${SVG_LIMITS.maxAttrs} atributos`);
      // Repetidos: gana el primero. Claves reservadas: fuera (aunque el objeto no tenga prototipo).
      if (RESERVED_KEYS.has(key) || Object.hasOwn(attrs, key)) {
        decode(raw, k);
        continue;
      }
      attrs[key] = decode(raw, k);
    }

    if (options.externalImage) {
      if ((!stack.length || attrs.xmlns !== undefined) && attrs.xmlns !== "http://www.w3.org/2000/svg")
        invalid(tagPos, "espacio SVG ausente o incompatible");
      if (attrs.xlink !== undefined) {
        if (attrs.xlink !== "http://www.w3.org/1999/xlink") invalid(tagPos, "espacio XLink incompatible");
        xlink = true;
      }
      if (usesXlink && !xlink) invalid(tagPos, "XLink sin declarar");
    }
    const el: SvgElement = { name, attrs, children: [] };
    const parent = stack[stack.length - 1];
    if (parent) parent.el.children.push(el);
    else root = el;
    if (selfClosing) {
      if (stack.length === 0) closedRoot = true;
    } else {
      stack.push({ el, pos: tagPos, xlink });
    }
    i = k;
  }

  if (stack.length > 0) {
    const top = stack[stack.length - 1]!;
    invalid(top.pos, `falta cerrar <${top.el.name}>`);
  }
  if (!root) throw new SvgImportError("no tiene nada que importar");
  return root;
}

const HEAD_MAX = 4096;

/** Detección barata para pegar/soltar: tras BOM, espacios, `<?xml …?>` y comentarios, el primer elemento es `<svg`. Mira como mucho 4 KB. */
export function looksLikeSvg(head: string): boolean {
  if (typeof head !== "string") return false;
  const s = head.length > HEAD_MAX ? head.slice(0, HEAD_MAX) : head;
  let i = s.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (i < s.length) {
    while (i < s.length && isSpace(s[i])) i++;
    if (startsAt(s, i, "<?")) {
      const end = s.indexOf("?>", i + 2);
      if (end < 0) return false;
      i = end + 2;
    } else if (startsAt(s, i, "<!--")) {
      const end = s.indexOf("-->", i + 4);
      if (end < 0) return false;
      i = end + 3;
    } else if (startsAt(s, i, "<!DOCTYPE", true)) {
      // Se reconoce como SVG para dar el error de DOCTYPE en vez de «no es una imagen».
      const bracket = s.indexOf("[", i);
      const close = s.indexOf(">", i);
      if (close < 0) return false;
      if (bracket >= 0 && bracket < close) {
        const end = s.indexOf("]>", bracket);
        if (end < 0) return false;
        i = end + 2;
      } else i = close + 1;
    } else break;
  }
  if (s[i] !== "<") return false;
  let k = i + 1;
  while (k < s.length && isNameChar(s[k])) k++;
  if (localName(s.slice(i + 1, k)) !== "svg") return false;
  return k >= s.length || isSpace(s[k]) || s[k] === ">" || s[k] === "/";
}
