import { DEFAULT_CODE_OPTIONS, type CodeFormat, type CodeOptions, type CodeTarget, type LayerAttrs } from "../../../core/export/code.ts";
import { codeSelection } from "../../lib/codeTarget.ts";
import type { JavDocument } from "../../../core/model/types.ts";

/** Alcance del panel Código (spec 028 · D5): la selección o la página entera. */
export type CodeScope = "selection" | "page";

export const FORMAT_OPTIONS: readonly { value: CodeFormat; label: string; short: string }[] = [
  { value: "react-tailwind", label: "React + Tailwind", short: "React" },
  { value: "html-tailwind", label: "HTML + Tailwind", short: "HTML + TW" },
  { value: "html-css", label: "HTML + CSS", short: "HTML + CSS" },
];

export const SCOPE_OPTIONS: readonly { value: CodeScope; label: string }[] = [
  { value: "selection", label: "Selección" },
  { value: "page", label: "Página entera" },
];

export const LAYER_ATTRS_OPTIONS: readonly { value: LayerAttrs; label: string }[] = [
  { value: "none", label: "Ninguno" },
  { value: "names", label: "Nombres" },
  { value: "ids", label: "Ids" },
];

export const EMPTY_MESSAGE = "Selecciona capas o elige Página entera";

export interface CodeTargetPlan {
  target: CodeTarget;
  /** Alguna capa era hija de una instancia y se exporta la instancia entera. */
  widened: boolean;
}

/**
 * Qué exportar. Con «Selección»: las capas seleccionadas que existen, en orden y sin repetir.
 * Decisión: un hijo de instancia (`inst/hijo`, también anidado `a/b/c`) no tiene nodo propio en el documento
 * y su código suelto no sería reutilizable; se sube a la instancia raíz (`inst`) y se avisa con `widened`.
 * Si un ancestro también está en la selección, el descendiente sobra (saldría dos veces).
 * Devuelve `null` si no hay nada que exportar (estado vacío).
 */
export function targetFor(doc: JavDocument, selection: readonly string[], pageId: string, scope: CodeScope): CodeTargetPlan | null {
  if (scope === "page") return pageId && doc.pages.some((p) => p.id === pageId) ? { target: { page: pageId }, widened: false } : null;
  const { ids: roots, widened } = codeSelection(doc, selection);
  return roots.length ? { target: { ids: roots }, widened } : null;
}

/** Tope de lo que se pinta en la vista (spec 028 · D5): copiar copia todo. */
export const MAX_SHOWN = 400 * 1024;

export interface ClippedCode {
  text: string;
  clipped: boolean;
  /** Tamaño total del código en bytes UTF-8. */
  bytes: number;
}

/** Recorta para mostrar: hasta `max` caracteres, cortando en el último salto de línea y sin partir un par sustituto. */
export function clipCode(code: string, max = MAX_SHOWN): ClippedCode {
  const bytes = utf8Length(code);
  if (code.length <= max) return { text: code, clipped: false, bytes };
  let end = max;
  const last = code.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  const nl = code.lastIndexOf("\n", end);
  if (nl > max / 2) end = nl;
  return { text: code.slice(0, end), clipped: true, bytes };
}

function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

/** «820 B», «12,4 KB», «1,2 MB» (coma decimal, como el resto del editor). */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0).replace(".", ",")} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1).replace(".", ",")} MB`;
}

/** Aviso bajo la vista cuando se recorta. */
export function clippedNotice(clip: ClippedCode): string {
  return `Se muestran los primeros ${formatBytes(MAX_SHOWN)} de ${formatBytes(clip.bytes)}. «Copiar» copia el código completo.`;
}

export interface CodePrefs {
  format: CodeFormat;
  options: CodeOptions;
}

export const DEFAULT_CODE_PREFS: CodePrefs = { format: "react-tailwind", options: { ...DEFAULT_CODE_OPTIONS } };

const FORMATS: ReadonlySet<string> = new Set(FORMAT_OPTIONS.map((o) => o.value));
const ATTRS: ReadonlySet<string> = new Set(LAYER_ATTRS_OPTIONS.map((o) => o.value));

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Lo guardado puede venir de otra versión o estar roto: cada campo se valida y, si no vale, toma el predeterminado. */
export function normalizeCodePrefs(raw: unknown): CodePrefs {
  const saved = isRecord(raw) ? raw : {};
  const opts = isRecord(saved.options) ? saved.options : {};
  const def = DEFAULT_CODE_PREFS.options;
  return {
    format: typeof saved.format === "string" && FORMATS.has(saved.format) ? (saved.format as CodeFormat) : DEFAULT_CODE_PREFS.format,
    options: {
      fullDocument: typeof opts.fullDocument === "boolean" ? opts.fullDocument : def.fullDocument,
      assets: typeof opts.assets === "boolean" ? opts.assets : def.assets,
      layerAttrs: typeof opts.layerAttrs === "string" && ATTRS.has(opts.layerAttrs) ? (opts.layerAttrs as LayerAttrs) : def.layerAttrs,
    },
  };
}
