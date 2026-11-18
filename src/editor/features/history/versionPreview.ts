import { exportCode } from "../../../core/export/code.ts";
import { escapeHtml, exportHtmlCode } from "../../../core/export/exportHtml.ts";
import { fontFaceCss } from "../../../core/export/fonts.ts";
import { inlineLucide, SHARE_META_CSP } from "../../../core/export/shareHtml.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import type { IconResolver } from "../../../core/render/iconSets.ts";

/** Renderer de exportación con documento explícito; nunca sustituye el documento del editor. */
export function versionPreview(doc: JavDocument, pageId: string, icons: IconResolver, zoom: number): string {
  const page = doc.pages.find(p => p.id === pageId);
  const content = page ? inlineLucide(exportHtmlCode(doc, { page: page.id }, false, "ids", icons), icons) : "<p>Esta página no existe en esta versión.</p>";
  const scale = Math.max(0.1, Math.min(1, zoom));
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${SHARE_META_CSP}"><meta name="referrer" content="no-referrer"><title>${escapeHtml(doc.name)}</title><style>${fontFaceCss(doc).join("\n")}html,body{margin:0;background:#f4f3ef}body{font-family:Inter,system-ui,sans-serif}main{margin:16px;zoom:${scale};pointer-events:none;min-height:800px}*{box-sizing:border-box}</style></head><body><main inert>${content}</main></body></html>`;
}

export function versionCode(doc: JavDocument, pageId: string, icons: IconResolver): string {
  if (!doc.pages.some(p => p.id === pageId)) return "// Esta página no existe en esta versión.";
  const result = exportCode(doc, { page: pageId }, "react-tailwind", { assets: false }, icons);
  return `${result.code}${result.css ? `\n\n/* CSS */\n${result.css}` : ""}`;
}
