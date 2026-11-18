import type { JavDocument, Variable } from "../model/types.ts";
import type { VariablesPatch } from "../model/themes.ts";
import { StyleSchema, type JavStyle } from "./styles/types.ts";
import { planStyleApply } from "./styles/variables.ts";

/** Encoded in normal string variables so undo, checkpoints and old document readers retain it. */
export const BRAND_GUIDE_PREFIX = "brand.guide.";
export const BRAND_GUIDE_PART_SIZE = 480;
export const BRAND_GUIDE_MAX_PARTS = 160;
const MARKER = `${BRAND_GUIDE_PREFIX}encoding`;
const COUNT = `${BRAND_GUIDE_PREFIX}count`;
const ENCODING = "jav-style-uri-v1";
const partKey = (i: number) => `${BRAND_GUIDE_PREFIX}part${i}`;
const fail = () => new Error("La guía de marca está incompleta o dañada; conserva las variables para recuperarla.");

function guideKeys(doc: JavDocument): string[] {
  return Object.keys(doc.variables).filter((key) => key.startsWith(BRAND_GUIDE_PREFIX));
}

export function readBrandStyle(doc: JavDocument): JavStyle | null {
  const keys = guideKeys(doc);
  if (!keys.length) return null;
  const marker = doc.variables[MARKER];
  const count = doc.variables[COUNT];
  if (marker?.type !== "string" || marker.value !== ENCODING || marker.axis !== undefined || count?.type !== "number" || count.axis !== undefined ||
      typeof count.value !== "number" || !Number.isInteger(count.value) || count.value < 1 || count.value > BRAND_GUIDE_MAX_PARTS) throw fail();
  const expected = new Set([MARKER, COUNT, ...Array.from({ length: count.value }, (_, i) => partKey(i))]);
  if (keys.length !== expected.size || keys.some((key) => !expected.has(key))) throw fail();
  let encoded = "";
  for (let i = 0; i < count.value; i++) {
    const part = doc.variables[partKey(i)];
    if (part?.type !== "string" || typeof part.value !== "string" || part.value.length < 1 || part.value.length > BRAND_GUIDE_PART_SIZE || part.axis !== undefined) throw fail();
    encoded += part.value;
  }
  try { return StyleSchema.parse(JSON.parse(decodeURIComponent(encoded))); }
  catch { throw fail(); }
}

export function planBrandStyle(doc: JavDocument, input: unknown, overwrite = false): {
  style: JavStyle; patch: VariablesPatch; warnings: string[]; unchanged: boolean;
} {
  const style = StyleSchema.parse(input);
  const previous = readBrandStyle(doc);
  const identical = previous !== null && JSON.stringify(previous) === JSON.stringify(style);
  if (previous !== null && !identical && !overwrite) throw new Error("Ya hay una guía de marca. Usa overwrite: true para reemplazarla.");
  if (!overwrite && !identical && Object.keys(doc.variables).some((key) => key.startsWith("style."))) {
    throw new Error("El documento ya contiene variables de estilo. Usa overwrite: true para aplicar la guía completa.");
  }
  const encoded = encodeURIComponent(JSON.stringify(style));
  const count = Math.ceil(encoded.length / BRAND_GUIDE_PART_SIZE);
  if (count > BRAND_GUIDE_MAX_PARTS) throw new Error("La guía de marca supera el límite de almacenamiento (76800 caracteres codificados).");
  const plan = planStyleApply(doc, style, { overwrite });
  const variables: Record<string, Variable | null> = { ...plan.patch.variables };
  if (previous) for (const key of guideKeys(doc)) variables[key] = null;
  variables[MARKER] = { type: "string", value: ENCODING, description: "Formato interno de la guía de marca" };
  variables[COUNT] = { type: "number", value: count, description: "Partes de la guía de marca" };
  for (let i = 0; i < count; i++) variables[partKey(i)] = {
    type: "string", value: encoded.slice(i * BRAND_GUIDE_PART_SIZE, (i + 1) * BRAND_GUIDE_PART_SIZE),
    description: "Guía de marca codificada; leer y editar con jav_get_brand_style / jav_save_brand_style",
  };
  const unchanged = identical && plan.unchanged;
  return { style, patch: { ...plan.patch, variables }, warnings: plan.warnings, unchanged };
}
