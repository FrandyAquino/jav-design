import { canonicalIcon, FALLBACK_ICON } from "../render/icons.ts";
import { resolvePage } from "../model/pages.ts";
import { expandInstance, resolveColor } from "../render/resolve.ts";
import { commentSafe, isSafeHref } from "../model/safe.ts";
import { cssText, DEFAULT_FONT, nodeLayers, nodeStyle, parentLayoutOf, textClampStyle } from "../render/style.ts";
import { locate } from "../model/tree.ts";
import { applyTheme, defaultModes, modesAt } from "../render/theme.ts";
import { BLEND_MODES, type JavDocument, type JavNode, type ParentLayout, type ThemeModes } from "../model/types.ts";
import { googleFont } from "../render/googleFonts.ts";
import { fmt as num } from "../model/path.ts";
import { VECTOR_SVG_BASE, vectorRender, type VectorRender } from "../render/vector.ts";
import { webkitMaskCss } from "../render/mask.ts";
import { fontFaceCss, fontUsage, googleEntries, googleHref, isDocumentFamily } from "./fonts.ts";

const LUCIDE_CDN = "https://unpkg.com/lucide@1.62.0/dist/umd/lucide.min.js";
/** SRI del archivo exacto: si el CDN sirviera otra cosa, el navegador no lo ejecuta. Recalcúlalo al cambiar de versión. */
const LUCIDE_SRI = "sha384-KbBG+Cdzk6eN6IszNtkSQeU6IJq84TBpyLQN+W8Fn8y0QNsTNiB+j8vFW5Rn1SGZ";

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Texto seguro dentro de `<!-- … -->`: una línea, escapado y sin `--` (que podría cerrar o invalidar el comentario). */
const htmlComment = (s: string) => escapeHtml(commentSafe(s)).replace(/-{2,}/g, (m) => m.split("").join(" "));

/** Enlace exportable: solo en textos y frames, con un `href` de la lista blanca. */
export function linkOf(node: JavNode): string | null {
  return (node.type === "text" || node.type === "frame") && isSafeHref(node.href) ? node.href : null;
}

/** Atributos de `<a>`: los externos abren en otra pestaña sin dar acceso a `window.opener`. */
const linkAttrs = (href: string) =>
  ` href="${escapeHtml(href)}"${/^https?:/i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : ""}`;

const BLENDS: ReadonlySet<string> = new Set(BLEND_MODES);

/**
 * Algún nodo del subárbol (instancias expandidas) tiene un `blendMode` distinto de "normal": lo exportado se
 * aísla para que la fusión no mezcle con el fondo de la página (spec 012, D7).
 */
export function usesBlend(doc: JavDocument, node: JavNode, depth = 0): boolean {
  if (depth > 64) return false;
  const concrete = node.type === "instance" ? (expandInstance(doc, node) ?? node) : node;
  if (typeof concrete.blendMode === "string" && concrete.blendMode !== "normal" && BLENDS.has(concrete.blendMode)) return true;
  return (concrete.children ?? []).some((c) => usesBlend(doc, c, depth + 1));
}

const OMITTED_LINK = "<!-- enlace omitido: dentro de otro enlace -->";

/**
 * HTML estático de un nodo. `modes` son los modos heredados del padre: cada nodo se resuelve con sus
 * modos efectivos (los heredados ⊕ su `theme`), igual que en el canvas. `inLink`: ya hay un `<a>` arriba
 * (un `<a>` dentro de otro no es HTML válido, así que el interior se exporta sin enlace).
 */
