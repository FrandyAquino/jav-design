import { COMPARE_LIMITS, type CompareCell } from "../../../core/model/responsiveCompare.ts";

export type CellState<R> =
  | { status: "pending" }
  | { status: "running" }
  | { status: "done"; result: R }
  | { status: "error"; message: string }
  | { status: "cancelled" };

export type RunEnd = "done" | "partial" | "cancelled" | "stale" | "timeout";

export interface RunOptions<R> {
  cells: readonly CompareCell[];
  capture: (cell: CompareCell, signal: AbortSignal) => Promise<R>;
  /** Documento, revisión o raíz ya no son los del inicio. */
  isStale: () => boolean;
  onCell: (key: string, state: CellState<R>) => void;
  /** Libera un resultado que llega cuando ya no se va a publicar (cancelado u obsoleto). */
  dispose?: (result: R) => void;
  signal: AbortSignal;
  cellTimeoutMs?: number;
  totalTimeoutMs?: number;
  now?: () => number;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Vistas en serie: una a la vez, cada una con su plazo y el total acotado. Cancelar, quedar obsoleto o agotar el plazo
 * marca las restantes como canceladas; un fallo aislado deja la comparación parcial y sigue con la siguiente.
 */
export async function runComparison<R>(opts: RunOptions<R>): Promise<RunEnd> {
  const now = opts.now ?? (() => performance.now());
  const deadline = now() + (opts.totalTimeoutMs ?? COMPARE_LIMITS.totalTimeoutMs);
  let failed = false;
  let end: RunEnd | null = null;
  for (const cell of opts.cells) {
    if (!end) {
      if (opts.signal.aborted) end = "cancelled";
      else if (opts.isStale()) end = "stale";
      else if (now() > deadline) end = "timeout";
    }
    if (end) { opts.onCell(cell.key, { status: "cancelled" }); continue; }
    opts.onCell(cell.key, { status: "running" });
    const timeout = AbortSignal.timeout(Math.max(1, Math.min(opts.cellTimeoutMs ?? COMPARE_LIMITS.cellTimeoutMs, deadline - now())));
    const signal = AbortSignal.any([opts.signal, timeout]);
    try {
      const result = await opts.capture(cell, signal);
      if (opts.signal.aborted || opts.isStale()) {
        opts.dispose?.(result);
        end = opts.signal.aborted ? "cancelled" : "stale";
        opts.onCell(cell.key, { status: "cancelled" });
        continue;
      }
      opts.onCell(cell.key, { status: "done", result });
    } catch (error) {
      if (opts.signal.aborted) { end = "cancelled"; opts.onCell(cell.key, { status: "cancelled" }); continue; }
      failed = true;
      opts.onCell(cell.key, { status: "error", message: timeout.aborted ? "Se agotó el tiempo de esta vista." : message(error) });
    }
  }
  return end ?? (failed ? "partial" : "done");
}
