/** Serializador de SVG estático. Solo acepta geometría, referencias internas y recursos pasivos incrustados. */
export const SVG_MIME = "image/svg+xml";

const tags = new Set(["g", "svg", "defs", "rect", "ellipse", "circle", "path", "line", "polyline", "polygon", "text", "tspan", "textPath",
  "clipPath", "image", "linearGradient", "radialGradient", "stop"]);
const geometry = new Set(["x", "y", "width", "height", "rx", "ry", "cx", "cy", "r", "x1", "y1", "x2", "y2",
  "viewBox", "opacity", "stroke-width", "stroke-dasharray", "stroke-dashoffset", "stroke-miterlimit", "fill-opacity",
  "stroke-opacity", "offset", "stop-opacity", "font-size", "font-weight", "letter-spacing", "word-spacing", "startOffset", "textLength"]);
const keywords = new Set(["fill-rule", "clip-rule", "stroke-linecap", "stroke-linejoin", "gradientUnits", "preserveAspectRatio",
  "font-style", "text-decoration", "direction", "unicode-bidi", "text-anchor", "overflow", "lengthAdjust"]);
const paints = new Set(["fill", "stroke", "color", "stop-color"]);
const fragment = /^#[A-Za-z0-9_:-]+$/;
const internalUrl = /^url\(#[A-Za-z0-9_:-]+\)$/;
const dataImage = /^data:image\/(?:png|jpeg|gif|webp|avif|bmp);base64,[A-Za-z0-9+/]+={0,2}$/i;
const dataFont = /^data:font\/(?:woff2?|ttf|otf);base64,[A-Za-z0-9+/]+={0,2}$/i;

export const xml = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/gu, "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);

function safeAttribute(tag: string, key: string, value: string) {
  if (geometry.has(key)) return /^[-+\deE.,% ]+$/.test(value);
  if (keywords.has(key)) return /^[\w -]+$/.test(value);
  if (paints.has(key)) return internalUrl.test(value) || /^(?:#[\da-f]{3,8}|[a-z]+|(?:rgba?|hsla?|hwb|color|oklch|oklab|lch|lab)\([\w .,%+/\-]+\))$/i.test(value);
  if (key === "clip-path") return internalUrl.test(value);
  if (key === "d" || key === "points") return /^[MmLlHhVvCcSsQqTtAaZzeE0-9\s.,+-]+$/.test(value);
  if (key === "transform" || key === "gradientTransform") return /^(?:(?:matrix|translate|scale|rotate|skewX|skewY)\([-+\deE., ]+\) *)+$/.test(value);
  if (key === "id") return fragment.test(`#${value}`);
  if (key === "href") return tag === "image" ? dataImage.test(value) : tag === "textPath" && fragment.test(value);
  if (key === "font-family") return /^[\w .,'"-]+$/.test(value);
  return false;
}

export function svgTag(tag: string, attrs: Record<string, string | number | undefined> = {}, content?: string): string {
  if (!tags.has(tag)) throw new Error("Elemento SVG no admitido");
  const attributes = Object.entries(attrs)
    .flatMap(([key, raw]) => {
      const value = typeof raw === "number" && Number.isFinite(raw) ? String(Math.round(raw * 10000) / 10000) : String(raw);
      return raw !== undefined && safeAttribute(tag, key, value) ? [` ${key}="${xml(value)}"`] : [];
    }).join("");
  return content === undefined ? `<${tag}${attributes}/>` : `<${tag}${attributes}>${content}</${tag}>`;
}

export interface SvgFontFace {
  family: string;
  data: string;
  weight: string;
  style: string;
  unicodeRange?: string;
}

/** Si un `unicode-range` cubre algún carácter usado. Sin rango (o ilegible) cubre todo. */
export function rangeCovers(range: string | undefined, used: ReadonlySet<number>): boolean {
  if (!range?.trim()) return true;
  return range.split(",").some(part => {
    const m = /^U\+([\da-f?]{1,6})(?:-([\da-f]{1,6}))?$/i.exec(part.trim());
    if (!m) return true;
    const from = parseInt(m[1]!.replace(/\?/g, "0"), 16), to = parseInt(m[2] ?? m[1]!.replace(/\?/g, "f"), 16);
    for (const code of used) if (code >= from && code <= to) return true;
    return false;
  });
}

/** Caracteres del texto de un cuerpo SVG ya serializado (las cinco entidades de `xml` son ASCII). */
export function svgTextCodes(body: string): Set<number> {
  const used = new Set<number>([32]);
  const plain = body.replace(/<[^>]*>/g, "").replace(/&(amp|lt|gt|quot|apos);/g, (_, n: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[n]!);
  for (const c of plain) used.add(c.codePointAt(0)!);
  return used;
}

export function svgDocument(box: { x: number; y: number; width: number; height: number }, body: string,
  options: { width?: number; height?: number; fonts?: readonly SvgFontFace[]; warnings?: readonly string[] } = {}): string {
  const { x, y, width, height } = box;
  if (![x, y, width, height, options.width ?? width, options.height ?? height].every(Number.isFinite)
    || Math.min(width, height, options.width ?? width, options.height ?? height) <= 0) throw new Error("El SVG no tiene un tamaño válido");
  const fonts = (options.fonts ?? []).flatMap(f => {
    if (!/^[A-Za-z0-9 ._-]{1,64}$/.test(f.family) || !dataFont.test(f.data)
      || !/^(?:normal|bold|\d{1,4}(?: \d{1,4})?)$/.test(f.weight) || !/^(?:normal|italic|oblique)$/.test(f.style)) return [];
    const range = f.unicodeRange && /^[Uu0-9a-fA-F+?, -]+$/.test(f.unicodeRange) ? `unicode-range:${f.unicodeRange};` : "";
    return [`@font-face{font-family:"${f.family}";src:url(${f.data});font-weight:${f.weight};font-style:${f.style};font-display:swap;${range}}`];
  }).join("");
  const desc = options.warnings?.length ? `<desc>${xml(options.warnings.join("\n"))}</desc>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${options.width ?? width}" height="${options.height ?? height}" viewBox="${x} ${y} ${width} ${height}" xml:space="preserve">${desc}${fonts ? `<style>${fonts}</style>` : ""}${body}</svg>`;
}

export function svgImage(href: string, x: number, y: number, width: number, height: number) {
  if (!dataImage.test(href)) throw new Error("La imagen SVG debe estar incrustada en un formato ráster seguro");
  return svgTag("image", { href, x, y, width, height, preserveAspectRatio: "none" });
}

/** Separa listas CSS conservando las comas de funciones y URL entre comillas. */
export function cssItems(value: string): string[] {
  const items: string[] = [];
  let start = 0, depth = 0, quote = "";
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!;
    if (c === "\\") { i++; continue; }
    if (quote) { if (c === quote) quote = ""; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) {
      items.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  return [...items, value.slice(start).trim()];
}

export function svgGradient(css: string, id: string, width: number, height: number): string | null {
  const match = /^(linear|radial)-gradient\((.*)\)$/.exec(css);
  if (!match) return null;
  const [head, ...rest] = cssItems(match[2]!);
  const linear = match[1] === "linear";
  const angle = /^(-?[\d.]+)deg$/.exec(head!);
  const direction = /^to (top|bottom|left|right)(?: (top|bottom|left|right))?$/.exec(head!);
  const radial = /^(?:ellipse )?([\d.]+)% ([\d.]+)% at ([\d.]+)% ([\d.]+)%$/.exec(head!);
  if (!linear && !radial || /\bin\s+[a-z]/.test(head!)) return null;
  const stops = angle || radial || direction ? rest : [head!, ...rest];
  const values = stops.map(stop => {
    const m = /^(.*?)(?:\s+([\d.]+)%)?$/.exec(stop);
    return { color: m?.[1] ?? "", offset: m?.[2] === undefined ? undefined : Number(m[2]) / 100 };
  });
  if (values.length < 2 || values.some(v => !safeAttribute("stop", "stop-color", v.color))) return null;
  values[0]!.offset ??= 0;
  values[values.length - 1]!.offset ??= 1;
  let previous = 0;
  for (let i = 1; i < values.length; i++) {
    if (values[i]!.offset === undefined) continue;
    const first = values[previous]!.offset!;
    const last = Math.max(first, values[i]!.offset!);
    for (let j = previous + 1; j <= i; j++) values[j]!.offset = first + (last - first) * (j - previous) / (i - previous);
    previous = i;
  }
  const body = values.map(v => svgTag("stop", { offset: v.offset, "stop-color": v.color })).join("");
  const attrs = { id, gradientUnits: "userSpaceOnUse" };
  if (radial) {
    const [rx, ry, cx, cy] = radial.slice(1).map(Number);
    return svgTag("radialGradient", { ...attrs, cx: 0, cy: 0, r: 1,
      gradientTransform: `translate(${width * cx! / 100} ${height * cy! / 100}) scale(${width * rx! / 100} ${height * ry! / 100})` }, body);
  }
  const radians = Number(angle?.[1] ?? 180) * Math.PI / 180;
  const horizontal = direction?.includes("right") ? 1 : direction?.includes("left") ? -1 : 0;
  const vertical = direction?.includes("bottom") ? 1 : direction?.includes("top") ? -1 : 0;
  const diagonal = Math.hypot(width, height);
  const dx = direction ? horizontal * (vertical ? height / diagonal : 1) : Math.sin(radians);
  const dy = direction ? vertical * (horizontal ? width / diagonal : 1) : -Math.cos(radians);
  const length = Math.abs(dx) * width + Math.abs(dy) * height;
  return svgTag("linearGradient", { ...attrs, x1: (width - dx * length) / 2, y1: (height - dy * length) / 2,
    x2: (width + dx * length) / 2, y2: (height + dy * length) / 2 }, body);
}
