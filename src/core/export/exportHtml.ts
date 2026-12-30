import { rotatedAabb } from "../model/transform.ts";
import { textSegments, type TextRun } from "../model/textRuns.ts";
import { tableMarkup } from "./table.ts";
import { pathTextHtml } from "./pathText.ts";
import { projectChart, chartSvg } from "../render/chart.ts";
import { projectTable } from "../render/table.ts";
import { prepareResponsiveExport, responsiveClass, responsiveStyleTag } from "./responsive.ts";
import { isVector } from "../model/vector.ts";
import { blendOf } from "../render/cssPrimitives.ts";
import { canonicalIcon, FALLBACK_ICON } from "../render/icons.ts";
import { resolvePage } from "../model/pages.ts";
import { expandInstance, resolveColor, resolveValue } from "../render/resolve.ts";
import { commentSafe, isSafeHref } from "../model/safe.ts";
import { cssText, DEFAULT_FONT, nodeLayers, nodeStyle, parentLayoutOf, textClampStyle } from "../render/style.ts";
import { locate } from "../model/tree.ts";
import { applyTheme, defaultModes, modesAt } from "../render/theme.ts";
import { type JavDocument, type JavNode, type JavPage, type ParentLayout, type ThemeModes } from "../model/types.ts";
import { staticSemantics } from "./semantics.ts";
import { googleFont } from "../render/googleFonts.ts";
import { fmt as num } from "../model/path.ts";
import { VECTOR_SVG_BASE, vectorRender, type VectorRender } from "../render/vector.ts";
import { webkitMaskCss } from "../render/mask.ts";
import { fontFaceCss, fontUsage, googleEntries, googleHref, isDocumentFamily } from "./fonts.ts";
import type { CodeTarget, LayerAttrs } from "./code.ts";
import { slotHostId } from "../model/slots.ts";
import { ICON_PATH_PATTERN, ICON_SET_INFO, iconSetOf, type IconGlyph, type IconResolver } from "../render/iconSets.ts";
import type { IconSetId } from "../model/types.ts";

const LUCIDE_CDN = "https://unpkg.com/lucide@1.62.0/dist/umd/lucide.min.js";
/** SRI del archivo exacto: si el CDN sirviera otra cosa, el navegador no lo ejecuta. Recalcúlalo al cambiar de versión. */
const LUCIDE_SRI = "sha384-KbBG+Cdzk6eN6IszNtkSQeU6IJq84TBpyLQN+W8Fn8y0QNsTNiB+j8vFW5Rn1SGZ";

export const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Texto seguro dentro de `<!-- … -->`: una línea, escapado y sin `--` (que podría cerrar o invalidar el comentario). */
export const htmlComment = (s: string) => escapeHtml(commentSafe(s)).replace(/-{2,}/g, (m) => m.split("").join(" "));

/** Enlace exportable: solo en textos y frames, con un `href` de la lista blanca. */
export function linkOf(node: JavNode): string | null {
  return (node.type === "text" || node.type === "frame") && isSafeHref(node.href) ? node.href : null;
}

/** Fondo de página por defecto en las exportaciones (el «papel» del lienzo de Jav). */
export const DEFAULT_PAGE_BACKGROUND = "#f4f3ef";

/** Tras el `href` de un enlace externo: otra pestaña, sin acceso a `window.opener`. */
export const EXTERNAL_LINK_ATTRS = ' target="_blank" rel="noopener noreferrer"';
export const isExternalHref = (href: string) => /^https?:/i.test(href);

/** Atributos de `<a>`: los externos abren en otra pestaña sin dar acceso a `window.opener`. */
const linkAttrs = (href: string) => ` href="${escapeHtml(href)}"${isExternalHref(href) ? EXTERNAL_LINK_ATTRS : ""}`;


/**
 * Algún nodo del subárbol (instancias expandidas) tiene un `blendMode` distinto de "normal": lo exportado se
 * aísla para que la fusión no mezcle con el fondo de la página (spec 012, D7).
 */
export function usesBlend(doc: JavDocument, node: JavNode, depth = 0): boolean {
  if (depth > 64) return false;
  const concrete = node.type === "instance" ? (expandInstance(doc, node) ?? node) : node;
  if (blendOf(concrete.blendMode)) return true;
  return (concrete.children ?? []).some((c) => usesBlend(doc, c, depth + 1));
}

const NO_LAYER_ATTRS: LayerAttrs = "none";

