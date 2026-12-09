// Tipografía derivada del documento: modo de tamaño del texto, origen de cada familia y fuentes usadas.
// Importa el catálogo de Google: solo lo cargan el servidor, la exportación y los chunks diferidos del editor.
import { locate } from "../model/tree.ts";
import type { DocumentFont, JavDocument, JavNode, Size, ThemeModes } from "../model/types.ts";
import { googleFont } from "./googleFonts.ts";
import { expandInstance, findResolved, resolveNumber, resolveValue } from "./resolve.ts";
import { DEFAULT_FONT, safeFont } from "./style.ts";
import { applyTheme, defaultModes, modesAt } from "./theme.ts";

export type TextSizing = "auto-width" | "auto-height" | "fixed";

/**
 * Modo de tamaño de un texto, derivado de `width`/`height` (ausentes = `hug`): ancho automático
 * (`hug` × `hug`), alto automático (número o `fill` × `hug`) o fijo (cualquier otro caso).
 */
export function textSizing(node: Pick<JavNode, "width" | "height">): TextSizing {
  const width = node.width ?? "hug";
  const height = node.height ?? "hug";
  if (height !== "hug") return "fixed";
  return width === "hug" ? "auto-width" : "auto-height";
}

/** Parche de `update` para pasar un texto a otro modo; `measured` son las medidas del DOM (px). */
export function textSizingPatch(
  node: Pick<JavNode, "width" | "height">,
  mode: TextSizing,
  measured: { w: number; h: number },
): { width: Size | null; height: Size | null } {
  if (mode === "auto-width") return { width: null, height: null };
  const w = node.width;
  // Un ancho `fill` se conserva: el texto sigue llenando a su padre.
  const width: Size = typeof w === "number" || w === "fill" ? w : Math.round(measured.w);
  return { width, height: mode === "auto-height" ? null : Math.round(measured.h) };
}

export type FontSource = "default" | "document" | "google" | "system";

const sameFamily = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function resolveFamily(doc: JavDocument, family: string | undefined): string | undefined {
  if (family === undefined) return undefined;
  const v = resolveValue(doc, family);
  return typeof v === "string" ? v : undefined;
}

/** Fuentes propias del documento con esa familia (sin distinguir mayúsculas). */
function documentFaces(doc: JavDocument, family: string) {
  return Object.values(doc.fonts ?? {}).filter((f) => sameFamily(f.family, family));
}

/**
 * Origen de una familia (resuelve `$variable` con los modos predeterminados). Una familia propia tapa a
 * la de Google con el mismo nombre, también a Inter: gana el documento.
 */
export function fontSource(doc: JavDocument, family: string | undefined): FontSource {
  const f = resolveFamily(doc, family);
  if (f === undefined) return "default";
  if (documentFaces(doc, f).length > 0) return "document";
  if (sameFamily(f, DEFAULT_FONT)) return "default";
  return googleFont(f) ? "google" : "system";
}

const ALL_WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900];

/** Selección acotada para el editor y los agentes, incluso cuando la cara permite pesos intermedios. */
export function fontWeightChoices(face: Pick<DocumentFont, "weight" | "weightRange">): number[] {
  if (!face.weightRange) return [face.weight];
  const [min, max] = face.weightRange;
  return [min, ...ALL_WEIGHTS.filter((w) => min < w && w < max), max];
}

/** Pesos que tiene la familia: archivos propios, catálogo de Google o 100–900 si es del sistema. */
export function availableWeights(doc: JavDocument, family: string | undefined, current?: number): number[] {
  const f = resolveFamily(doc, family) ?? DEFAULT_FONT;
  const faces = documentFaces(doc, f);
  if (faces.length > 0) {
    const weights = new Set(faces.flatMap(fontWeightChoices));
    if (current !== undefined && faces.some((f) => f.weightRange && f.weightRange[0] <= current && current <= f.weightRange[1])) weights.add(current);
    return [...weights].sort((a, b) => a - b);
  }
  return googleFont(f)?.weights.slice() ?? ALL_WEIGHTS.slice();
}

/** Si la familia tiene cursiva: propia con algún archivo italic, Google con estilo italic; del sistema, se supone que sí. */
export function hasItalic(doc: JavDocument, family: string | undefined): boolean {
  const f = resolveFamily(doc, family) ?? DEFAULT_FONT;
  const faces = documentFaces(doc, f);
  if (faces.length > 0) return faces.some((x) => x.style === "italic");
  return googleFont(f)?.italic ?? true;
}

export const WEIGHT_NAMES: Readonly<Record<number, string>> = {
  100: "Fina",
  200: "Extraligera",
  300: "Ligera",
  400: "Normal",
  500: "Media",
  600: "Seminegrita",
  700: "Negrita",
  800: "Extranegrita",
  900: "Ultranegrita",
};

export interface UsedFont {
  weights: Set<number>;
  italic: boolean;
}

// Por identidad del documento: cada commit crea uno nuevo, y el mismo documento da el mismo mapa.
const usedCache = new WeakMap<JavDocument, Map<string, UsedFont>>();

/**
 * Familias que pintan los textos (resueltas con los modos de cada nodo e instancias expandidas), con sus
 * pesos y si alguno va en cursiva. Sin `rootIds`, todo el documento (memoizado); con ellos, solo esos
 * subárboles (ids de nodo, `instancia/hijo` o ids de página). No hay que mutar el mapa devuelto.
 */
export function usedFonts(doc: JavDocument, rootIds?: readonly string[]): Map<string, UsedFont> {
  if (!rootIds) {
    const cached = usedCache.get(doc);
    if (cached) return cached;
  }
  const out = new Map<string, UsedFont>();
  const visit = (node: JavNode, inherited: ThemeModes, depth: number) => {
    const modes = applyTheme(doc, inherited, node.theme);
    if (node.type === "instance") {
      const expanded = depth < 16 ? expandInstance(doc, node) : null;
      if (expanded) visit(expanded, inherited, depth + 1);
      return;
    }
    if (node.chart) visit({ id: node.id, type: "text", visible: node.visible, fontFamily: "Inter", fontWeight: 400 }, inherited, depth);
    if (node.pathText) visit({ ...node, type: "text", pathText: undefined, fontFamily: node.pathText.font }, inherited, depth);
    if (node.type === "text" || node.type === "table") {
      const family = safeFont(doc, node.fontFamily, modes);
      const weight = Math.round(resolveNumber(doc, node.fontWeight, 400, modes));
      const key = [...out.keys()].find((k) => sameFamily(k, family)) ?? family;
      const entry = out.get(key) ?? { weights: new Set<number>(), italic: false };
      if (Number.isFinite(weight) && weight >= 1 && weight <= 1000) entry.weights.add(weight);
      if (node.fontStyle === "italic") entry.italic = true;
      if (node.table?.header) entry.weights.add(600);
      out.set(key, entry);
    }
    node.children?.forEach((c) => visit(c, modes, depth));
  };
  if (!rootIds) {
    const base = defaultModes(doc);
    for (const page of doc.pages) page.children.forEach((n) => visit(n, base, 0));
    usedCache.set(doc, out);
    return out;
  }
  for (const id of rootIds) {
    const page = doc.pages.find((p) => p.id === id);
    if (page) {
      page.children.forEach((n) => visit(n, defaultModes(doc), 0));
      continue;
    }
    const node = locate(doc, id)?.node ?? findResolved(doc, id);
    if (!node) continue;
    // `modesAt` ya incluye el `theme` del nodo; volver a aplicarlo en `visit` no cambia nada.
    visit(node, modesAt(doc, id), 0);
  }
  return out;
}
