import { canonicalIcon, FALLBACK_ICON } from "../render/icons.ts";
import { resolvePage } from "../model/pages.ts";
import { expandInstance, resolveColor } from "../render/resolve.ts";
import { commentSafe } from "../model/safe.ts";
import { cssText, nodeStyle, parentLayoutOf } from "../render/style.ts";
import { locate } from "../model/tree.ts";
import { applyTheme, defaultModes, modesAt } from "../render/theme.ts";
import type { JavDocument, JavNode, ParentLayout, ThemeModes } from "../model/types.ts";

const LUCIDE_CDN = "https://unpkg.com/lucide@1.62.0/dist/umd/lucide.min.js";
/** SRI del archivo exacto: si el CDN sirviera otra cosa, el navegador no lo ejecuta. Recalcúlalo al cambiar de versión. */
const LUCIDE_SRI = "sha384-KbBG+Cdzk6eN6IszNtkSQeU6IJq84TBpyLQN+W8Fn8y0QNsTNiB+j8vFW5Rn1SGZ";

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Texto seguro dentro de `<!-- … -->`: una línea, escapado y sin `--` (que podría cerrar o invalidar el comentario). */
const htmlComment = (s: string) => escapeHtml(commentSafe(s)).replace(/-{2,}/g, (m) => m.split("").join(" "));

/**
 * HTML estático de un nodo. `modes` son los modos heredados del padre: cada nodo se resuelve con sus
 * modos efectivos (los heredados ⊕ su `theme`), igual que en el canvas.
 */
function render(doc: JavDocument, node: JavNode, parentLayout: ParentLayout, indent: string, modes: ThemeModes): string {
  const concrete = node.type === "instance" ? expandInstance(doc, node) : node;
  if (!concrete) return `${indent}<!-- instancia sin componente: ${escapeHtml(node.id)} -->`;
  const style = cssText(nodeStyle(doc, concrete, parentLayout, modes));
  const own = applyTheme(doc, modes, concrete.theme);
  const name = concrete.name ? ` data-name="${escapeHtml(concrete.name)}"` : "";

  if (concrete.type === "text") {
    return `${indent}<div style="${escapeHtml(style)}"${name}>${escapeHtml(concrete.text ?? "")}</div>`;
  }
  if (concrete.type === "icon") {
    // Lucide ignora nombres que no conoce y el icono quedaría vacío: siempre un canónico o el de reserva.
    const icon = canonicalIcon(concrete.icon) ?? FALLBACK_ICON;
    return `${indent}<div style="${escapeHtml(style)}"${name}><i data-lucide="${escapeHtml(icon)}" style="width:100%;height:100%"></i></div>`;
  }
  const children = (concrete.children ?? [])
    .map((c) => render(doc, c, concrete.layout ?? "none", indent + "  ", own))
    .join("\n");
  return children
    ? `${indent}<div style="${escapeHtml(style)}"${name}>\n${children}\n${indent}</div>`
    : `${indent}<div style="${escapeHtml(style)}"${name}></div>`;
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
  } else {
    const page = pageRef === undefined ? doc.pages[0] : resolvePage(doc, pageRef);
    if (!page) throw new Error(`página "${pageRef}" no existe; usa el id o el nombre que da jav_get_state`);
    title = `${doc.name} · ${page.name}`;
    background = resolveColor(doc, page.background) ?? background;
    body = [`    <!-- Página: ${htmlComment(page.name)} -->`, ...page.children.map((n) => render(doc, n, "root", "    ", defaultModes(doc)))].join("\n");
  }
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="generator" content="Jav Design">
  <title>${escapeHtml(title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <style>body{margin:0;background:${background};font-family:Inter,system-ui,sans-serif}</style>
</head>
<body>
  <div style="position:relative;min-height:100vh">
${body}
  </div>
  <script src="${LUCIDE_CDN}" integrity="${LUCIDE_SRI}" crossorigin="anonymous"></script>
  <script>window.lucide && lucide.createIcons();</script>
</body>
</html>
`;
}
