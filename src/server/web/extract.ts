// Extracción de la página (spec 025 · D2). Estas funciones NO se ejecutan en Node: se inyectan con
// `fn.toString()` en un mundo aislado de la página (`Page.createIsolatedWorld`), donde la página no puede
// sustituir `getComputedStyle`, `getBoundingClientRect` ni prototipos. Por eso no usan imports, ni nada de
// fuera de su propio cuerpo, y son síncronas (instantánea atómica: la página no intercala código a mitad).
// El resultado vuelve como cadena JSON y el servidor lo trata como dato hostil (`parseWebTree`).
import { WEB_SVG_ATTRS, WEB_SVG_ELEMENTS } from "../../core/web/webSvg.ts";
import { WEB_LIMITS } from "../../core/web/webTree.ts";
import { FONT_CAPTURE_LIMITS } from "./fonts.ts";
import { type CleanSvgCopy, cleanSvgCopy } from "./svgCopy.ts";

export interface ExtractOptions {
  selector: string | null;
  maxVisited: number;
  maxNodes: number;
  maxDepth: number;
  maxText: number;
  maxTotalText: number;
  maxSvgs: number;
  maxSvgChars: number;
  maxImages: number;
  maxPageHeight: number;
  maxShadows: number;
  maxRuns: number;
  maxFaceRules: number;
  maxFaceChars: number;
  /** Caracteres máximos de una imagen `data:` (las mayores quedan como rectángulo gris). */
  maxDataUrl: number;
  /** Lista blanca de la copia del SVG (`core/web/webSvg.ts`, C2), la misma que v2. */
  svgElements: readonly string[];
  svgAttrs: readonly string[];
}

export type SelectorProbe = "ok" | "invalid" | "missing" | "empty";

export function extractOptions(selector: string | null): ExtractOptions {
  return {
    selector,
    maxVisited: WEB_LIMITS.maxVisited,
    maxNodes: WEB_LIMITS.maxNodes,
    maxDepth: WEB_LIMITS.maxDepth,
    maxText: WEB_LIMITS.maxText,
    maxTotalText: WEB_LIMITS.maxTotalText,
    maxSvgs: WEB_LIMITS.maxSvgs,
    maxSvgChars: WEB_LIMITS.maxSvgChars,
    maxImages: WEB_LIMITS.maxImages,
    maxPageHeight: WEB_LIMITS.maxPageHeight,
    maxShadows: WEB_LIMITS.maxShadows,
    maxRuns: WEB_LIMITS.maxRuns,
    maxFaceRules: FONT_CAPTURE_LIMITS.maxPageRules,
    maxFaceChars: FONT_CAPTURE_LIMITS.maxPageRuleChars,
    maxDataUrl: 1_500_000,
    svgElements: WEB_SVG_ELEMENTS,
    svgAttrs: WEB_SVG_ATTRS,
  };
}

// `tsx`/esbuild con `keepNames` mete llamadas a `__name(fn, "x")` en el cuerpo de las funciones: en la página no
// existe, así que se define antes (no hace nada).
const PRELUDE = "var __name = function (f) { return f; };";

/** Expresión para `Runtime.evaluate` que devuelve el árbol como cadena JSON. */
export function extractExpression(selector: string | null): string {
  return `(function () { ${PRELUDE} return (${extractPage.toString()})(${JSON.stringify(extractOptions(selector))}, (${cleanSvgCopy.toString()})); })()`;
}

/** Expresión que comprueba el selector: "ok" | "invalid" | "missing" | "empty". */
export function probeExpression(selector: string): string {
  return `(function () { ${PRELUDE} return (${probeSelector.toString()})(${JSON.stringify(selector)}); })()`;
}

/** Antes de esperar a la red: que las imágenes perezosas del documento se pidan ya. */
export function eagerExpression(): string {
  return `(function () { ${PRELUDE} return (${eagerImages.toString()})(); })()`;
}

export function probeSelector(selector: string): SelectorProbe {
  let el: Element | null;
  try {
    el = document.querySelector(selector);
  } catch {
    return "invalid";
  }
  if (!el) return "missing";
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? "ok" : "empty";
}

