import { basename, dirname, extname, join } from "node:path";
import type { CodeResult } from "../../core/export/code.ts";
import { omitFontData } from "../../core/export/omitFontData.ts";
import { GENERATED_MARKERS, writeGenerated } from "./exports.ts";

/**
 * Lógica de `jav_export_html` con formatos y opciones del panel Código (spec 028), fuera de `mcp.ts` para poder
 * probarla: `mcp.ts` arranca un servidor stdio al importarse.
 */

/** Formatos HTML que ofrece `jav_export_html`; React sigue en `jav_export_react`. */
export const HTML_CODE_FORMATS = ["html-css", "html-tailwind"] as const;
export type HtmlCodeFormat = (typeof HTML_CODE_FORMATS)[number];

export interface HtmlExportArgs {
  docId?: string;
  id?: string;
  ids?: string[];
  page?: string;
  format?: HtmlCodeFormat;
  fullDocument?: boolean;
  assets?: boolean;
  layerAttrs?: "none" | "names" | "ids";
}

/**
 * `true` si la llamada usa algo de spec 028. Sin nada de eso se llama al RPC `exportHtml` de siempre, para que las
 * llamadas de antes (id/page/path/overwrite) devuelvan exactamente lo mismo.
 */
export function wantsCodeExport(args: HtmlExportArgs): boolean {
  return [args.format, args.ids, args.fullDocument, args.assets, args.layerAttrs].some((v) => v !== undefined);
}

/**
 * Parámetros del RPC `exportCode`. `fullDocument` es `true` por defecto (al revés que en el panel): la herramienta
 * siempre ha devuelto un HTML autocontenido y html-css sin más opciones sigue dándolo igual.
 */
export function codeExportParams(args: HtmlExportArgs): Record<string, unknown> {
  const params: Record<string, unknown> = { docId: args.docId, format: args.format ?? "html-css", fullDocument: args.fullDocument ?? true };
  if (args.ids !== undefined) params.ids = args.ids;
  if (args.id !== undefined) params.id = args.id;
  if (args.page !== undefined) params.page = args.page;
  if (args.assets !== undefined) params.assets = args.assets;
  if (args.layerAttrs !== undefined) params.layerAttrs = args.layerAttrs;
  return params;
}

const warningsText = (warnings: readonly string[]) => (warnings.length ? `\nAvisos:\n${warnings.map((w) => `- ${w}`).join("\n")}` : "");

/** Respuesta sin path: el código (y el tema, si va aparte) sin datos de fuentes propias, con los avisos. */
export function inlineCode(result: CodeResult): string {
  const code = omitFontData(result.code);
  const css = result.css === undefined ? null : omitFontData(result.css);
  const omitted = [...new Set([...code.omitted, ...(css?.omitted ?? [])])];
  const note = omitted.length ? `\nFuentes propias omitidas en esta respuesta (${omitted.join(", ")}): exporta con path para incluirlas.` : "";
  const theme = css ? `\n<!-- ── tema (CSS, Tailwind v4) ── -->\n${css.text}` : "";
  return `${code.text}${theme}${warningsText(result.warnings)}${note}`;
}

/** Hoja del tema junto al HTML: mismo nombre con `.css`. */
export const themePathFor = (htmlPath: string): string => join(dirname(htmlPath), `${basename(htmlPath, extname(htmlPath))}.css`);

/**
 * Escribe el HTML en `target` (y, si el tema va aparte, su `.css` al lado). Un fragmento no lleva la marca de
 * generado: se le antepone un comentario para que volver a exportar al mismo archivo no exija `overwrite`.
 * Devuelve el texto para el agente.
 */
export async function writeCode(target: string, result: CodeResult, overwrite: boolean | undefined, sandboxRoot: string | undefined): Promise<string> {
  const marked = GENERATED_MARKERS.some((m) => result.code.slice(0, 400).includes(m));
  const html = marked ? result.code : `<!-- Generado por Jav Design -->\n${result.code}`;
  await writeGenerated(target, html, { allowedExt: [".html", ".htm"], overwrite, sandboxRoot });
  let text = `HTML escrito en ${target} (${html.length} bytes)`;
  if (result.css !== undefined) {
    const cssPath = themePathFor(target);
    await writeGenerated(cssPath, result.css, { allowedExt: [".css"], overwrite, sandboxRoot });
    text += ` y su tema en ${cssPath} (impórtalo después de @import "tailwindcss")`;
  }
  return text + warningsText(result.warnings);
}