/**
 * Atributo que identifica la capa de un elemento (spec 028 · D3): su nombre (o su id si no tiene) o su id.
 * Ambos son datos del documento: siempre escapados.
 */
export function layerAttr(node: JavNode, mode: LayerAttrs): string {
  if (mode === "names") return ` data-layer="${escapeHtml(node.name ?? node.id)}"`;
  if (mode === "ids") return ` data-jav-id="${escapeHtml(node.id)}"`;
  return "";
}

/** Contenido de un texto: con `maxLines` en un span con line-clamp; en responsive, con su clase. */
function textInner(node: JavNode, responsive: boolean, html: string): string {
  const clamp = textClampStyle(node);
  return responsive ? `<span class="${responsiveClass(node.id + "#text")}">${html}</span>` : clamp ? `<span style="${escapeHtml(cssText(clamp))}">${html}</span>` : html;
}

/**
 * U9 · texto con tramos en HTML: `<a>` > `<strong>` > `<em>` con estilos explícitos (el peso 700 y la cursiva del
 * lienzo, no los relativos del navegador); quitar una marca del nodo es un `span` con peso 400 o estilo normal.
 * Un enlace de tramo dentro de un enlace (del nodo o de un antepasado) se escribe sin `<a>` y lo indica
 * `omittedLink`, que el llamador declara con un comentario.
 */
export function runsHtml(text: string, runs: readonly TextRun[] | undefined, linksAllowed: boolean): { html: string; omittedLink: boolean } {
  if (!runs?.length) return { html: escapeHtml(text), omittedLink: false };
  let omittedLink = false;
  const html = textSegments(text, runs).map((seg) => {
    let out = escapeHtml(seg.text);
    if (seg.italic === true) out = `<em style="font-style:italic">${out}</em>`;
    else if (seg.italic === false) out = `<span style="font-style:normal">${out}</span>`;
    if (seg.bold === true) out = `<strong style="font-weight:700">${out}</strong>`;
    else if (seg.bold === false) out = `<span style="font-weight:400">${out}</span>`;
    if (seg.href !== undefined) {
      if (linksAllowed && isSafeHref(seg.href)) out = `<a${linkAttrs(seg.href)} style="color:inherit;text-decoration-line:underline">${out}</a>`;
      else {
        if (!linksAllowed) omittedLink = true;
        out = `<span style="text-decoration-line:underline">${out}</span>`;
      }
    }
    return out;
  }).join("");
  // Un solo contenedor en línea: con alineación vertical el texto es `flex` y cada trozo sería un elemento flex.
  return { html: `<span>${html}</span>`, omittedLink };
}

/** Un enlace dentro de otro no vale en HTML: se omite el de dentro y se deja este aviso. */
export const OMITTED_LINK_NOTE = "enlace omitido: dentro de otro enlace";
const OMITTED_LINK = `<!-- ${OMITTED_LINK_NOTE} -->`;
const OMITTED_RUN_LINK = `<!-- enlace de un tramo omitido: el texto ya está dentro de otro enlace -->`;

// ── Iconos Material y Phosphor en línea (spec 033 · D9) ─────────────────

/**
 * Iconos de una exportación: el resolutor (glifos ya precargados), las familias en línea usadas (para la
 * atribución) y los que faltan (se lanza al terminar, con todos). Lucide no lo usa: va con `<i data-lucide>`.
 */
export interface IconUse {
  resolve?: IconResolver;
  used: Set<IconSetId>;
  missing: string[];
}

export const iconUse = (resolve?: IconResolver): IconUse => ({ resolve, used: new Set(), missing: [] });

/** Glifo (canónico o reserva) de un icono que no es Lucide; null si no está precargado (queda apuntado en `missing`). */
export function iconGlyphOf(use: IconUse, set: IconSetId, name: string | undefined): IconGlyph | null {
  use.used.add(set);
  const glyph = use.resolve?.(set, name ?? "") ?? null;
  if (!glyph) {
    const key = `${set}:${name ?? ""}`;
    if (!use.missing.includes(key)) use.missing.push(key);
  }
  return glyph;
}

/** Lanza si a la exportación le faltó algún glifo (lista todos). */
export function assertIconGlyphs(use: IconUse): void {
  if (use.missing.length) throw new Error(`faltan los trazados de los iconos ${use.missing.join(", ")}; precárgalos con preloadIconGlyphs`);
}

