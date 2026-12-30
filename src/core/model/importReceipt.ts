import { z } from "zod";
import { isNodeIdParam } from "./safe.ts";
export { receiptRootOf, receiptTargets, type ReceiptTargetState } from "./importReceiptTree.ts";

/**
 * Recibo de importación web (U10): campo opcional `importReceipt` en el frame raíz que creó «Importar web».
 * Se escribe en el mismo lote que inserta las capas (un commit, un ⌘Z) y viaja con el documento al guardar,
 * copiar o duplicar. Es dato, nunca instrucción: solo cifras, códigos de un catálogo cerrado, el origen
 * (esquema + host[:puerto], sin usuario, ruta, query ni fragmento) e ids de capas acotados. Ningún texto de la
 * página, mensaje de error de la fuente, ruta local ni credencial. Nada del recibo se consulta por red.
 *
 * Documentos anteriores no lo tienen y no cambian. Una versión anterior de la app que lea un documento con
 * recibo lo descarta al validar (`repairDocument` quita claves desconocidas) y el resto se abre igual.
 */

export const IMPORT_RECEIPT_VERSION = 1;
/** Ids de capas afectadas que se guardan; el resto se cuenta en `missing.total`. */
export const MAX_RECEIPT_TARGETS = 40;
const MAX_COUNT = 10_000_000;

/** Aproximaciones conocidas: mismo catálogo que los avisos de `webImport.ts`, como código y cifra. */
export const RECEIPT_ISSUES = ["height", "nodes", "partialSvgs", "visual", "layout", "images", "fonts", "gradients", "placeholders", "mixed", "transformed", "pseudo", "blocked"] as const;
export type ReceiptIssue = (typeof RECEIPT_ISSUES)[number];

export const RECEIPT_ISSUE_LABELS: Record<ReceiptIssue, (n: number) => string> = {
  height: (n) => `Página cortada en altura (medía ${n} px)`,
  nodes: (n) => `Tope de capas alcanzado (${n} capas importadas)`,
  partialSvgs: (n) => `SVG con efectos o referencias perdidos: ${n}`,
  visual: (n) => `Capas con fidelidad visual parcial: ${n}`,
  layout: (n) => `Capas con redimensionado limitado: ${n}`,
  images: (n) => `Imágenes no disponibles: ${n}`,
  fonts: (n) => `Familias de fuente sustituidas: ${n}`,
  gradients: (n) => `Degradados pasados a color sólido: ${n}`,
  placeholders: (n) => `Iframes, vídeos o lienzos como rectángulo: ${n}`,
  mixed: (n) => `Textos con estilos mezclados simplificados: ${n}`,
  transformed: (n) => `Elementos sin su transformación: ${n}`,
  pseudo: (n) => `Pseudo-elementos ignorados: ${n}`,
  blocked: (n) => `Peticiones bloqueadas por la política de red: ${n}`,
};

export interface ImportReceipt {
  v: 1;
  kind: "web";
  /** `https://host[:puerto]`: nada más de la URL. */
  origin: string;
  scope: "page" | "element";
  device: "desktop" | "tablet" | "mobile";
  width: number;
  counts: { nodes: number; texts: number; images: number; svgs: number; placeholders: number; blocked: number };
  issues: { code: ReceiptIssue; count: number }[];
  /** Imágenes o SVG que quedaron como marcador. `ids` (≤ 40) son las capas conocidas; `total` cuenta todas, también las de fondo sin capa propia. */
  missing: { ids: string[]; total: number };
}

/**
 * Solo esquema y host (con puerto si no es el predeterminado). `null` si no es http(s) o no se puede leer.
 * Usuario, contraseña, ruta, query y fragmento desaparecen siempre.
 */
export function receiptOrigin(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  try {
    const u = new URL(raw);
    if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.host) return null;
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

const count = z.number().int().min(0).max(MAX_COUNT);

export const ImportReceiptSchema = z
  .object({
    v: z.literal(IMPORT_RECEIPT_VERSION),
    kind: z.literal("web"),
    origin: z.string().max(300).refine((o) => receiptOrigin(o) === o, { error: "importReceipt: el origen solo admite esquema y host" }),
    scope: z.enum(["page", "element"]),
    device: z.enum(["desktop", "tablet", "mobile"]),
    width: z.number().int().min(1).max(100_000),
    counts: z.object({ nodes: count, texts: count, images: count, svgs: count, placeholders: count, blocked: count }).strict(),
    issues: z
      .array(z.object({ code: z.enum(RECEIPT_ISSUES), count: count.min(1) }).strict())
      .max(RECEIPT_ISSUES.length)
      .refine((list) => new Set(list.map((i) => i.code)).size === list.length, { error: "importReceipt: códigos repetidos" }),
    missing: z
      .object({ ids: z.array(z.string().refine(isNodeIdParam, { error: "importReceipt: id de capa inválido" })).max(MAX_RECEIPT_TARGETS), total: count })
      .strict()
      .refine((m) => m.total >= m.ids.length && new Set(m.ids).size === m.ids.length, { error: "importReceipt: capas afectadas incoherentes" }),
  })
  .strict();

/** El recibo solo va en frames. */
export function importReceiptPropProblem(type: string, props: object): string | null {
  const v = (props as Record<string, unknown>).importReceipt;
  return v !== undefined && v !== null && type !== "frame" ? "importReceipt: solo un frame lleva recibo de importación" : null;
}

/** Recibo con los ids remapeados (duplicar); los que no estén en el mapa se descartan y siguen contando en `total`. */
export function remapReceipt(receipt: ImportReceipt, map: ReadonlyMap<string, string>): ImportReceipt {
  return { ...receipt, missing: { ids: receipt.missing.ids.flatMap((id) => (map.has(id) ? [map.get(id)!] : [])), total: receipt.missing.total } };
}
