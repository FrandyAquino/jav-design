import { exportCode } from "../../../core/export/code.ts";
import { DEFAULT_PAGE_BACKGROUND, escapeHtml, exportHtmlCode } from "../../../core/export/exportHtml.ts";
import { fontFaceCss } from "../../../core/export/fonts.ts";
import { inlineLucide, SHARE_META_CSP } from "../../../core/export/shareHtml.ts";
import { isSafeColor } from "../../../core/model/safe.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { resolveValue } from "../../../core/render/resolve.ts";
import { defaultModes } from "../../../core/render/theme.ts";
import type { IconResolver } from "../../../core/render/iconSets.ts";

/** Renderer de exportación con documento explícito; nunca sustituye el documento del editor. */
export function versionPreview(doc: JavDocument, pageId: string, icons: IconResolver, zoom: number): string {
  const page = doc.pages.find(p => p.id === pageId);
  // Con colores propios: el fondo de la página puede ser cualquiera.
  const note = (text: string) => `<p style="display:inline-block;margin:0;padding:8px 12px;border-radius:8px;background:#ffffff;color:#1b1b1f">${text}</p>`;
  const empty = note("Esta página está vacía en esta versión.");
  const content = page ? !page.children.some(n => n.visible !== false) ? empty : inlineLucide(exportHtmlCode(doc, { page: page.id }, false, "ids", icons), icons) : note("Esta página no existe en esta versión.");
  const own = page && resolveValue(doc, page.background ?? DEFAULT_PAGE_BACKGROUND, defaultModes(doc));
  const background = typeof own === "string" && isSafeColor(own) ? own : "#f4f3ef";
  const scale = Math.max(0.1, Math.min(1, zoom));
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${SHARE_META_CSP}"><meta name="referrer" content="no-referrer"><title>${escapeHtml(doc.name)}</title><style>${fontFaceCss(doc).join("\n")}html,body{margin:0;background:${background}}body{font-family:Inter,system-ui,sans-serif}main{margin:16px;zoom:${scale};pointer-events:none;min-height:800px}*{box-sizing:border-box}</style></head><body><main inert>${content}</main></body></html>`;
}

export function versionCode(doc: JavDocument, pageId: string, icons: IconResolver): string {
  if (!doc.pages.some(p => p.id === pageId)) return "// Esta página no existe en esta versión.";
  if (!doc.pages.find(p => p.id === pageId)?.children.some(n => n.visible !== false)) return "// Esta página está vacía en esta versión.";
  const result = exportCode(doc, { page: pageId }, "react-tailwind", { assets: false }, icons);
  return `${result.code}${result.css ? `\n\n/* CSS */\n${result.css}` : ""}`;
}