/** `<svg>` en línea de un glifo de relleno: `viewBox` y `d` escapados (los `d` casan además ICON_PATH_PATTERN). */
export function inlineIconSvg(glyph: IconGlyph): string {
  const paths = glyph.paths.filter((d) => ICON_PATH_PATTERN.test(d)).map((d) => `<path d="${escapeHtml(d)}"/>`);
  return `<svg viewBox="${escapeHtml(glyph.viewBox)}" fill="currentColor" aria-hidden="true" style="width:100%;height:100%">${paths.join("")}</svg>`;
}

/** Atribución del `<head>` con las familias en línea usadas (vacía si ninguna): `<!-- Iconos: Material Symbols (Google, Apache-2.0) · Phosphor (MIT) -->`. */
export function iconAttribution(used: ReadonlySet<IconSetId>): string {
  const parts = [
    ...(used.has("material") ? [`${ICON_SET_INFO.material.name} (Google, ${ICON_SET_INFO.material.license})`] : []),
    ...(used.has("phosphor") ? [`${ICON_SET_INFO.phosphor.name} (${ICON_SET_INFO.phosphor.license})`] : []),
  ];
  return parts.length ? `  <!-- Iconos: ${parts.join(" · ")} -->` : "";
}

/** `head` con la atribución de iconos delante; sin familias en línea, `head` tal cual (byte a byte). */
const withIconHead = (head: string, use: IconUse) => [iconAttribution(use.used), head].filter(Boolean).join("\n");

export const STATIC_ROLES = ["heading", "paragraph", "list", "listitem", "img"] as const;

function renderedSemantics(node: JavNode, link: string | null): { tag: string; attrs: string } {
  const { tag, attrs } = staticSemantics(node, link);
  return { tag, attrs: (link ? linkAttrs(link) : "") + attrs.map(([k, v]) => ` ${k}="${escapeHtml(v)}"`).join("") };
}

/**
 * HTML estático de un nodo. `modes` son los modos heredados del padre: cada nodo se resuelve con sus
 * modos efectivos (los heredados ⊕ su `theme`), igual que en el canvas. `inLink`: ya hay un `<a>` arriba
 * (un `<a>` dentro de otro no es HTML válido, así que el interior se exporta sin enlace).
 */
