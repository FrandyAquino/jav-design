import { canonicalIcon, FALLBACK_ICON } from "./icons.ts";
import { expandInstance } from "./resolve.ts";
import { cssText, nodeStyle, parentLayoutOf } from "./style.ts";
import { locate } from "./tree.ts";
import type { JavDocument, JavNode, ParentLayout } from "./types.ts";

const LUCIDE_CDN = "https://unpkg.com/lucide@1.62.0/dist/umd/lucide.min.js";
/** SRI del archivo exacto: si el CDN sirviera otra cosa, el navegador no lo ejecuta. Recalcúlalo al cambiar de versión. */
const LUCIDE_SRI = "sha384-KbBG+Cdzk6eN6IszNtkSQeU6IJq84TBpyLQN+W8Fn8y0QNsTNiB+j8vFW5Rn1SGZ";

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function render(doc: JavDocument, node: JavNode, parentLayout: ParentLayout, indent: string): string {
  const concrete = node.type === "instance" ? expandInstance(doc, node) : node;
  if (!concrete) return `${indent}<!-- instancia sin componente: ${escapeHtml(node.id)} -->`;
  const style = cssText(nodeStyle(doc, concrete, parentLayout));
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
    .map((c) => render(doc, c, concrete.layout ?? "none", indent + "  "))
    .join("\n");
  return children
    ? `${indent}<div style="${escapeHtml(style)}"${name}>\n${children}\n${indent}</div>`
    : `${indent}<div style="${escapeHtml(style)}"${name}></div>`;
}

/** HTML autocontenido de un nodo (o de todo el documento si no se pasa id). */
export function exportHtml(doc: JavDocument, nodeId?: string): string {
  let body: string;
  if (nodeId) {
    const found = locate(doc, nodeId);
    if (!found) throw new Error(`nodo "${nodeId}" no existe`);
    // El nodo exportado se coloca en el origen, sin importar dónde viva en el canvas.
    const placed = { ...found.node, x: 0, y: 0 };
    const layout = parentLayoutOf(found.parent) === "root" ? "root" : "none";
    body = render(doc, placed, layout, "    ");
  } else {
    body = doc.children.map((n) => render(doc, n, "root", "    ")).join("\n");
  }
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="generator" content="Jav Design">
  <title>${escapeHtml(doc.name)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <style>body{margin:0;background:#f4f3ef;font-family:Inter,system-ui,sans-serif}</style>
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
