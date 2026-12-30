// Sprint 7 · HTML de un snapshot compartido: un archivo autocontenido, de solo lectura y sin JavaScript con todas las
// páginas del documento. Puro (sin Node, DOM ni React). Reutiliza el marcado del panel Código (`exportHtmlCode`, que
// no lleva `<head>`, scripts ni CDN) y lo envuelve en un documento propio: Lucide pasa a `<svg>` en línea, las
// fuentes van en `data:` (las de Google las resuelve el servidor desde su caché) y las imágenes solo pueden ser `data:`.
// Al final, `validateShareHtml` revisa el resultado con una lista blanca de etiquetas, atributos, enlaces y `url()`:
// lo que no encaje no se guarda (defensa en profundidad además del CSP y del sandbox de la respuesta).
import { cloneDocumentData } from "../model/clone.ts";
import { STATIC_SEMANTICS, type JavDocument, type JavNode, type JavPage, type ThemeModes } from "../model/types.ts";
import { ICON_PATH_PATTERN, type IconGlyph, type IconResolver } from "../render/iconSets.ts";
import { resolveColor } from "../render/resolve.ts";
import { defaultModes } from "../render/theme.ts";
import { DEFAULT_PAGE_BACKGROUND, escapeHtml, EXTERNAL_LINK_ATTRS, exportHtmlCode, STATIC_ROLES, usesBlend } from "./exportHtml.ts";

/** Marcador del `<header>` donde la vista del servidor pone el botón de descarga (en el archivo descargado no hay nada). */
export const SHARE_ACTIONS_MARK = "<!--jav-share-actions-->";

/** CSP del `<meta>` del archivo (también al abrirlo sin servidor). `sandbox` y `frame-ancestors` no valen en `<meta>`: van en la respuesta. */
export const SHARE_META_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";

/** Fondo de una página sin color propio: el papel Jav de siempre (como `exportHtml`). */
/** Margen alrededor del contenido de cada página. */
const PAD = 40;

/** Páginas que se enseñan: todas menos las ocultas de copias de librería (spec 032). */
export function snapshotPages(doc: JavDocument): JavPage[] {
  return doc.pages.filter((p) => !p.library);
}

/** Raíces de las páginas del snapshot con sus modos (para fuentes e iconos). */
export function snapshotRoots(doc: JavDocument): { node: JavNode; modes: ThemeModes }[] {
  const modes = defaultModes(doc);
  return snapshotPages(doc).flatMap((p) => p.children.map((node) => ({ node, modes })));
}

const LOOPBACK_HOST = /^(?:localhost|.*\.localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1?\]|\[::ffff:127(?:\.\d{1,3}){3}\]|\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\])$/i;

