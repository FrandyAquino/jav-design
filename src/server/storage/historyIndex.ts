import { z } from "zod";
import {
  AUTO_VERSION_LIMIT,
  HISTORY_STEP_LIMIT,
  MANUAL_VERSION_LIMIT,
  MAX_HISTORY_WARNINGS,
  SNAPSHOT_HASH_RE,
  VERSION_ID_RE,
  VERSION_NAME_MAX,
  WARNING_ID_RE,
} from "../../core/model/history.ts";

/**
 * Sprint 7 · índice del historial de un documento (`.jav-history/<id>/index.json`). Lo escribe Jav, pero el disco
 * es dato no confiable: se valida entero y un índice que no pasa se aparta (nunca se usa a medias).
 *
 * `head` es la huella del texto que Jav escribe en `<id>.jav` en la misma operación. Transacción en dos fases:
 *
 * 1. Índice **pendiente** (`pending: true`, `prevHead` = huella que tenía el archivo antes) → `<id>.jav`.
 * 2. Tras sincronizar el `.jav`, índice **cerrado** (sin `pending` ni `prevHead`).
 *
 * Solo un índice pendiente cuyo `prevHead` coincide con el archivo es un corte entre índice y documento (manda
 * `head`). Un índice cerrado nunca: si el archivo vuelve a los bytes anteriores (Git, copia de seguridad, otro
 * editor), es un cambio externo. Índices de esta misma rama escritos antes del cierre (con `prevHead` y sin
 * `pending`) son ambiguos y se tratan como cambio externo: se abre el archivo y `head` queda en deshacer.
 */

const hash = z.string().regex(SNAPSHOT_HASH_RE);
const bytes = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const text = (max: number) => z.string().max(max);

export const HistoryEntryRecord = z.object({
  hash,
  bytes,
  agent: text(200),
  summary: text(500),
  at: text(40),
}).strict();

export const VersionRecord = z.object({
  id: z.string().regex(VERSION_ID_RE),
  name: text(VERSION_NAME_MAX).min(1),
  kind: z.enum(["manual", "auto"]),
  createdAt: text(40),
  agent: text(200),
  hash,
  bytes,
}).strict();

export const WarningRecord = z.object({
  id: z.string().regex(WARNING_ID_RE),
  kind: z.enum(["recovered", "external", "history-reset", "step-lost"]),
  at: text(40),
}).strict();

export const HistoryIndexSchema = z.object({
  format: z.literal("jav-history"),
  version: z.literal(1),
  docId: z.string().max(128),
  head: z.object({ hash, bytes, name: text(200), updatedAt: text(40) }).strict(),
  prevHead: hash.optional(),
  /** Transacción abierta: el `.jav` aún puede ser `prevHead`. Se quita al cerrarla. */
  pending: z.literal(true).optional(),
  undo: z.array(HistoryEntryRecord).max(HISTORY_STEP_LIMIT),
  redo: z.array(HistoryEntryRecord).max(HISTORY_STEP_LIMIT),
  versions: z.array(VersionRecord).max(MANUAL_VERSION_LIMIT + AUTO_VERSION_LIMIT),
  warnings: z.array(WarningRecord).max(MAX_HISTORY_WARNINGS),
}).strict();

export type HistoryEntryRecord = z.infer<typeof HistoryEntryRecord>;
export type VersionRecord = z.infer<typeof VersionRecord>;
export type WarningRecord = z.infer<typeof WarningRecord>;
export type HistoryIndex = z.infer<typeof HistoryIndexSchema>;

/** Índice validado, o `null` si no tiene forma (o no es de este documento). */
export function parseHistoryIndex(raw: string, docId: string): HistoryIndex | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = HistoryIndexSchema.safeParse(json);
  if (!result.success || result.data.docId !== docId) return null;
  return result.data;
}