function render(doc: JavDocument, node: JavNode, parentLayout: ParentLayout, indent: string, modes: ThemeModes, inLink = false): string {
  const concrete = node.type === "instance" ? expandInstance(doc, node) : node;
  if (!concrete) return `${indent}<!-- instancia sin componente: ${escapeHtml(node.id)} -->`;
  const css = nodeStyle(doc, concrete, parentLayout, modes);
  // Grupo de máscara de imagen (spec 023 · D8): también con prefijo para navegadores sin `mask-*`.
  if (concrete.type === "group" && css.maskImage !== undefined) Object.assign(css, webkitMaskCss(css));
  const own = applyTheme(doc, modes, concrete.theme);
  const name = concrete.name ? ` data-name="${escapeHtml(concrete.name)}"` : "";
  const href = linkOf(concrete);
  const link = href && !inLink ? href : null;
  const omitted = href && inLink ? `${indent}${OMITTED_LINK}\n` : "";
  // `<a>` es inline: sin `display` propio, como el `<div>` al que sustituye.
  if (link && css.display === undefined) css.display = "block";
  // Sin el subrayado ni el azul del navegador: el enlace se ve como en el canvas (Tailwind hace lo mismo en React).
  if (link && css.textDecorationLine === undefined) css.textDecoration = "none";
  if (link && css.color === undefined) css.color = "inherit";
  const style = cssText(css);
  const tag = link ? "a" : "div";
  const open = `<${tag}${link ? linkAttrs(link) : ""} style="${escapeHtml(style)}"${name}>`;

  if (concrete.type === "text") {
    const text = escapeHtml(concrete.text ?? "");
    const clamp = textClampStyle(concrete);
    const inner = clamp ? `<span style="${escapeHtml(cssText(clamp))}">${text}</span>` : text;
    return `${omitted}${indent}${open}${inner}</${tag}>`;
  }
  if (concrete.type === "icon") {
    // Lucide ignora nombres que no conoce y el icono quedaría vacío: siempre un canónico o el de reserva.
    const icon = canonicalIcon(concrete.icon) ?? FALLBACK_ICON;
    return `${indent}<div style="${escapeHtml(style)}"${name}><i data-lucide="${escapeHtml(icon)}" style="width:100%;height:100%"></i></div>`;
  }
  if (concrete.type === "path" || concrete.type === "polygon" || concrete.type === "star") {
    const v = vectorRender(doc, concrete, modes);
    const inner = v ? vectorHtml(v, indent + "  ") : "";
    return inner ? `${indent}${open}\n${inner}\n${indent}</${tag}>` : `${indent}${open}</${tag}>`;
  }
  // Modo capas (spec 012, D3): un `div` por capa de relleno, de abajo arriba, antes que los hijos. `z-index:-1` (viene de `fillCss`)
  // (dentro del `isolation:isolate` del nodo): debajo de los hijos y del `outline` discontinuo, como en React.
  const layers = (nodeLayers(doc, concrete, parentLayout, modes) ?? []).map(
    (l) => `${indent}  <div aria-hidden="true" style="${escapeHtml(cssText(l))}"></div>`,
  );
  const children = [
    ...layers,
    ...(concrete.children ?? []).map((c) => render(doc, c, parentLayoutOf(concrete), indent + "  ", own, inLink || link !== null)),
  ].join("\n");
  return children ? `${omitted}${indent}${open}\n${children}\n${indent}</${tag}>` : `${omitted}${indent}${open}</${tag}>`;
}

/**
 * Interior de un vector (spec 020 · D3): `div` del relleno (o una por capa) con `clip-path: path(…)` y un `<svg>`
 * con los bordes (de abajo arriba) y los remates. Los `d` salen de `pathD`; todo atributo pasa por `escapeHtml`.
 */
function vectorHtml(v: VectorRender, indent: string): string {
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
function fontHead(doc: JavDocument, roots: { node: JavNode; modes: ThemeModes }[]): string {
  const usage = fontUsage(doc, roots);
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

export type HtmlTarget = string | { id?: string; page?: string };

/**
 * HTML autocontenido de un nodo o de una página entera.
 * - `string` o `{ id }`: el nodo (en cualquier página), colocado en el origen.
 * - `{ page }`: las raíces de esa página (id o nombre sin distinguir mayúsculas).
 * - Sin destino: la primera página.
 */
export function exportHtml(doc: JavDocument, target?: HtmlTarget): string {
  const { id: nodeId, page: pageRef } = typeof target === "string" ? { id: target, page: undefined } : (target ?? {});
  let body: string;
  let roots: { node: JavNode; modes: ThemeModes }[];
  let title = doc.name;
  // Fondo del body: el de la página exportada (o la del nodo), si tiene; si no, el papel Jav de siempre.
  let background = "#f4f3ef";
  if (nodeId) {
    const found = locate(doc, nodeId);
    if (!found) throw new Error(`nodo "${nodeId}" no existe`);
    // El nodo exportado se coloca en el origen, sin importar dónde viva en el canvas.
    const placed = { ...found.node, x: 0, y: 0 };
    background = resolveColor(doc, found.page.background) ?? background;
    const layout = parentLayoutOf(found.parent) === "root" ? "root" : "none";
    // Un nodo suelto se pinta con los modos que hereda en el documento (un hijo de un frame oscuro, en oscuro).
    const inherited = found.parent ? modesAt(doc, found.parent.id) : defaultModes(doc);
    body = render(doc, placed, layout, "    ", inherited);
    roots = [{ node: placed, modes: inherited }];
  } else {
    const page = pageRef === undefined ? doc.pages[0] : resolvePage(doc, pageRef);
    if (!page) throw new Error(`página "${pageRef}" no existe; usa el id o el nombre que da jav_get_state`);
    title = `${doc.name} · ${page.name}`;
    background = resolveColor(doc, page.background) ?? background;
    body = [`    <!-- Página: ${htmlComment(page.name)} -->`, ...page.children.map((n) => render(doc, n, "root", "    ", defaultModes(doc)))].join("\n");
    roots = page.children.map((node) => ({ node, modes: defaultModes(doc) }));
  }
  // Fusión del nodo solo dentro de lo exportado, no con el fondo del body (D7). Sin `blendMode`, el HTML de siempre.
  const isolate = roots.some((r) => usesBlend(doc, r.node));
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="generator" content="Jav Design">
  <title>${escapeHtml(title)}</title>
${fontHead(doc, roots)}
  <style>body{margin:0;background:${background};font-family:Inter,system-ui,sans-serif}</style>
</head>
<body>
  <div style="position:relative;min-height:100vh${isolate ? ";isolation:isolate" : ""}">
${body}
  </div>
  <script src="${LUCIDE_CDN}" integrity="${LUCIDE_SRI}" crossorigin="anonymous"></script>
  <script>window.lucide && lucide.createIcons();</script>
</body>
</html>
`;
}