/** Enlace que puede seguir en el snapshot: externo http(s) (no a este equipo), mailto, tel o ancla. */
export function isShareableHref(href: string): boolean {
  if (/^#[\w-]{1,64}$/.test(href) || /^mailto:[^\s"'`<>\\{}]+$/.test(href) || /^tel:[+\d\s().-]{3,32}$/.test(href)) return true;
  if (!/^https?:\/\/[^\s"'`<>\\{}]+$/.test(href)) return false;
  try {
    const u = new URL(href);
    return (u.protocol === "http:" || u.protocol === "https:") && !LOOPBACK_HOST.test(u.hostname) && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** Marca de enlace sin destino de un tramo (no es un `href` seguro: sale subrayado, sin `<a>` ni dirección). */
const INERT_RUN_LINK = "#";

/**
 * Copia del documento lista para el snapshot: los enlaces que apuntan a este servidor (rutas `/…`, localhost,
 * 127.0.0.1…) se quitan, para que nada del archivo lleve de vuelta al editor, la API o a otros documentos.
 */
export function prepareShareDocument(doc: JavDocument): JavDocument {
  const out = cloneDocumentData(doc);
  const visit = (value: unknown, depth: number, inRuns = false) => {
    if (depth > 256 || !value || typeof value !== "object") return;
    if (Array.isArray(value)) return value.forEach((v) => visit(v, depth + 1, inRuns));
    const obj = value as Record<string, unknown>;
    if (typeof obj.href === "string" && !isShareableHref(obj.href)) {
      // U9: en un tramo, el destino se quita pero el trozo conserva su aspecto de enlace: `#` no es un `href`
      // seguro, así que el exportador lo escribe como `span` subrayado sin dirección (igual que el paquete React).
      if (inRuns) obj.href = INERT_RUN_LINK;
      else delete obj.href;
    }
    for (const [key, child] of Object.entries(obj)) visit(child, depth + 1, key === "textRuns");
  };
  visit(out.pages, 0);
  visit(out.variables, 0);
  return out;
}

/**
 * Capas con imágenes que no van dentro del documento (http(s) o rutas): el snapshot no las puede incluir sin pedirlas
 * a la red, así que se rechaza con sus nombres. Devuelve hasta `max` nombres y el total.
 */
export function remoteImageLayers(doc: JavDocument, max = 3): { names: string[]; count: number } {
  const names: string[] = [];
  let count = 0;
  const visit = (value: unknown, owner: string, depth: number) => {
    if (depth > 256 || !value || typeof value !== "object") return;
    if (Array.isArray(value)) return value.forEach((v) => visit(v, owner, depth + 1));
    const obj = value as Record<string, unknown>;
    const name = typeof obj.name === "string" && obj.name ? obj.name : typeof obj.id === "string" ? obj.id : owner;
    if (typeof obj.src === "string" && obj.src && !obj.src.startsWith("data:") && !obj.src.startsWith("$")) {
      count++;
      const short = name.length > 40 ? `${name.slice(0, 39)}…` : name;
      if (names.length < max && !names.includes(short)) names.push(short);
    }
    for (const child of Object.values(obj)) visit(child, name, depth + 1);
  };
  visit(doc.pages, "capa", 0);
  for (const [vname, v] of Object.entries(doc.variables)) {
    const values = [v.value, ...Object.values((v as { values?: Record<string, unknown> }).values ?? {})];
    for (const val of values) {
      if (typeof val === "string" && /^(?:https?:|\/|\.)/i.test(val)) {
        count++;
        if (names.length < max) names.push(`$${vname}`);
      }
    }
  }
  return { names, count };
}

const LUCIDE_I = /<i data-lucide="([a-z0-9-]{1,64})" style="width:100%;height:100%"><\/i>/g;

/** `<svg>` de Lucide (trazo 2, como `IconGlyph` del canvas). */
export function lucideSvg(glyph: IconGlyph): string {
  const paths = glyph.paths.filter((d) => ICON_PATH_PATTERN.test(d)).map((d) => `<path d="${escapeHtml(d)}"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${escapeHtml(glyph.viewBox)}" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths.join("")}</svg>`;
}

/** Cambia cada `<i data-lucide>` por su `<svg>`; lanza con los nombres que no se pudieron resolver. */
export function inlineLucide(markup: string, icons: IconResolver): string {
  const missing = new Set<string>();
  const out = markup.replace(LUCIDE_I, (all, name: string) => {
    const glyph = icons("lucide", name);
    if (!glyph || glyph.mode !== "stroke") {
      missing.add(name);
      return all;
    }
    return lucideSvg(glyph);
  });
  if (missing.size) throw new Error(`faltan los trazados de los iconos ${[...missing].map((n) => `lucide:${n}`).join(", ")}`);
  return out;
}

const finite = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Marcado de una página: sus raíces en sus posiciones, desplazadas para que lo de más arriba a la izquierda quede a `PAD`. */
function pageMarkup(doc: JavDocument, page: JavPage, icons: IconResolver): string {
  if (!page.children.length) return `<p class="jav-empty">Esta página está vacía.</p>`;
  const raw = exportHtmlCode(doc, { page: page.id }, false, "none", icons);
  const OPEN = `<div style="position:relative">\n`;
  if (!raw.startsWith(OPEN)) throw new Error("marcado de página inesperado");
  const minX = Math.min(0, ...page.children.map((n) => finite(n.x)));
  const minY = Math.min(0, ...page.children.map((n) => finite(n.y)));
  const isolate = page.children.some((n) => usesBlend(doc, n));
  const style = `position:absolute;left:${PAD - minX}px;top:${PAD - minY}px${isolate ? ";isolation:isolate" : ""}`;
  // Sin `target="_blank"`: la respuesta va en un sandbox sin ventanas emergentes; el enlace se abre en la misma pestaña.
  const body = raw.slice(OPEN.length).replaceAll(EXTERNAL_LINK_ATTRS, ' rel="noopener noreferrer"');
  return inlineLucide(`<div class="jav-canvas" style="${style}">\n${body}`, icons);
}

export interface ShareBody {
  /** Secciones de las páginas (y la navegación). */
  html: string;
  pages: number;
  /** Caracteres que pintan los textos (para elegir subconjuntos de fuentes). */
  chars: Set<number>;
}

/** Fecha corta y estable para la cabecera: `2026-11-06 14:05 UTC`. */
export function shareDate(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`;
}

const pageAnchor = (i: number) => `jav-p-${i + 1}`;

/**
 * Cuerpo del snapshot: cabecera (título, fecha, alcance), navegación entre páginas y una sección por página. Sin
 * JavaScript: se cambia de página con anclas (`:target`). La primera página va la última en el DOM para que se vea
 * sin ancla (`.jav-p:target ~ .jav-first` la oculta cuando se elige otra).
 */
export function renderShareBody(doc: JavDocument, icons: IconResolver, createdAt: string): ShareBody {
  const pages = snapshotPages(doc);
  const sections = pages.map((page, i) => {
    const bg = resolveColor(doc, page.background) ?? DEFAULT_PAGE_BACKGROUND;
    const cls = i === 0 ? "jav-p jav-first" : "jav-p";
    return `<section id="${pageAnchor(i)}" class="${cls}" aria-label="Página ${escapeHtml(page.name)}" style="background:${escapeHtml(bg)}">\n${pageMarkup(doc, page, icons)}\n</section>`;
  });
  // La primera, al final (ver arriba).
  const ordered = [...sections.slice(1), sections[0] ?? `<section class="jav-p jav-first"><p class="jav-empty">El documento no tiene páginas.</p></section>`];
  const nav = pages.length > 1
    ? `<nav class="jav-pages" aria-label="Páginas">${pages.map((p, i) => `<a href="#${pageAnchor(i)}">${escapeHtml(p.name)}</a>`).join("")}</nav>`
    : "";
  const count = pages.length === 1 ? "1 página" : `${pages.length} páginas`;
  const header = [
    `<header class="jav-bar"><div class="jav-row">`,
    `<div class="jav-meta"><strong>${escapeHtml(doc.name)}</strong>`,
    `<span>Snapshot de solo lectura · ${escapeHtml(shareDate(createdAt))} · ${count}</span>`,
    `<small>Copia fija de todo el documento: lo que se edite después no la cambia.</small></div>`,
    SHARE_ACTIONS_MARK,
    `</div>${nav}</header>`,
  ].join("");
  // La navegación va dentro de la cabecera fija: sigue a la vista al saltar de página con un ancla.
  const html = `${header}\n<main>\n${ordered.join("\n")}\n</main>`;
  return { html, pages: pages.length, chars: textChars(html) };
}

/** Caracteres del texto visible de un marcado (sin etiquetas ni comentarios, entidades de `escapeHtml` decodificadas). */
export function textChars(markup: string): Set<number> {
  const text = decodeEntities(markup.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]*>/g, ""));
  const out = new Set<number>();
  for (const ch of text) out.add(ch.codePointAt(0)!);
  return out;
}

const decodeEntities = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

// Hoja fija del envoltorio (sin `<` ni `>`: el validador comprueba que no aparezcan dentro de `<style>`).
const BASE_CSS = [
  "*{box-sizing:border-box}",
  "html,body{margin:0}",
  "body{background:#e7e6e1;color:#1d1d1f;font-family:Inter,system-ui,sans-serif}",
  ".jav-bar,.jav-pages,.jav-empty{font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}",
  ".jav-bar{position:sticky;top:0;z-index:2147483646;background:#ffffff;color:#1d1d1f;border-bottom:1px solid #d8d6cf}",
  ".jav-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:10px 16px}",
  ".jav-meta{display:flex;flex-direction:column;gap:2px;min-width:0}",
  ".jav-meta strong{font-size:14px;font-weight:600;overflow-wrap:anywhere}",
  ".jav-meta span{font-size:12px;color:#55534d}",
  ".jav-meta small{font-size:11px;color:#6b6962}",
  ".jav-dl{flex:none;display:inline-flex;align-items:center;height:32px;padding:0 12px;border-radius:8px;background:#1d1d1f;color:#ffffff;font-size:12px;font-weight:600;text-decoration:none}",
  ".jav-dl:focus-visible,.jav-pages a:focus-visible{outline:2px solid #2f6fed;outline-offset:2px}",
  ".jav-pages{display:flex;flex-wrap:wrap;gap:4px;padding:8px 16px;background:#f7f6f2;border-top:1px solid #d8d6cf}",
  ".jav-pages a{padding:4px 10px;border-radius:6px;color:#1d1d1f;font-size:12px;text-decoration:none}",
  ".jav-pages a:hover{background:#e7e6e1}",
  ".jav-p{display:none;position:relative;min-height:calc(100vh - 64px);overflow:visible;scroll-margin-top:100vh}",
  ".jav-p:target,.jav-first{display:block}",
  ".jav-p:target ~ .jav-first{display:none}",
  ".jav-empty{margin:0;padding:40px;font-size:13px;color:#6b6962}",
  "@media (prefers-color-scheme: dark){body{background:#1b1b1d}.jav-bar{background:#232326;color:#f2f2f0;border-color:#3a3a3e}.jav-meta span{color:#c4c3be}.jav-meta small{color:#a3a29d}.jav-dl{background:#f2f2f0;color:#1b1b1d}.jav-pages{background:#1f1f22;border-color:#3a3a3e}.jav-pages a{color:#f2f2f0}.jav-pages a:hover{background:#2c2c30}.jav-empty{color:#a3a29d}}",
  "@media (prefers-reduced-motion: reduce){*{scroll-behavior:auto}}",
].join("\n");

export interface ShareDocumentInput {
  title: string;
  body: ShareBody;
  /** `@font-face` ya formados (Google en `data:` y los propios del documento). */
  fontFaces: string[];
}

/** Documento completo del snapshot (lo que se guarda y se descarga). */
export function shareDocument({ title, body, fontFaces }: ShareDocumentInput): string {
  const fonts = fontFaces.length ? `<style>\n${fontFaces.join("\n")}\n</style>\n` : "";
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${SHARE_META_CSP}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Jav Design">
<title>${escapeHtml(title)} · Snapshot</title>
${fonts}<style>
${BASE_CSS}
</style>
</head>
<body>
${body.html}
</body>
</html>
`;
}

const TAGS = new Set(["html", "head", "meta", "title", "style", "body", "header", "nav", "main", "section", "div", "span", "a", "p", "strong", "em", "small", "svg", "path", ...STATIC_SEMANTICS]);
const ROLES: ReadonlySet<string> = new Set(STATIC_ROLES);
const VOID = new Set(["meta"]);
const ATTRS = new Set([
  "style", "class", "id", "lang", "charset", "name", "content", "http-equiv", "data-name", "aria-hidden", "aria-label", "href", "rel", "role", "aria-level",
  "xmlns", "viewbox", "width", "height", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "d",
]);
const IMAGE_URL = /^url\("data:image\/(?:png|jpe?g|gif|webp|avif|svg\+xml|bmp|x-icon|vnd\.microsoft\.icon|tiff|heic|heif);base64,[A-Za-z0-9+/=]+"\)$/i;
const FONT_URL = /^url\(data:font\/(?:woff2|woff|ttf|otf);base64,[A-Za-z0-9+/=]+\)$/;
const XMLNS = "http://www.w3.org/2000/svg";

export interface ShareCheck {
  /** `url()` de imágenes que no son `data:` (remotas o rutas). */
  remote: number;
  /** Cualquier otra cosa fuera de la lista blanca (con un motivo corto para el registro del servidor). */
  problems: string[];
}

/** `url(` de un texto CSS, con su argumento hasta el `)` que lo cierra (base64 y comillas no llevan paréntesis). */
function cssUrls(css: string): string[] {
  const out: string[] = [];
  const re = /url\(/gi;
  for (let m = re.exec(css); m; m = re.exec(css)) {
    const end = css.indexOf(")", m.index);
    out.push(end < 0 ? css.slice(m.index) : css.slice(m.index, end + 1));
  }
  return out;
}

const DANGEROUS_CSS = /\\|expression\s*\(|@import|javascript:|-moz-binding|(?<![-\w])behavior\s*:|image-set\s*\(|(?<![-\w])src\s*\(/i;

function checkStyle(css: string, kind: "attr" | "sheet", check: ShareCheck, responsive = false): void {
  if (DANGEROUS_CSS.test(css)) check.problems.push(`css peligroso en ${kind}`);
  const comparable = responsive ? css.replace(/@media \(width < (?:1024|768)px\)/g, "") : css;
  if (/[<>]/.test(comparable) && kind === "sheet") check.problems.push("< o > dentro de <style>");
  for (const u of cssUrls(css)) {
    if (kind === "sheet") {
      if (!FONT_URL.test(u) && !(responsive && IMAGE_URL.test(u))) {
        if (responsive && !/^url\(["']?data:/i.test(u)) check.remote++;
        else check.problems.push("url() no permitida en <style>");
      }
    } else if (!IMAGE_URL.test(u)) {
      if (/^url\("data:/i.test(u)) check.problems.push("url(data:) no permitida");
      else check.remote++;
    }
  }
}

/**
 * Revisa el HTML final con listas blancas: etiquetas, atributos (ningún `on*`), ids, enlaces, `url()` (solo
 * imágenes y fuentes en `data:`) y CSS. Pensado para la salida de `shareDocument` (texto y atributos escapados con
 * `escapeHtml`); cualquier `<` que no abra una etiqueta conocida es un problema.
 */
export function validateShareHtml(html: string, options: { responsive?: boolean; tables?: boolean } = {}): ShareCheck {
  const check: ShareCheck = { remote: 0, problems: [] };
  if (!html.startsWith("<!doctype html>\n")) check.problems.push("sin doctype");
  let rest = html.slice("<!doctype html>".length).replace(/<!--[\s\S]*?-->/g, "");
  if (rest.includes("<!--") || rest.includes("-->")) check.problems.push("comentario sin cerrar");
  // Contenido de `<style>`: aparte, para que su CSS no se lea como texto.
  rest = rest.replace(/<style>([\s\S]*?)<\/style>/g, (_all, css: string) => {
    checkStyle(css, "sheet", check, options.responsive);
    return "<style></style>";
  });
  let csp = 0;
  const stack: string[] = [];
  const TAG = /<(\/?)([A-Za-z][A-Za-z0-9-]*)([^<>]*)>/g;
  let last = 0;
  for (let m = TAG.exec(rest); m; m = TAG.exec(rest)) {
    if (/[<>]/.test(rest.slice(last, m.index))) check.problems.push("< o > sueltos en el texto");
    last = m.index + m[0].length;
    const [, closing, rawName, rawAttrs] = m;
    const name = rawName!.toLowerCase();
    const tableTag = options.tables === true && ["table", "colgroup", "col", "tbody", "tr", "th", "td"].includes(name);
    if (!TAGS.has(name) && !tableTag) {
      check.problems.push(`etiqueta no permitida: ${name.slice(0, 20)}`);
      continue;
    }
    if (closing) {
      if (rawAttrs!.trim()) check.problems.push("atributos en un cierre");
      if (stack.pop() !== name) check.problems.push(`cierre desparejado: ${name}`);
      continue;
    }
    const selfClosing = rawAttrs!.endsWith("/");
    const attrs = selfClosing ? rawAttrs!.slice(0, -1) : rawAttrs!;
    const ATTR = /\s+([A-Za-z][A-Za-z0-9:-]*)(?:="([^"]*)")?/y;
    let pos = 0;
    let role = "", headingLevel = "";
    const seen = new Set<string>();
    for (ATTR.lastIndex = 0; pos < attrs.length; ) {
      ATTR.lastIndex = pos;
      const a = ATTR.exec(attrs);
      if (!a) {
        if (attrs.slice(pos).trim()) check.problems.push(`atributos ilegibles en ${name}`);
        break;
      }
      pos = ATTR.lastIndex;
      const attr = a[1]!.toLowerCase();
      const value = decodeEntities(a[2] ?? "");
      if (!ATTRS.has(attr) && !(options.tables && name === "th" && attr === "scope" && value === "col")) check.problems.push(`atributo no permitido: ${attr.slice(0, 30)}`);
      if (seen.has(attr)) check.problems.push(`atributo repetido: ${attr}`);
      seen.add(attr);
      if (/&(?!amp;|lt;|gt;|quot;)/.test(a[2] ?? "")) check.problems.push("entidad no esperada en un atributo");
      if (attr === "style") checkStyle(value, "attr", check);
      if (attr === "href" && !(name === "a" && isShareableHref(value))) check.problems.push("enlace no permitido");
      if (attr === "id" && !/^jav-p-\d{1,4}$/.test(value)) check.problems.push("id no permitido");
      if (attr === "xmlns" && value !== XMLNS) check.problems.push("xmlns no permitido");
      if (attr === "http-equiv") {
        if (value.toLowerCase() !== "content-security-policy") check.problems.push("http-equiv no permitido");
        else csp++;
      }
      if (attr === "content" && seen.has("http-equiv") && value !== SHARE_META_CSP) check.problems.push("CSP del meta alterada");
      if (attr === "rel" && value !== "noopener noreferrer") check.problems.push("rel no permitido");
      if (attr === "role") {
        role = value;
        if (name !== "div" || !ROLES.has(role)) check.problems.push("rol no permitido");
      }
      if (attr === "aria-level") headingLevel = value;
    }
    if (role === "heading" ? !/^[1-6]$/.test(headingLevel) : seen.has("aria-level")) check.problems.push("nivel de encabezado no permitido");
    if (!selfClosing && !VOID.has(name) && !(options.tables && name === "col")) stack.push(name);
  }
  if (/[<>]/.test(rest.slice(last))) check.problems.push("< o > sueltos al final");
  if (stack.length) check.problems.push("etiquetas sin cerrar");
  if (csp !== 1) check.problems.push("falta el CSP del meta");
  return check;
}