function render(doc: JavDocument, node: JavNode, parentLayout: ParentLayout, indent: string, modes: ThemeModes, inLink = false, layers = NO_LAYER_ATTRS, icons: IconUse = iconUse(), responsiveExport?: ReturnType<typeof prepareResponsiveExport>): string {
  const source = node.type === "instance" ? expandInstance(doc, node) : node;
  const concrete = source ? projectChart(projectTable(source)) : null;
  if (!concrete) return `${indent}<!-- instancia sin componente: ${escapeHtml(node.id)} -->`;
  const css = nodeStyle(doc, concrete, parentLayout, modes);
  // Grupo de máscara de imagen (spec 023 · D8): también con prefijo para navegadores sin `mask-*`.
  if (concrete.type === "group" && css.maskImage !== undefined) Object.assign(css, webkitMaskCss(css));
  const own = applyTheme(doc, modes, concrete.theme);
  const responsive = responsiveExport?.ids.has(concrete.id)??false;
  const responsiveAttr = responsive ? ` class="${responsiveClass(concrete.id)}"` : "";
  const name = responsiveAttr + (concrete.name ? ` data-name="${escapeHtml(concrete.name)}"` : "") + layerAttr(concrete, layers);
  const href = linkOf(concrete);
  const link = href && !inLink ? href : null;
  const omitted = href && inLink ? `${indent}${OMITTED_LINK}\n` : "";
  // `<a>` es inline: sin `display` propio, como el `<div>` al que sustituye.
  if (link && css.display === undefined) css.display = "block";
  // Sin el subrayado ni el azul del navegador: el enlace se ve como en el canvas (Tailwind hace lo mismo en React).
  if (link && css.textDecorationLine === undefined) css.textDecoration = "none";
  if (link && css.color === undefined) css.color = "inherit";
  const { tag, attrs } = renderedSemantics(concrete, link);
  if (tag === "p" || /^h[1-6]$/.test(tag)) css.margin = 0;
  const style = cssText(css);
  const open = `<${tag}${attrs} style="${escapeHtml(style)}"${name}>`;

  if (concrete.type === "text") {
    const rich = runsHtml(concrete.text ?? "", concrete.textRuns, !(inLink || link !== null));
    const text = rich.html;
    if (rich.omittedLink) return `${omitted}${indent}${OMITTED_RUN_LINK}\n${indent}${open}${textInner(concrete, responsive, text)}</${tag}>`;
    return `${omitted}${indent}${open}${textInner(concrete, responsive, text)}</${tag}>`;
  }
  const resolvedIcon = concrete.type === "icon" ? resolveValue(doc, concrete.icon, own) : undefined;
  const iconName = typeof resolvedIcon === "string" ? resolvedIcon : undefined;
  if (concrete.type === "icon" && iconSetOf(concrete) !== "lucide") {
    // Material y Phosphor (spec 033 · D9): `<svg>` en línea desde los datos, sin red.
    const glyph = iconGlyphOf(icons, iconSetOf(concrete), iconName);
    return `${indent}<div style="${escapeHtml(style)}"${name}>${glyph ? inlineIconSvg(glyph) : ""}</div>`;
  }
  if (concrete.type === "icon") {
    // Lucide ignora nombres que no conoce y el icono quedaría vacío: siempre un canónico o el de reserva.
    const icon = canonicalIcon(iconName) ?? FALLBACK_ICON;
    return `${indent}<div style="${escapeHtml(style)}"${name}><i data-lucide="${escapeHtml(icon)}" style="width:100%;height:100%"></i></div>`;
  }
  if (isVector(concrete)) {
    const v = vectorRender(doc, concrete, modes);
    const inner = v ? vectorHtml(v, indent + "  ", `jav-path-${encodeURIComponent(concrete.id)}`) : "";
    return inner ? `${indent}${open}\n${inner}\n${indent}</${tag}>` : `${indent}${open}</${tag}>`;
  }
  // Modo capas (spec 012, D3): un `div` por capa de relleno, de abajo arriba, antes que los hijos. `z-index:-1` (viene de `fillCss`)
  // (dentro del `isolation:isolate` del nodo): debajo de los hijos y del `outline` discontinuo, como en React.
  const responsiveLayerCount=responsiveExport?.ids.has(concrete.id)?responsiveExport.layerCounts.get(concrete.id)??0:0;
  const paintLayers = responsiveLayerCount ? Array.from({length:responsiveLayerCount},(_,i)=>`${indent}  <div aria-hidden="true" class="${responsiveClass(concrete.id+'#paint'+i)}"></div>`) : (nodeLayers(doc, concrete, parentLayout, modes) ?? []).map(
    (l) => `${indent}  <div aria-hidden="true" style="${escapeHtml(cssText(l))}"></div>`,
  );
  if (source?.chart) return `${omitted}${indent}${open}${paintLayers.join("")}${chartSvg(source)}</${tag}>`;
  if (source?.type === "table" && source.table) return `${omitted}${indent}${open}${paintLayers.join("")}${tableMarkup(doc, source, own)}</${tag}>`;
  const children = [
    ...paintLayers,
    ...(concrete.children ?? []).map((c) => render(doc, c, parentLayoutOf(concrete), indent + "  ", own, inLink || link !== null, layers, icons, responsiveExport)),
  ].join("\n");
  return children ? `${omitted}${indent}${open}\n${children}\n${indent}</${tag}>` : `${omitted}${indent}${open}</${tag}>`;
}

/**
 * Interior de un vector (spec 020 · D3): `div` del relleno (o una por capa) con `clip-path: path(…)` y un `<svg>`
 * con los bordes (de abajo arriba) y los remates. Los `d` salen de `pathD`; todo atributo pasa por `escapeHtml`.
 */
function vectorHtml(v: VectorRender, indent: string, id: string): string {
  const lines = (v.layers ?? (v.fill ? [v.fill] : [])).map((l) => `${indent}<div aria-hidden="true" style="${escapeHtml(cssText(l))}"></div>`);
  const attr = (name: string, value: string | number) => ` ${name}="${escapeHtml(String(value))}"`;
  const paths = [
    ...v.strokes.map(
      (s) =>
        `<path${attr("d", s.d)}${attr("stroke", s.color)}${attr("stroke-width", num(s.width))}` +
        `${s.cap !== "butt" ? attr("stroke-linecap", s.cap) : ""}${s.join !== "miter" ? attr("stroke-linejoin", s.join) : ""}` +
        `${s.dash ? attr("stroke-dasharray", s.dash) : ""}/>`,
    ),
    ...v.arrows.map((a) =>
      a.fill
        ? `<path${attr("d", a.d)}${attr("fill", a.fill)}/>`
        : `<path${attr("d", a.d)}${attr("stroke", a.stroke ?? "none")}${attr("stroke-width", num(a.width))}` +
          `${a.cap !== "butt" ? attr("stroke-linecap", a.cap) : ""}${a.join !== "miter" ? attr("stroke-linejoin", a.join) : ""}/>`,
    ),
  ];
  if (v.text) paths.push(pathTextHtml(v, id));
  if (paths.length) {
    const w = num(v.svgWidth), h = num(v.svgHeight);
    lines.push(
      `${indent}<svg${attr("width", w)}${attr("height", h)}${attr("viewBox", `0 0 ${w} ${h}`)}${attr("style", cssText(VECTOR_SVG_BASE))} fill="none" aria-hidden="true">` +
        paths.join("") +
        "</svg>",
    );
  }
  return lines.join("\n");
}

