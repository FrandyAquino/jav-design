import { z } from "zod";
import { DESIGN_THRESHOLDS } from "./pixelDiff.ts";

/**
 * Recibos de entrega (U3 · KTD9): resumen acotado de una comparación visual hecha por la utilidad local autorizada.
 * Nunca lleva rutas, fuentes, comandos, imágenes ni el texto de la CLI; el motivo se presenta con textos fijos.
 * Vive en el estado privado por documento, nunca en el `.jav`.
 */
export const RECEIPT_LIMITS = Object.freeze({
  /** Recibos conservados por documento (los más antiguos se descartan). */
  perDocument: 20,
  /** Capas con diferencias que se citan para revisarlas. */
  failedRegions: 10,
  /** Tamaño máximo del archivo privado de un documento. */
  fileBytes: 256 * 1024,
  /** Contextos vigentes que se proyectan por frame. */
  contexts: 4,
});

export const RECEIPT_STATUSES = ["match", "different", "stale", "unverified", "incomparable"] as const;
export type ReceiptStatus = (typeof RECEIPT_STATUSES)[number];

const hex = z.string().regex(/^[a-f0-9]{64}$/);
const nodeId = z.string().regex(/^[^\p{Cc}\p{Cf}/]{1,256}$/u);
const count = z.int().min(0).max(1e9);
/** Tamaño CSS medido (referencia o implementación). Acotado; nunca rutas ni texto. */
const size = z.strictObject({ width: z.number().positive().max(100_000), height: z.number().positive().max(100_000) });

/** Lo que la CLI aporta tras `jav handoff compare`. Solo cifras, huellas e ids de capa. */
export const ReceiptInputSchema = z.strictObject({
  status: z.enum(RECEIPT_STATUSES),
  viewportWidth: z.int().min(1).max(4000),
  referenceSha256: hex,
  actualSha256: hex.optional(),
  /** Porcentaje de píxeles dentro de tolerancia (0–100), como `compareDesign`. */
  score: z.number().min(0).max(100).optional(),
  different: count.optional(),
  pixels: count.optional(),
  regions: z.strictObject({ checked: z.int().min(0).max(256), failed: z.int().min(0).max(256) }).optional(),
  failedRegions: z.array(z.string().regex(/^[^\p{Cc}\p{Cf}]{1,512}$/u)).max(RECEIPT_LIMITS.failedRegions).optional(),
  /** Veredicto de la medición del proyecto (desbordó o recortó), no una propiedad de nodo. */
  overflowed: z.boolean().optional(),
  clipped: z.boolean().optional(),
  /** Tamaños CSS de la referencia y de la implementación medida: una diferencia de tamaño es un motivo medido. */
  referenceSize: size.optional(),
  actualSize: size.optional(),
});
export type ReceiptInput = z.infer<typeof ReceiptInputSchema>;

export const ReceiptSchema = z.strictObject({
  version: z.literal(1),
  id: z.uuid(),
  contextId: z.uuid(),
  docId: z.string().min(1).max(256),
  frameId: nodeId,
  revision: z.string().regex(/^[a-z0-9-]{1,64}$/),
  /** Ruta autenticada (cliente:alcance del perfil administrado) que obtuvo el contexto. Etiqueta, no autoridad. */
  consumer: z.string().regex(/^[a-z0-9-]{1,32}:[\w.-]{1,128}$/),
  check: z.literal("visual"),
  status: z.enum(RECEIPT_STATUSES),
  viewportWidth: z.int().min(1).max(4000),
  /** Referencia opaca del informe: huella del PNG medido (o de la referencia si no hubo imagen comparable). */
  artifact: hex,
  /** Porcentaje de píxeles dentro de tolerancia (0–100), como `compareDesign`. */
  score: z.number().min(0).max(100).optional(),
  different: count.optional(),
  pixels: count.optional(),
  regions: z.strictObject({ checked: z.int().min(0).max(256), failed: z.int().min(0).max(256) }).optional(),
  failedRegions: z.array(z.string().regex(/^[^\p{Cc}\p{Cf}]{1,512}$/u)).max(RECEIPT_LIMITS.failedRegions).optional(),
  /** Veredicto de la medición del proyecto (desbordó o recortó), no una propiedad de nodo. */
  overflowed: z.boolean().optional(),
  clipped: z.boolean().optional(),
  /** Tamaños CSS de la referencia y de la implementación medida: una diferencia de tamaño es un motivo medido. */
  referenceSize: size.optional(),
  actualSize: size.optional(),
  at: z.number().int().nonnegative(),
  accepted: z.strictObject({ at: z.number().int().nonnegative(), withDifferences: z.boolean() }).optional(),
});
export type HandoffReceipt = z.infer<typeof ReceiptSchema>;

/**
 * Coherencia del recibo (el servidor no confía en el estado declarado). `match` exige una imagen medida, el 100 %
 * de píxeles, regiones comprobadas sin fallos y sin desbordamiento ni recorte. `different` exige la imagen y las
 * cifras y al menos un motivo. El resto no se acepta nunca y solo se registra como historia.
 */
