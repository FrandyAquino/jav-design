import type { JavDocument, JavNode } from "../model/types.ts";
import { locate } from "../model/tree.ts";
import type { IconResolver } from "../render/iconSets.ts";
import { escapeHtml, exportHtmlCode, EXTERNAL_LINK_ATTRS } from "./exportHtml.ts";
import { inlineLucide, prepareShareDocument, SHARE_META_CSP } from "./shareHtml.ts";

export const SITE_MAX_BYTES = 16 * 1024 * 1024;
export const SITE_SCOPE = "Copia fija de un frame con imágenes, fuentes, iconos y breakpoints. No incluye prototipos, motion ni estados interactivos. No se publica en Internet.";

export function siteFrame(doc: JavDocument, id: string): JavNode {
  const found = locate(doc, id);
  if (!found || found.parent || found.page.library || found.node.type !== "frame" || found.node.visible === false || found.node.note === true) {
    throw new Error("Selecciona un frame raíz visible, fuera de una librería o nota, para publicar el sitio.");
  }
  return found.node;
}

export function siteBody(doc: JavDocument, id: string, icons: IconResolver): string {
  siteFrame(doc, id);
  return inlineLucide(exportHtmlCode(doc, { ids: [id] }, false, "none", icons), icons)
    .replaceAll(EXTERNAL_LINK_ATTRS, ' rel="noopener noreferrer"');
}

export function prepareSiteDocument(input: JavDocument, id: string): JavDocument {
  siteFrame(input, id);
  const doc = prepareShareDocument(input);
  const withoutNotes = (nodes: JavNode[]): JavNode[] => nodes.filter(node => node.note !== true).map(node => {
    delete node.speakerNotes;
    if (node.children) node.children = withoutNotes(node.children);
    return node;
  });
  for (const page of doc.pages) page.children = withoutNotes(page.children);
  return doc;
}

export function siteDocument(title: string, body: string, fontFaces: string[]): string {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="generator" content="Jav Design">
<meta http-equiv="Content-Security-Policy" content="${SHARE_META_CSP}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>*{box-sizing:border-box}html,body{margin:0}body{min-height:100vh}
${fontFaces.join("\n")}</style>
</head>
<body>
${body}
</body>
</html>
`;
}