/** Pesos de Inter que el HTML enlaza siempre (cuerpo y textos sin familia). */
const BASE_INTER = [400, 500, 600, 700, 800];

/**
 * `<link>` de Google Fonts (Inter de siempre + familias del catálogo usadas en lo exportado, con sus pesos y
 * estilos) y `<style>` con un `@font-face` en `data:` por archivo propio de las familias usadas.
 */
export function fontHead(doc: JavDocument, roots: { node: JavNode; modes: ThemeModes }[]): string {
  const usage = fontUsage(doc, roots.map(r=>({...r,node:locate(doc,r.node.id)?.node??r.node})));
  const entries = googleEntries(doc, usage, { skipDefault: true });
  const inter = googleFont(DEFAULT_FONT);
  if (inter && !isDocumentFamily(doc, DEFAULT_FONT)) {
    const used = [...usage].find(([f]) => f.toLowerCase() === DEFAULT_FONT.toLowerCase())?.[1];
    const weights = [...new Set([...BASE_INTER, ...(used?.normal ?? []), ...(used?.italic ?? [])])].sort((a, b) => a - b);
    entries.unshift({ font: inter, weights, italic: (used?.italic.size ?? 0) > 0 });
  }
  const href = googleHref(entries);
  const lines: string[] = [];
  if (href) {
    lines.push('  <link rel="preconnect" href="https://fonts.googleapis.com">');
    lines.push('  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>');
    lines.push(`  <link href="${escapeHtml(href)}" rel="stylesheet">`);
  }
  const faces = fontFaceCss(doc, usage.keys());
  if (faces.length) lines.push(`  <style>\n${faces.map((f) => `    ${f}`).join("\n")}\n  </style>`);
  return lines.join("\n");
}

/** Desplazamiento de la caja visible de una capa girada respecto a su x/y (la caja sin girar). */
function visualBox(n: JavNode): { x: number; y: number } {
  if (!n.rotation || typeof n.width !== "number" || typeof n.height !== "number") return { x: 0, y: 0 };
  const b = rotatedAabb(n.width, n.height, n.rotation);
  return { x: (n.width - b.w) / 2, y: (n.height - b.h) / 2 };
}

/** Posición, tamaño y giro que se ven: una instancia hereda de su componente lo que no tiene propio. */
const seen = (doc: JavDocument, n: JavNode): JavNode => (n.type === "instance" ? expandInstance(doc, n) ?? n : n);

/** Raíces de una página en un documento web: a la izquierda o por encima del origen no se puede llegar con el scroll, así que todas se corren lo justo. */
function reachable(doc: JavDocument, children: readonly JavNode[]): JavNode[] {
  const shown = children.map((n) => seen(doc, n));
  const edge = (key: "x" | "y") => Math.min(0, ...shown.filter((n) => n.visible !== false).map((n) => (n[key] ?? 0) + visualBox(n)[key]));
  const dx = edge("x"), dy = edge("y");
  return dx || dy ? children.map((n, i) => ({ ...n, x: (shown[i]!.x ?? 0) - dx, y: (shown[i]!.y ?? 0) - dy })) : [...children];
}

export type HtmlTarget = string | { id?: string; page?: string };

/**
 * HTML autocontenido de un nodo o de una página entera.
 * - `string` o `{ id }`: el nodo (en cualquier página), colocado en el origen.
 * - `{ page }`: las raíces de esa página (id o nombre sin distinguir mayúsculas).
 * - Sin destino: la primera página.
 */