export function eagerImages(): number {
  let n = 0;
  const list = document.querySelectorAll("img");
  for (let i = 0; i < list.length; i++) {
    const img = list[i] as HTMLImageElement;
    if (img.loading === "lazy") {
      img.loading = "eager";
      n++;
    }
  }
  return n;
}

export function extractPage(o: ExtractOptions, cleanSvg: CleanSvgCopy): string {
  type Box = { x: number; y: number; w: number; h: number };
  type Out = Record<string, unknown>;
  const SKIP: Record<string, true> = { script: true, style: true, template: true, noscript: true, head: true, meta: true, link: true, title: true, base: true };
  const PLACEHOLDER: Record<string, true> = { iframe: true, video: true, canvas: true, embed: true, object: true };
  const FIELD: Record<string, true> = { input: true, textarea: true, select: true, button: true };
  // Un <button> es contenedor con un icono, una caja pintada (hasta 6 niveles) o hijos separados > 24 px; texto con tramos
  // juntos y sin pintura sigue siendo campo (misma regla que v2, `snapshotTree · richButton`).
  const richButton = (el: Element, depth: number): boolean => {
    let prevRight = Number.NaN;
    for (let i = 0; i < el.children.length; i++) {
      const k = el.children[i];
      const t = k.tagName.toLowerCase();
      if (t === "svg" || t === "img") return true;
      const cs = getComputedStyle(k);
      if (!/^rgba\([^)]*,\s*0\)$|^transparent$/.test(cs.backgroundColor) || cs.backgroundImage !== "none") return true;
      const r = k.getBoundingClientRect();
      if (r.width > 0 && r.left - prevRight > 24) return true;
      if (r.width > 0) prevRight = r.right;
      if (depth < 6 && richButton(k, depth + 1)) return true;
    }
    return false;
  };
  const fieldLeaf = (tag: string, el: Element): boolean => FIELD[tag] === true && !(tag === "button" && richButton(el, 1));
  const MAX = 100000;
  const images: string[] = [];
  const svgs: string[] = [];
  const counts = { pseudo: 0, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: false, depth: false, height: false, text: false } };
  let visited = 0;
  let nodes = 0;
  let textLeft = o.maxTotalText;

  window.scrollTo(0, 0);
  const sx = window.scrollX, sy = window.scrollY;
  const root = document.documentElement;
  const body = document.body;
  const measuredH = Math.max(root.scrollHeight, body ? body.scrollHeight : 0, root.getBoundingClientRect().height);
  const pageW = Math.max(root.clientWidth, window.innerWidth);

  const r2 = (n: number) => Math.round(Math.max(-MAX, Math.min(MAX, n)) * 100) / 100;
  const boxOfRect = (r: { left: number; top: number; width: number; height: number }): Box => ({ x: r2(r.left + sx), y: r2(r.top + sy), w: r2(r.width), h: r2(r.height) });
  const px = (v: string) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  };
  const transparent = (c: string) => !c || c === "transparent" || /^rgba\([^)]*,\s*0\)$/.test(c) || /\/\s*0\)$/.test(c);

  function imageIndex(url: string): number {
    if (!url) return -1;
    let ok = /^https?:\/\//i.test(url) && url.length <= 2048;
    if (/^data:image\//i.test(url)) ok = url.length <= o.maxDataUrl && /;base64,/i.test(url);
    if (!ok) return -1;
    const at = images.indexOf(url);
    if (at !== -1) return at;
    if (images.length >= o.maxImages) return -1;
    images.push(url);
    return images.length - 1;
  }

  function splitTop(v: string): string[] {
    const out: string[] = [];
    let depth = 0, start = 0;
    for (let i = 0; i < v.length; i++) {
      const ch = v[i];
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      else if (ch === "," && depth === 0) {
        out.push(v.slice(start, i).trim());
        start = i + 1;
      }
    }
    out.push(v.slice(start).trim());
    return out.filter((s) => s.length > 0);
  }

  function shadowsOf(v: string): Out[] {
    if (!v || v === "none") return [];
    const out: Out[] = [];
    for (const part of splitTop(v).slice(0, o.maxShadows)) {
      const color = (part.match(/(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^)]*\)|#[0-9a-f]{3,8}\b/i) || ["rgba(0, 0, 0, 1)"])[0];
      const rest = part.replace(color, " ");
      const lens = (rest.match(/-?\d*\.?\d+px|\b0\b/g) || []).map(px);
      if (lens.length < 2) continue;
      out.push({ x: lens[0], y: lens[1], blur: Math.max(0, lens[2] || 0), spread: lens[3] || 0, color, inset: /\binset\b/.test(rest) });
    }
    return out;
  }

  function radiusOf(cs: CSSStyleDeclaration, w: number, h: number): number[] | null {
    const corners = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius];
    const out = corners.map((c) => {
      const first = (c || "0").split(" ")[0];
      return first.endsWith("%") ? (px(first) / 100) * Math.min(w, h) : px(first);
    });
    return out.some((n) => n > 0) ? out.map((n) => r2(Math.max(0, n))) : null;
  }

  function styleOf(el: Element, cs: CSSStyleDeclaration, box: Box): { style: Out; painted: boolean } {
    const s: Out = {};
    let painted = false;
    if (!transparent(cs.backgroundColor)) {
      s.bg = cs.backgroundColor;
      painted = true;
    }
    const bgi = cs.backgroundImage;
    if (bgi && bgi !== "none") {
      const url = bgi.match(/url\(\s*["']?([^"')]+)["']?\s*\)/);
      if (url) {
        const idx = imageIndex(url[1]);
        if (idx !== -1) {
          s.bgImage = idx;
          const size = cs.backgroundSize;
          s.bgFit = size === "contain" ? "contain" : size === "100% 100%" ? "stretch" : "cover";
          painted = true;
        }
      } else if (/gradient\(/.test(bgi)) {
        counts.gradients++;
        const stops = bgi.match(/(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^)]*\)|#[0-9a-f]{3,8}\b/gi);
        if (stops && stops.length) {
          s.gradientStops = stops.slice(0, 16);
          painted = true;
        }
      }
    }
    const bw = [px(cs.borderTopWidth), px(cs.borderRightWidth), px(cs.borderBottomWidth), px(cs.borderLeftWidth)];
    const styles = [cs.borderTopStyle, cs.borderRightStyle, cs.borderBottomStyle, cs.borderLeftStyle];
    for (let i = 0; i < 4; i++) if (styles[i] === "none" || styles[i] === "hidden") bw[i] = 0;
    if (bw.some((n) => n > 0)) {
      const st = styles.find((x) => x !== "none" && x !== "hidden") || "solid";
      s.border = {
        w: bw.map((n) => Math.min(1000, n)),
        c: [cs.borderTopColor, cs.borderRightColor, cs.borderBottomColor, cs.borderLeftColor],
        style: st === "dashed" || st === "dotted" ? st : "solid",
      };
      painted = true;
    }
    const radius = radiusOf(cs, box.w, box.h);
    if (radius) s.radius = radius;
    const shadows = shadowsOf(cs.boxShadow);
    if (shadows.length) {
      s.shadows = shadows;
      painted = true;
    }
    const op = parseFloat(cs.opacity);
    if (Number.isFinite(op) && op < 1) s.opacity = Math.max(0, op);
    if (/hidden|clip/.test(cs.overflowX) || /hidden|clip/.test(cs.overflowY)) s.clipsContent = true;
    const blur = (cs.filter || "").match(/blur\(\s*(-?\d*\.?\d+)px/);
    if (blur) s.blur = px(blur[1]);
    const backdrop = (cs.backdropFilter || "").match(/blur\(\s*(-?\d*\.?\d+)px/);
    if (backdrop) {
      s.backdropBlur = px(backdrop[1]);
      painted = true;
    }
    if (cs.transform && cs.transform !== "none") {
      s.transformed = true;
      counts.transformed++;
    }
    if (el.tagName.toLowerCase() === "body" || el.tagName.toLowerCase() === "html") painted = painted || !transparent(cs.backgroundColor);
    return { style: s, painted };
  }

  function fontOf(cs: CSSStyleDeclaration): Out {
    const families = (cs.fontFamily || "")
      .split(",")
      .map((f) => f.trim().replace(/^["']|["']$/g, "").slice(0, 80))
      .filter((f) => f.length > 0)
      .slice(0, 8);
    const ta = cs.textAlign;
    const align = ta === "center" || ta === "-webkit-center" ? "center" : ta === "right" || ta === "end" || ta === "-webkit-right" ? "right" : ta === "justify" ? "justify" : "left";
    const tt = cs.textTransform;
    const deco = cs.textDecorationLine || "";
    const weight = parseFloat(cs.fontWeight);
    return {
      families,
      size: px(cs.fontSize) || 16,
      weight: Number.isFinite(weight) ? weight : 400,
      italic: cs.fontStyle === "italic" || cs.fontStyle.indexOf("oblique") === 0,
      lineHeight: cs.lineHeight === "normal" ? null : px(cs.lineHeight) || null,
      letterSpacing: cs.letterSpacing === "normal" ? 0 : px(cs.letterSpacing),
      color: cs.color,
      align,
      transform: tt === "uppercase" || tt === "lowercase" || tt === "capitalize" ? tt : "none",
      decoration: deco.indexOf("underline") !== -1 ? "underline" : deco.indexOf("line-through") !== -1 ? "line-through" : "none",
    };
  }

  function clipText(t: string): string {
    if (t.length > o.maxText) {
      t = t.slice(0, o.maxText - 1) + "…";
      counts.cut.text = true;
    }
    if (t.length > textLeft) {
      t = textLeft > 1 ? t.slice(0, textLeft - 1) + "…" : "";
      counts.cut.text = true;
    }
    textLeft -= t.length;
    return t;
  }

  /** Texto como lo pinta CSS: `<br>` es salto, el espacio se colapsa según `white-space`. */
  function collapse(raw: string, ws: string): string {
    if (ws === "pre" || ws === "pre-wrap" || ws === "break-spaces") return raw.replace(/\u2028/g, "\n");
    if (ws === "pre-line") return raw.replace(/[ \t\f\r]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\u2028/g, "\n").trim();
    return raw.replace(/[ \t\n\f\r]+/g, " ").replace(/ ?\u2028 ?/g, "\n").trim();
  }

  /**
   * Texto de `node` con `<br>` como `br`. Cada nodo de texto que se pinta con símbolos (`-webkit-text-security`
   * efectivo en su elemento, C2) entra como una sola máscara fija: lo público de alrededor se conserva y del
   * protegido no sale ni el contenido ni la longitud.
   */
  function rawText(node: Node, br = "\u2028"): string {
    let out = "";
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let n: Node | null = walker.nextNode();
    while (n) {
      if (n.nodeType === 3) {
        const data = (n as Text).data;
        const parent = n.parentElement;
        out += parent && secured(getComputedStyle(parent)) ? mask(data) : data;
      } else if ((n as Element).tagName === "BR") out += br;
      n = walker.nextNode();
    }
    return out;
  }

  function rangeBox(target: Node): Box | null {
    const range = document.createRange();
    range.selectNodeContents(target);
    const rects = range.getClientRects();
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (let i = 0; i < rects.length; i++) {
      const q = rects[i];
      if (q.width <= 0 && q.height <= 0) continue;
      l = Math.min(l, q.left);
      t = Math.min(t, q.top);
      r = Math.max(r, q.right);
      b = Math.max(b, q.bottom);
    }
    if (!Number.isFinite(l)) return null;
    return boxOfRect({ left: l, top: t, width: r - l, height: b - t });
  }

  function countPseudo(el: Element): void {
    for (const p of ["::before", "::after"]) {
      const c = getComputedStyle(el, p).content;
      if (c && c !== "none" && c !== "normal") counts.pseudo++;
    }
  }

  /** ¿Solo hay texto y elementos en línea sin contenido propio (strong, em, a, span…)? */
  function inlineOnly(el: Element): boolean {
    const kids = el.children;
    for (let i = 0; i < kids.length; i++) {
      const k = kids[i];
      const tag = k.tagName.toLowerCase();
      if (tag === "br") continue;
      if (SKIP[tag]) continue;
      const d = getComputedStyle(k).display;
      if (d !== "inline" && d !== "contents") return false;
      if (tag === "img" || tag === "svg" || PLACEHOLDER[tag] || FIELD[tag]) return false;
      if (!inlineOnly(k)) return false;
    }
    return true;
  }

  function mixedStyle(el: Element, cs: CSSStyleDeclaration): boolean {
    const list = el.querySelectorAll("*");
    for (let i = 0; i < list.length; i++) {
      const k = getComputedStyle(list[i]);
      if (!(list[i].textContent || "").trim()) continue;
      if (k.fontWeight !== cs.fontWeight || k.fontStyle !== cs.fontStyle || k.color !== cs.color || k.fontSize !== cs.fontSize || k.textDecorationLine !== cs.textDecorationLine || k.fontFamily !== cs.fontFamily) return true;
    }
    return false;
  }

  /** Contenedor flex (para el auto layout): dirección, alineación, huecos y padding + borde por lado. */
  function flexOf(cs: CSSStyleDeclaration): Out | null {
    if (cs.display !== "flex" && cs.display !== "inline-flex") return null;
    const side = (p: string, b: string, st: string) => px(p) + (st === "none" || st === "hidden" ? 0 : px(b));
    const gap = (v: string) => (v === "normal" ? 0 : Math.max(0, px(v)));
    return {
      dir: cs.flexDirection,
      wrap: cs.flexWrap !== "nowrap",
      // Chrome reciente da `flow-start`/`flow-end`: los normaliza `parseWebTree` (`webFlexKeyword`), igual que en v2.
      align: cs.alignItems,
      justify: cs.justifyContent,
      gap: [gap(cs.rowGap), gap(cs.columnGap)],
      pad: [
        side(cs.paddingTop, cs.borderTopWidth, cs.borderTopStyle),
        side(cs.paddingRight, cs.borderRightWidth, cs.borderRightStyle),
        side(cs.paddingBottom, cs.borderBottomWidth, cs.borderBottomStyle),
        side(cs.paddingLeft, cs.borderLeftWidth, cs.borderLeftStyle),
      ].map((n) => r2(Math.max(0, n))),
    };
  }

  /**
   * Tramos de un texto con estilos mezclados: palabra a palabra (un `Range` cada una), juntando las seguidas del
   * mismo nodo de texto y la misma línea. `null` si hay demasiados (el texto queda con un solo estilo).
   */
  function runsOf(el: Element): Out[] | null {
    const out: Out[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let budget = o.maxRuns * 40; // palabras medidas como mucho
    type Cur = { node: Text; font: Out; text: string; l: number; t: number; r: number; b: number };
    let cur: Cur | null = null;
    const flush = () => {
      if (cur && cur.text.trim()) out.push({ text: cur.text, font: cur.font, box: boxOfRect({ left: cur.l, top: cur.t, width: cur.r - cur.l, height: cur.b - cur.t }) });
      cur = null;
    };
    for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
      const parent = n.parentElement;
      if (!parent || !n.data.trim()) continue;
      const pcs = getComputedStyle(parent);
      if (pcs.visibility === "hidden") continue;
      const font = fontOf(pcs);
      const hide = secured(pcs);
      const re = /\S+/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(n.data))) {
        if (--budget < 0 || out.length >= o.maxRuns) return null;
        range.setStart(n, m.index);
        range.setEnd(n, m.index + m[0].length);
        const rects = range.getClientRects();
        let q: DOMRect | null = null;
        for (let i = 0; i < rects.length; i++) if (rects[i].width > 0 && rects[i].height > 0) {
          q = rects[i];
          break;
        }
        if (!q) continue;
        const c = cur as Cur | null;
        if (c && c.node === n && Math.abs(q.top - c.t) < 1 && q.left >= c.l) {
          // Un texto secreto es una sola máscara por tramo: añadir una por palabra revelaría cuántas hay.
          if (!hide) c.text += " " + m[0];
          c.r = Math.max(c.r, q.right);
          c.b = Math.max(c.b, q.bottom);
        } else {
          flush();
          cur = { node: n, font, text: hide ? mask(m[0]) : m[0], l: q.left, t: q.top, r: q.right, b: q.bottom };
        }
      }
      flush();
    }
    flush();
    return out.length >= o.maxRuns ? null : out;
  }

  /**
   * ¿Pinta este estilo el texto con símbolos? (`-webkit-text-security` distinto de `none`, C2). Es heredado: el
   * estilo de un elemento ya cubre el texto suelto de sus hijos que no lo anulen.
   */
  function secured(cs: CSSStyleDeclaration): boolean {
    const v = cs.getPropertyValue("-webkit-text-security");
    return v !== "" && v !== "none";
  }

  /**
   * Texto que se ve con símbolos: ni su contenido ni su longitud salen (C2). Máscara fija (`WEB_SECRET_MASK`, la de
   * los campos y la de v2) en lugar de lo que no es espacio; los espacios de los bordes se conservan.
   */
  function mask(t: string): string {
    return /\S/u.test(t) ? t.replace(/^(\s*)[\s\S]*?(\s*)$/u, "$1••••••••$2") : t;
  }

  function fieldText(el: Element, tag: string, cs: CSSStyleDeclaration): { text: string; placeholder: boolean } {
    // Campo secreto (C2): contraseña o `<input>`/`<textarea>` con `-webkit-text-security`. Solo se mira si hay valor.
    const secret = (tag === "input" || tag === "textarea") && secured(cs);
    if (tag === "input") {
      const input = el as HTMLInputElement;
      const type = (input.getAttribute("type") || "text").toLowerCase();
      if (type === "checkbox" || type === "radio" || type === "range" || type === "color" || type === "file") return { text: "", placeholder: false };
      // Solo el atributo de la página (nadie escribe). Una contraseña nunca sale: se enmascara.
      const value = input.getAttribute("value") || "";
      if (type === "password" || secret) return value ? { text: "••••••••", placeholder: false } : { text: input.getAttribute("placeholder") || "", placeholder: true };
      if (type === "submit" || type === "button" || type === "reset") return { text: value || (type === "reset" ? "Reset" : "Enviar"), placeholder: false };
      return value ? { text: value, placeholder: false } : { text: input.getAttribute("placeholder") || "", placeholder: true };
    }
    if (tag === "textarea") {
      const value = el.textContent || "";
      if (secret) return value ? { text: "••••••••", placeholder: false } : { text: el.getAttribute("placeholder") || "", placeholder: true };
      return value ? { text: value, placeholder: false } : { text: el.getAttribute("placeholder") || "", placeholder: true };
    }
    if (tag === "select") {
      const sel = el as HTMLSelectElement;
      const opt = sel.options[sel.selectedIndex] || sel.options[0];
      // La opción elegida se pinta con el estilo del select (o el suyo): protegida, sale solo la máscara (C2).
      const label = opt ? rawText(opt, "") : "";
      return { text: secured(cs) || (opt && secured(getComputedStyle(opt))) ? mask(label) : label, placeholder: false };
    }
    // <button>: su texto con cada tramo protegido ya enmascarado (C2), sin saltos de `<br>` (como `textContent`).
    return { text: rawText(el, ""), placeholder: false };
  }

  function serializeSvg(el: SVGSVGElement, box: Box): number {
    if (svgs.length >= o.maxSvgs) return -1;
    const copy = el.cloneNode(true) as SVGSVGElement;
    const src = [el as Element].concat(Array.prototype.slice.call(el.querySelectorAll("*")));
    // Estilo computado materializado en la copia (pintura, `display`, `visibility`…: sin `<style>` ni `class` sus
    // reglas ya no aplicarían) y lista blanca (C2): fuera `title`, `desc`, `metadata`, `text`, `foreignObject`,
    // `script`, `style`, todo texto y los atributos que no son geometría, pintura o referencia interna; ids
    // renombrados. Misma función que v2 (`svgCopy.ts`), emparejando original y copia por posición.
    cleanSvg(copy, o, src);
    copy.setAttribute("width", String(box.w));
    copy.setAttribute("height", String(box.h));
    if (!copy.getAttribute("xmlns")) copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    const xml = new XMLSerializer().serializeToString(copy);
    if (xml.length > o.maxSvgChars) return -1;
    svgs.push(xml);
    return svgs.length - 1;
  }

  /** Nodos de `el` para su padre (0, 1 o varios si `display: contents`). */
  function visit(el: Element, depth: number, out: Out[]): void {
    const tag = el.tagName.toLowerCase();
    if (SKIP[tag]) return;
    if (visited >= o.maxVisited || nodes >= o.maxNodes) {
      counts.cut.nodes = true;
      return;
    }
    if (depth > o.maxDepth) {
      counts.cut.depth = true;
      return;
    }
    visited++;
    const cs = getComputedStyle(el);
    if (cs.display === "none") return;
    if (cs.display === "contents") {
      for (let i = 0; i < el.children.length; i++) visit(el.children[i], depth, out);
      return;
    }
    if (parseFloat(cs.opacity) === 0) return;
    const hidden = cs.visibility === "hidden" || cs.visibility === "collapse";
    const box = boxOfRect(el.getBoundingClientRect());
    // `sr-only` (caja ≤ 1×1 px que recorta): solo para lectores de pantalla; como v2 (`snapshotTree`), se poda.
    if (box.w <= 1 && box.h <= 1 && (cs.overflowX !== "visible" || cs.overflowY !== "visible")) return;
    if (box.y >= o.maxPageHeight) {
      counts.cut.height = true;
      return;
    }
    countPseudo(el);
    const short = tag.length <= 16 && /^[a-z0-9-]+$/.test(tag) ? tag : "div";

    if (!hidden && box.w > 0 && box.h > 0) {
      if (tag === "img") {
        const img = el as HTMLImageElement;
        if (!img.complete || img.naturalWidth === 0) counts.lazy++;
        const of = cs.objectFit;
        const s = styleOf(el, cs, box);
        nodes++;
        out.push({ k: "image", tag: short, box, style: s.style, image: imageIndex(img.currentSrc || img.src), fit: of === "cover" ? "cover" : of === "fill" ? "stretch" : "contain" });
        return;
      }
      if (tag === "svg") {
        const idx = serializeSvg(el as SVGSVGElement, box);
        if (idx !== -1) {
          nodes++;
          out.push({ k: "svg", box, svg: idx });
        }
        return;
      }
      if (PLACEHOLDER[tag]) {
        counts.placeholders++;
        nodes++;
        out.push({ k: "placeholder", tag, box });
        return;
      }
      if (fieldLeaf(tag, el)) {
        const f = fieldText(el, tag, cs);
        const s = styleOf(el, cs, box);
        nodes++;
        out.push({ k: "field", tag, box, style: s.style, text: clipText(collapse(f.text, tag === "textarea" ? "pre-wrap" : "normal")), font: fontOf(cs), placeholder: f.placeholder });
        return;
      }
    }
    if (tag === "svg" || PLACEHOLDER[tag] || fieldLeaf(tag, el) || tag === "img") return;

    const s = hidden ? { style: {}, painted: false } : styleOf(el, cs, box);
    const plain = !hidden && inlineOnly(el) ? collapse(rawText(el), cs.whiteSpace) : "";
    // `rawText` ya enmascara cada nodo de texto protegido (C2).
    const text = plain;
    if (text) {
      const tbox = rangeBox(el) || box;
      const mixed = mixedStyle(el, cs);
      const runs = mixed && nodes < o.maxNodes - o.maxRuns ? runsOf(el) : null;
      let node: Out;
      if (runs && runs.length > 0) {
        // El tope de texto se cobra una sola vez, en los tramos. `text` es el del bloque (con sus saltos de línea)
        // sin cobrar: `parseWebTree` (`webRunsText`) lo usa solo si coincide con los tramos.
        nodes += runs.length;
        for (const r of runs) r.text = clipText(r.text as string);
        node = { k: "text", tag: short, box: tbox, text: text.slice(0, o.maxText), font: fontOf(cs), mixed: false, runs };
      } else {
        if (mixed) counts.mixed++;
        node = { k: "text", tag: short, box: tbox, text: clipText(text), font: fontOf(cs), mixed };
      }
      if (!s.painted) {
        nodes++;
        out.push(node);
        return;
      }
      nodes += 2;
      out.push({ k: "box", tag: short, box, style: s.style, children: [node] });
      return;
    }

    const children: Out[] = [];
    const flex = hidden ? null : flexOf(cs);
    for (let n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 1) {
        const before = children.length;
        visit(n as Element, depth + 1, children);
        if (flex && children.length > before) {
          const pos = getComputedStyle(n as Element).position;
          if (pos === "absolute" || pos === "fixed") for (let i = before; i < children.length; i++) children[i].abs = true;
        }
      }
      else if (n.nodeType === 3 && !hidden && (n as Text).data.trim()) {
        // Texto suelto entre bloques: un nodo de texto con el estilo del padre.
        const loose = collapse((n as Text).data, cs.whiteSpace);
        const t = secured(cs) ? mask(loose) : loose;
        const tbox = t ? rangeBox(n) : null;
        if (t && tbox && nodes < o.maxNodes) {
          nodes++;
          children.push({ k: "text", tag: short, box: tbox, text: clipText(t), font: fontOf(cs), mixed: false });
        }
      }
    }
    if (hidden && children.length === 0) return;
    if ((box.w <= 0 || box.h <= 0) && children.length === 0) return;
    if (!s.painted && children.length === 0 && !s.style.clipsContent) return;
    nodes++;
    const boxNode: Out = { k: "box", tag: short, box, style: s.style, children };
    if (flex) boxNode.flex = flex;
    out.push(boxNode);
  }

  let rootEl: Element | null = null;
  if (o.selector) {
    try {
      rootEl = document.querySelector(o.selector);
    } catch {
      return JSON.stringify({ error: "selectorInvalid" });
    }
    if (!rootEl) return JSON.stringify({ error: "selectorMissing" });
  } else rootEl = body || root;

  const list: Out[] = [];
  visit(rootEl, 1, list);
  let top: Out | undefined = list.length === 1 ? list[0] : undefined;
  if (!o.selector && (!top || top.k !== "box")) {
    // Página entera: la raíz siempre es la caja del documento.
    top = { k: "box", tag: "body", box: { x: 0, y: 0, w: r2(pageW), h: r2(Math.min(measuredH, o.maxPageHeight)) }, style: {}, children: list };
  } else if (o.selector && !top) {
    if (list.length === 0) return JSON.stringify({ error: "selectorEmpty" });
    const r = rootEl.getBoundingClientRect();
    top = { k: "box", tag: "div", box: boxOfRect(r), style: {}, children: list };
  }
  if (!o.selector && top) {
    // La caja del body puede ser más baja que el documento (márgenes, absolutos): la raíz cubre la página.
    top.box = { x: 0, y: 0, w: r2(pageW), h: r2(Math.min(measuredH, o.maxPageHeight)) };
  }
  if (measuredH > o.maxPageHeight) counts.cut.height = true;

  // `@font-face` legibles (hojas en línea y del mismo origen, también las de CSSOM); las de otros orígenes las lee
  // el servidor de la respuesta.
  const faces: Out[] = [];
  let faceChars = 0;
  const sheets = document.styleSheets;
  for (let i = 0; i < sheets.length && faces.length < o.maxFaceRules; i++) {
    let rules: CSSRuleList | null = null;
    try {
      rules = sheets[i].cssRules;
    } catch {
      continue;
    }
    for (let j = 0; rules && j < rules.length && faces.length < o.maxFaceRules; j++) {
      const rule = rules[j];
      if (rule.type !== CSSRule.FONT_FACE_RULE) continue;
      const css = rule.cssText;
      if (faceChars + css.length > o.maxFaceChars) continue;
      faceChars += css.length;
      faces.push({ css, base: sheets[i].href || document.baseURI });
    }
  }

  const bodyBg = body ? getComputedStyle(body).backgroundColor : "";
  const htmlBg = getComputedStyle(root).backgroundColor;
  const bg = !transparent(bodyBg) ? bodyBg : !transparent(htmlBg) ? htmlBg : "rgb(255, 255, 255)";
  return JSON.stringify({
    v: 1,
    viewport: { w: window.innerWidth, h: window.innerHeight },
    page: { w: r2(pageW), h: r2(Math.min(measuredH, o.maxPageHeight)), measuredH: Math.round(measuredH), bg },
    root: top,
    images,
    svgs,
    counts,
    faces,
  });
}