/**
 * Cobertura que el servidor entregó en esa referencia y ejecución: la comparación debe cubrirla entera.
 * Las cifras las calcula la CLI local dentro del mismo perfil firmado; el servidor solo comprueba su coherencia
 * con lo que sirvió, no que los píxeles sean honestos.
 */
export interface ReceiptCoverage {
  /** Píxeles de la imagen de referencia (`round(width·scale) × round(height·scale)`, como `compareDesign`). */
  pixels: number;
  /** Regiones medidas en la referencia servida y, acotados, sus ids. */
  regions: number;
  names: ReadonlySet<string>;
  /** Tamaño CSS de la referencia servida. */
  size: { width: number; height: number };
}

export function receiptProblem(r: ReceiptInput, coverage?: ReceiptCoverage): string | undefined {
  if (coverage && r.failedRegions?.some((name) => !coverage.names.has(name))) return "La comparación cita capas que no se midieron.";
  if (r.regions && r.regions.failed > r.regions.checked) return "Hay más capas con fallos que capas comprobadas.";
  if (r.different !== undefined && r.pixels !== undefined && r.different > r.pixels) return "Hay más píxeles distintos que píxeles comparados.";
  if (r.failedRegions && r.regions && r.failedRegions.length !== Math.min(r.regions.failed, RECEIPT_LIMITS.failedRegions))
    return "Las capas citadas no coinciden con las que fallan.";
  if (!isAcceptable(r.status)) return undefined;
  if (!r.actualSha256 || r.score === undefined || !r.pixels || r.different === undefined || !r.regions || r.overflowed === undefined ||
      r.clipped === undefined || !r.referenceSize || !r.actualSize)
    return "La comparación está incompleta.";
  if (coverage && (r.referenceSize.width !== coverage.size.width || r.referenceSize.height !== coverage.size.height))
    return "El tamaño de referencia no corresponde a la referencia servida.";
  if (coverage) {
    if (r.regions.checked !== coverage.regions) return "La comparación no cubre todas las regiones de la referencia.";
    // Sin diferencia de tamaño la comparación cubre exactamente la referencia; con ella, el lienzo mayor.
    if (r.status === "match" ? r.pixels !== coverage.pixels : r.pixels < coverage.pixels)
      return "La comparación no cubre toda la imagen de la referencia.";
  }
  // `compareDesign` también marca diferencia cuando el tamaño CSS medido difiere aunque el PNG redondee igual.
  const sameSize = r.actualSize.width === r.referenceSize.width && r.actualSize.height === r.referenceSize.height;
  const clean = r.score >= DESIGN_THRESHOLDS.minScore && r.different === 0 && r.regions.failed === 0 && !r.overflowed && !r.clipped && sameSize;
  if (r.status === "match" && !clean) return "La comparación declara coincidencia con diferencias medidas.";
  if (r.status === "different" && clean) return "La comparación declara diferencias sin ninguna medida que las respalde.";
  return undefined;
}

/** Solo una comparación completa puede aceptarla una persona; el resto no acredita nada. */
export const isAcceptable = (status: ReceiptStatus) => status === "match" || status === "different";

/** Contexto vigente proyectado al editor: sin id (conocerlo no da autoridad) ni contenido. */
export interface ContextSummary {
  format: "react" | "html" | "structure";
  revision: string;
  expires: number;
  referenceGranted: boolean;
  /** Consumidor autenticado (`cliente:alcance`); `null` si el contexto no es atribuible y no admite recibos. */
  consumer: string | null;
}

/** Proyección para el editor (WS `handoff:status`). `current` se calcula contra la revisión vigente. */
export interface HandoffStatus {
  docId: string;
  frameId: string;
  revision: string;
  contexts: ContextSummary[];
  /** Recibos del frame, recientes primero, con su vigencia. */
  receipts: (HandoffReceipt & { current: boolean })[];
  /** U11 · huella de la lista vigente de requisitos del frame (`null` sin requisitos) y comprobaciones humanas. */
  requirementsKey: string | null;
  checks: (RequirementCheck & { current: boolean })[];
}

/**
 * U11 · comprobación humana de un requisito: la persona marca en Dev que lo revisó en esta revisión del frame.
 * Estado privado junto a los recibos (nunca en el `.jav`, nunca por RPC/MCP/ops). Guarda la huella de la lista
 * exacta, no el texto. Vigente solo con la misma revisión y la misma huella; nunca se deduce de un recibo visual.
 */
export const RequirementCheckSchema = z.strictObject({
  version: z.literal(1),
  docId: z.string().min(1).max(256),
  frameId: nodeId,
  revision: z.string().regex(/^[a-z0-9-]{1,64}$/),
  requirementsKey: hex,
  requirementId: z.string().regex(/^r[a-z0-9]{1,15}$/),
  at: z.number().int().nonnegative(),
});
export type RequirementCheck = z.infer<typeof RequirementCheckSchema>;
/** Comprobaciones conservadas por documento (las más antiguas se descartan). */
export const MAX_REQUIREMENT_CHECKS = 40;
