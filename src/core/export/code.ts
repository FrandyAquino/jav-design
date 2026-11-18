import { responsiveRoot } from "../model/responsive.ts";
import { safeBaseName } from "../model/safe.ts";
import type { JavDocument } from "../model/types.ts";
import { codeRoots, exportHtmlCode, externalizeImages } from "./exportHtml.ts";
import { componentName, exportHtmlTailwind, exportReact, exportReactMany } from "./exportReact.ts";
import type { IconResolver } from "../render/iconSets.ts";

/**
 * Código de la selección o de una página para el panel Código (spec 028). Todo puro: el editor lo calcula con
 * el documento que ya tiene, sin ir al servidor.
 */
export type CodeFormat = "react-tailwind" | "html-tailwind" | "html-css";
export type LayerAttrs = "none" | "names" | "ids";
export interface CodeOptions {
  fullDocument: boolean;
  assets: boolean;
  layerAttrs: LayerAttrs;
}
export const DEFAULT_CODE_OPTIONS: CodeOptions = { fullDocument: false, assets: true, layerAttrs: "none" };
export type CodeTarget = { ids: string[] } | { page: string };
export interface CodeResult {
  code: string;
  language: "tsx" | "html";
  css?: string;
  filename: string;
  warnings: string[];
}

/** Línea de uso del tema en el TSX: solo con `fullDocument` (el fragmento es solo el componente). */
const USAGE_LINE = /^\/\/ Estilos: Tailwind CSS v4\..*\n/m;

const htmlFileName = (name: string): string => `${safeBaseName(name, "jav", "-")}.html`;

/** Nombre que da el destino al archivo: el nodo, la página o, con varios, el documento. */
function targetName(doc: JavDocument, target: CodeTarget): string {
  const { roots, page } = codeRoots(doc, target);
  if (page) return page.name;
  return roots.length === 1 ? (roots[0].node.name ?? roots[0].node.id) : doc.name;
}

/** `icons`: glifos precargados (`preloadIconGlyphs`); hace falta si lo exportado tiene iconos Material o Phosphor (spec 033). */
export function exportCode(doc: JavDocument, target: CodeTarget, format: CodeFormat, options?: Partial<CodeOptions>, icons?: IconResolver): CodeResult {
  const o: CodeOptions = { ...DEFAULT_CODE_OPTIONS, ...options };
  // Sin assets en línea: cada imagen `data:` pasa a `./assets/…` antes de generar, igual en los tres formatos.
  const assets = o.assets ? { doc, files: [] as string[] } : externalizeImages(doc);
  const source = assets.doc;
  // El aviso lista solo las imágenes que el código generado usa de verdad, no todas las del documento.
  const withWarnings = (result: CodeResult): CodeResult => {
    const text = `${result.code}\n${result.css ?? ""}`;
    const used = assets.files.filter((file) => text.includes(`./assets/${file}`));
    if (used.length) result.warnings = [...result.warnings,`Copia ${used.length === 1 ? "esta imagen" : `estas ${used.length} imágenes`} en ./assets/: ${used.join(", ")}`];
    return result;
  };
  const warnings: string[] = codeRoots(source,target).roots.some(r=>responsiveRoot(source,r.node.id)) ? ["Responsive: utilidades Tailwind v4 y CSS complementario con resets y prioridad explícita; importa también la hoja CSS generada."] : [];
  const gen = { layerAttrs: o.layerAttrs };

  if (format === "react-tailwind") {
    const single = "ids" in target && target.ids.length === 1;
    const out = single ? exportReact(source, target.ids[0], gen, icons) : exportReactMany(source, target, gen, icons);
    const code = o.fullDocument ? out.tsx : out.tsx.replace(USAGE_LINE, "");
    return withWarnings({ code, language: "tsx", css: out.css, filename: `${componentName(out.name)}.tsx`, warnings:[...warnings, ...out.warnings] });
  }
  if (format === "html-tailwind") {
    const out = exportHtmlTailwind(source, target, { ...gen, fullDocument: o.fullDocument }, icons);
    const result: CodeResult = { code: out.html, language: "html", filename: htmlFileName(targetName(source, target)), warnings };
    // Documento completo: el tema ya va dentro, en `<style type="text/tailwindcss">`.
    if (!o.fullDocument) result.css = out.css;
    return withWarnings(result);
  }
  const html = exportHtmlCode(source, target, o.fullDocument, o.layerAttrs, icons);
  return withWarnings({ code: html, language: "html", filename: htmlFileName(targetName(source, target)), warnings });
}