export function exportHtml(doc: JavDocument, target?: HtmlTarget, layers: LayerAttrs = NO_LAYER_ATTRS, icons?: IconResolver,
  options?: { fitFrame?: boolean }): string {
  const originalDoc = doc;
  const responsiveExport = prepareResponsiveExport(doc, typeof target==='string'?[target]:target?.id?[target.id]:(target?.page?resolvePage(doc,target.page):doc.pages[0])?.children.map(n=>n.id)??[]);
  doc = responsiveExport.doc;
  const use = iconUse(icons);
  const { id: nodeId, page: pageRef } = typeof target === "string" ? { id: target, page: undefined } : (target ?? {});
  let body: string;
  let roots: { node: JavNode; modes: ThemeModes }[];
  let title = doc.name;
  // Fondo del body: el de la página exportada (o la del nodo), si tiene; si no, el papel Jav de siempre.
  let background = DEFAULT_PAGE_BACKGROUND;
  if (nodeId) {
    const found = locate(doc, nodeId);
    if (!found) throw new Error(`nodo "${nodeId}" no existe`);
    // El nodo exportado se coloca en el origen, sin importar dónde viva en el canvas.
    const box = visualBox(seen(doc, found.node));
    const placed = { ...found.node, x: 0 - box.x, y: 0 - box.y };
    background = resolveColor(doc, found.page.background) ?? background;
    const layout = parentLayoutOf(found.parent) === "root" ? "root" : "none";
    // Un nodo suelto se pinta con los modos que hereda en el documento (un hijo de un frame oscuro, en oscuro).
    const inherited = found.parent ? modesAt(doc, found.parent.id) : defaultModes(doc);
    roots = [{ node: placed, modes: inherited }];
    // Un frame fijo conserva su composición. En pantallas estrechas se ajusta la
    // escala de diseño completa; con breakpoints sigue mandando su CSS adaptable.
    const size = typeof placed.width === "number" ? Math.round(placed.width * 1000) / 1000 : 0;
    if (options?.fitFrame && placed.type === "frame" && !placed.responsive?.enabled && !Object.keys(placed.breakpoints ?? {}).length &&
      !responsiveExport.ids.has(placed.id) && Number.isFinite(size) && size > 0) {
      // El frame entra en el flujo para que también se ajuste su altura.
      const frame = { ...placed, x: undefined, y: undefined, absolute: undefined };
      const content = render(doc, frame, "vertical", "      ", inherited, false, layers, use, responsiveExport);
      body = `    <div style="container-type:inline-size;overflow-x:auto">
      <div style="position:relative;width:${size}px;zoom:min(1, tan(atan2(100cqw, ${size}px)))">
${content}
      </div>
    </div>`;
    } else {
      body = render(doc, placed, layout, "    ", inherited, false, layers, use, responsiveExport);
    }
  } else {
    const page = pageRef === undefined ? doc.pages[0] : resolvePage(doc, pageRef);
    if (!page) throw new Error(`página "${pageRef}" no existe; usa el id o el nombre que da jav_get_state`);
    title = `${doc.name} · ${page.name}`;
    background = resolveColor(doc, page.background) ?? background;
    const children = reachable(doc, page.children);
    body = [`    <!-- Página: ${htmlComment(page.name)} -->`, ...children.map((n) => render(doc, n, "root", "    ", defaultModes(doc), false, layers, use, responsiveExport))].join("\n");
    roots = page.children.map((node) => ({ node, modes: defaultModes(doc) }));
  }
  // Fusión del nodo solo dentro de lo exportado, no con el fondo del body (D7). Sin `blendMode`, el HTML de siempre.
  const isolate = roots.some((r) => usesBlend(doc, r.node));
  assertIconGlyphs(use);
  return htmlDocument(title, responsiveStyleTag(responsiveExport.css) + withIconHead(fontHead(originalDoc, roots), use), background, `position:relative;min-height:100vh${isolate ? ";isolation:isolate" : ""}`, body);
}

/** Scripts de Lucide (versión fija con SRI) que convierten cada `<i data-lucide>` en su `<svg>`. */
export const LUCIDE_SCRIPTS = `  <script src="${LUCIDE_CDN}" integrity="${LUCIDE_SRI}" crossorigin="anonymous"></script>
  <script>window.lucide && lucide.createIcons();</script>`;

/**
 * Documento HTML completo. `head`: líneas ya formadas del `<head>` (fuentes, estilos); `wrapper`: estilo en línea
 * del contenedor del cuerpo, o `class="…"` ya formado si empieza por `class=`.
 */
