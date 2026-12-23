import type { FontInput } from "../../core/model/fontsPatch.ts";
import { MAX_CREATED_IMPORT_LANE } from "../../core/operations/limits.ts";

/** Datos internos de la captura; ni los bytes de fuentes ni la señal llegan por JSON. */
export const BATCH_WEB_IMPORT = Symbol("batchWebImport");
export interface WebImportBatch {
  fonts: FontInput[];
  signal?: AbortSignal;
  assertCurrent?(): void;
  verifySelection?(): Promise<void>;
  operationId?: string;
  onRootName?(name: string): void;
}
export class WebFontConflict extends Error {}

/** Guarda interna, imposible de enviar por JSON; se ejecuta bajo el candado del lote. */
export const BATCH_GUARD = Symbol("batchGuard");

/** Validación interna del resultado, todavía dentro del candado y antes de confirmar. */
export const BATCH_RESULT_GUARD = Symbol("batchResultGuard");

/** Exclusivo del manejador de Pen del editor. La guarda final también se comprueba al confirmar. */
export const PEN_COMMIT = Symbol("penCommit");

/**
 * Spec 066 · D7: carril interno de importación. Solo lo ponen llamadas del propio servidor (`p[BATCH_LANE] = "import"`);
 * un símbolo no viaja por JSON, así que ni `POST /api/rpc`, ni el WS, ni el MCP pueden pedirlo. Una clave de texto
 * `lane` en los parámetros se rechaza en `rpc.batch`.
 */
export const BATCH_LANE = Symbol("batchLane");
export type BatchLane = "import";

/**
 * Apagado hasta que la revisión de rendimiento de F3-T4 dé un veredicto aprobado (lo enciende F3-T6). Apagado, un
 * lote con el carril sigue con los topes de siempre.
 */
export const IMPORT_LANE_ENABLED = false;

/** Tope de nodos creados que pide un carril, o `undefined` (el de siempre) si no hay carril o está apagado. */
export function laneMaxCreated(lane: unknown, enabled: boolean = IMPORT_LANE_ENABLED): number | undefined {
  return enabled && lane === "import" ? MAX_CREATED_IMPORT_LANE : undefined;
}

/** Rechazo explícito de la clave de texto `lane` (nunca se interpreta como el carril). */
export const LANE_PARAM_MESSAGE = "lane no es un parámetro de jav_batch_design";
