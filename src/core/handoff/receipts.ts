import { z } from "zod";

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

/** Lo que la CLI aporta tras `jav handoff compare`. Solo cifras, huellas e ids de capa. */
export const ReceiptInputSchema = z.strictObject({
  status: z.enum(RECEIPT_STATUSES),
  viewportWidth: z.int().min(1).max(4000),
  referenceSha256: hex,
  actualSha256: hex.optional(),
  score: z.number().min(0).max(1).optional(),
  different: count.optional(),
  pixels: count.optional(),
  regions: z.strictObject({ checked: z.int().min(0).max(256), failed: z.int().min(0).max(256) }).optional(),
  failedRegions: z.array(z.string().regex(/^[^\p{Cc}\p{Cf}]{1,512}$/u)).max(RECEIPT_LIMITS.failedRegions).optional(),
  overflow: z.boolean().optional(),
  clipped: z.boolean().optional(),
});
export type ReceiptInput = z.infer<typeof ReceiptInputSchema>;

export const ReceiptSchema = z.strictObject({
  version: z.literal(1),
  id: z.uuid(),
  contextId: z.uuid(),
  docId: z.string().min(1).max(256),
  frameId: nodeId,
  revision: z.string().regex(/^[a-z0-9-]{1,64}$/),
  /** Consumidor que obtuvo el contexto. Hoy solo el cliente externo autorizado. */
  consumer: z.literal("external"),
  check: z.literal("visual"),
  status: z.enum(RECEIPT_STATUSES),
  viewportWidth: z.int().min(1).max(4000),
  /** Referencia opaca del informe: huella del PNG medido (o de la referencia si no hubo imagen comparable). */
  artifact: hex,
  score: z.number().min(0).max(1).optional(),
  different: count.optional(),
  pixels: count.optional(),
  regions: z.strictObject({ checked: z.int().min(0).max(256), failed: z.int().min(0).max(256) }).optional(),
  failedRegions: z.array(z.string().regex(/^[^\p{Cc}\p{Cf}]{1,512}$/u)).max(RECEIPT_LIMITS.failedRegions).optional(),
  overflow: z.boolean().optional(),
  clipped: z.boolean().optional(),
  at: z.number().int().nonnegative(),
  accepted: z.strictObject({ at: z.number().int().nonnegative(), withDifferences: z.boolean() }).optional(),
});
export type HandoffReceipt = z.infer<typeof ReceiptSchema>;

/** Solo una comparación completa puede aceptarla una persona; el resto no acredita nada. */
export const isAcceptable = (status: ReceiptStatus) => status === "match" || status === "different";

/** Contexto vigente proyectado al editor: sin id (conocerlo no da autoridad) ni contenido. */
export interface ContextSummary {
  format: "react" | "html" | "structure";
  revision: string;
  expires: number;
  referenceGranted: boolean;
}

/** Proyección para el editor (WS `handoff:status`). `current` se calcula contra la revisión vigente. */
export interface HandoffStatus {
  docId: string;
  frameId: string;
  revision: string;
  contexts: ContextSummary[];
  /** Recibos del frame, recientes primero, con su vigencia. */
  receipts: (HandoffReceipt & { current: boolean })[];
}