export function htmlDocument(title: string, head: string, background: string, wrapper: string, body: string): string {
  const open = wrapper.startsWith("class=") ? `<div ${wrapper}>` : `<div style="${wrapper}">`;
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="generator" content="Jav Design">
  <title>${escapeHtml(title)}</title>
${head}
  <style>body{margin:0;background:${background};font-family:Inter,system-ui,sans-serif}</style>
</head>
<body>
  ${open}
${body}
  </div>
${LUCIDE_SCRIPTS}
</body>
</html>
`;
}

// ── Panel Código (spec 028) ────────────────────────────────────────────

/** Una raíz de lo exportado: el nodo, los modos que hereda en su sitio y el fondo de su página. */
export interface CodeRoot {
  node: JavNode;
  modes: ThemeModes;
  background: string | undefined;
}

/** Raíces de un destino: cada id (en cualquier página, sin repetir) o las raíces de una página. Errores claros si no hay nada. */
export function codeRoots(doc: JavDocument, target: CodeTarget): { roots: CodeRoot[]; page: JavPage | null } {
  if ("page" in target) {
    const page = resolvePage(doc, target.page);
    if (!page) throw new Error(`página "${target.page}" no existe; usa el id o el nombre que da jav_get_state`);
    if (!page.children.length) throw new Error(`la página "${page.name}" está vacía`);
    const background = resolveColor(doc, page.background);
    return { roots: page.children.map((node) => ({ node, modes: defaultModes(doc), background })), page };
  }
  const ids = [...new Set(target.ids)];
  if (!ids.length) throw new Error("no hay nada seleccionado: pasa al menos un id");
  const roots = ids.map((id) => {
    const found = locate(doc, id);
    if (!found) throw new Error(`nodo "${id}" no existe`);
    // Mismos modos que exportReact: el contenido de un slot hereda los de su frame slot expandido (spec 030).
    const host = slotHostId(doc, id);
    const modes = host ? modesAt(doc, host) : found.parent ? modesAt(doc, found.parent.id) : defaultModes(doc);
    return { node: found.node, modes, background: resolveColor(doc, found.page.background) };
  });
  return { roots, page: null };
}

/** Columna en la que van varias raíces seguidas (selección múltiple): en flujo, alineadas arriba a la izquierda. */
export const STACK_STYLE = "display:flex;flex-direction:column;align-items:flex-start;gap:40px";

/** Raíz en flujo (sin x/y ni `absolute`): así un fragmento o una columna de varias no se solapan. */
const inFlow = (node: JavNode): JavNode => ({ ...node, x: undefined, y: undefined, absolute: undefined });

/**
 * HTML con estilos en línea para el panel Código (D2 · `html-css`). Con `fullDocument`, el documento de
 * `exportHtml` (varios ids: uno detrás de otro en una columna); sin él, solo el marcado del cuerpo, sin
 * `<head>` ni scripts.
 */
export function exportHtmlCode(doc: JavDocument, target: CodeTarget, fullDocument: boolean, layers: LayerAttrs, icons?: IconResolver): string {
  const originalDoc = doc;
  const responsiveExport = prepareResponsiveExport(doc, "ids" in target?target.ids:resolvePage(doc,target.page)?.children.map(n=>n.id)??[]);
  doc = responsiveExport.doc;
  const { roots, page } = codeRoots(doc, target);
  const use = iconUse(icons);
  const draw = (node: JavNode, parentLayout: ParentLayout, indent: string, modes: ThemeModes) => render(doc, node, parentLayout, indent, modes, false, layers, use, responsiveExport);
  if (fullDocument) {
    if (page) return exportHtml(originalDoc, { page: page.id }, layers, icons);
    if (roots.length === 1) return exportHtml(originalDoc, roots[0].node.id, layers, icons);
    const body = roots.map((r) => draw(inFlow(r.node), "vertical", "      ", r.modes)).join("\n");
    assertIconGlyphs(use);
    const isolate = roots.some((r) => usesBlend(doc, r.node));
    const wrapped = `    <div style="${STACK_STYLE}">\n${body}\n    </div>`;
    const background = roots[0].background ?? DEFAULT_PAGE_BACKGROUND;
    return htmlDocument(doc.name, responsiveStyleTag(responsiveExport.css) + withIconHead(fontHead(originalDoc, roots), use), background, `position:relative;min-height:100vh${isolate ? ";isolation:isolate" : ""}`, wrapped);
  }
  let out: string;
  if (page) {
    // Una página conserva sus posiciones: un contenedor posicionado para que las raíces `absolute` se coloquen en él.
    const body = reachable(doc, page.children).map((n) => draw(n, "root", "  ", defaultModes(doc))).join("\n");
    out = `<div style="position:relative">\n${body}\n</div>\n`;
  } else if (roots.length === 1) {
    out = `${draw(inFlow(roots[0].node), "vertical", "", roots[0].modes)}\n`;
  } else {
    const body = roots.map((r) => draw(inFlow(r.node), "vertical", "  ", r.modes)).join("\n");
    out = `<div style="${STACK_STYLE}">\n${body}\n</div>\n`;
  }
  assertIconGlyphs(use);
  return responsiveStyleTag(responsiveExport.css) + out;
}

/** Extensión de archivo por subtipo MIME de imagen (los mismos que admite `isSafeSrc`). */
const IMAGE_EXT: Record<string, string> = {
  png: "png", jpeg: "jpg", jpg: "jpg", gif: "gif", webp: "webp", avif: "avif", "svg+xml": "svg", bmp: "bmp",
  "x-icon": "ico", "vnd.microsoft.icon": "ico", tiff: "tiff", heic: "heic", heif: "heif",
};

const DATA_IMAGE_HEAD = /^data:image\/([a-z0-9.+-]+);base64,/i;

/** Nombre de archivo seguro: solo `a-z0-9-` (sin rutas, puntos iniciales ni nada que salga de `./assets/`). */
function assetBase(hint: string): string {
  const s = hint
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .toLowerCase()
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return s || "imagen";
}

/**
 * Copia del documento con cada imagen `data:` (nodos, rellenos, overrides y variables) cambiada por
 * `./assets/<nombre>.<ext>` (D3 · `assets: false`). La misma imagen da el mismo archivo; nombres únicos a partir del
 * nombre (o id) del objeto que la contiene. `http(s)` y rutas relativas se quedan como están. `files` va en orden.
 */
export function externalizeImages(doc: JavDocument, onFile?: (file: string, data: string) => void): { doc: JavDocument; files: string[] } {
  const byData = new Map<string, string>();
  const used = new Set<string>();
  const fileFor = (data: string, hint: string): string | null => {
    const head = DATA_IMAGE_HEAD.exec(data);
    if (!head) return null;
    const known = byData.get(data);
    if (known) return known;
    const ext = IMAGE_EXT[head[1].toLowerCase()] ?? "img";
    const base = assetBase(hint);
    let file = `${base}.${ext}`;
    for (let i = 2; used.has(file); i++) file = `${base}-${i}.${ext}`;
    used.add(file);
    byData.set(data, file);
    onFile?.(file, data);
    return file;
  };
  const copy = (value: unknown, hint: string, depth: number): unknown => {
    if (typeof value === "string") {
      const file = fileFor(value, hint);
      return file ? `./assets/${file}` : value;
    }
    // Mismo tope de profundidad que el resto del export: un documento validado nunca llega aquí.
    if (depth > 256 || value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.map((v) => copy(v, hint, depth + 1));
    const obj = value as Record<string, unknown>;
    const own = typeof obj.name === "string" && obj.name ? obj.name : typeof obj.id === "string" ? obj.id : hint;
    // `fromEntries` crea propiedades propias: una clave `__proto__` no toca el prototipo.
    return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, copy(v, own, depth + 1)]));
  };
  const variables = Object.fromEntries(Object.entries(doc.variables).map(([name, v]) => [name, copy(v, name, 0)])) as JavDocument["variables"];
  const pages = doc.pages.map((p) => copy(p, "imagen", 0)) as JavPage[];
  if (!byData.size) return { doc, files: [] };
  return { doc: { ...doc, variables, pages }, files: [...byData.values()] };
}

/** Prototype rendering shares exactly the static renderer, fonts and icon policy. */
export function prototypeFrameHtml(doc: JavDocument, node: JavNode, icons?: IconResolver): { body: string; head: string } {
  const use = iconUse(icons), placed = { ...node, x: 0, y: 0 }, modes = defaultModes(doc);
  const body = render(doc, placed, "root", "", modes, false, "ids", use);
  assertIconGlyphs(use);
  return { body, head: withIconHead(fontHead(doc, [{ node: placed, modes }]), use) };
}
