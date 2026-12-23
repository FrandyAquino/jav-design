import type { PresenceScan } from "../../core/editorProtocol.ts";
import type { JavDocument } from "../../core/model/types.ts";

/** Solo el transporte puede asociar una observación a una llamada ya autorizada. */
export const READ_PRESENCE = Symbol("lectura");
export interface ReadTarget {
  doc: JavDocument;
  docId: string;
  pageId?: string;
  ids: readonly string[];
  teamRef?: string;
}
export type FinishRead = (phase: Exclude<PresenceScan["phase"], "start">, result?: unknown) => void;
export type BeginRead = (method: PresenceScan["method"], params: Record<string, unknown>, target: ReadTarget) => FinishRead | undefined;
export interface ReadContext {
  signal: AbortSignal;
  begin(target: ReadTarget): void;
}

/** El cierre HTTP puede adelantarse a la resolución del puente. Solo gana el primer desenlace. */
export function observeRead(method: string, params: Record<string, unknown>, signal: AbortSignal, report?: BeginRead, teamRef?: string) {
  if (method !== "getNodes" && method !== "searchNodes" && method !== "screenshot") return;
  let finish: FinishRead | undefined;
  const end: FinishRead = (phase, result) => {
    const publish = finish;
    finish = undefined;
    signal.removeEventListener("abort", abort);
    try { publish?.(phase, result); } catch { /* Un observador no cambia el resultado de la herramienta. */ }
  };
  const abort = () => end("cancelled");
  const context: ReadContext = {
    signal,
    begin(target) {
      signal.throwIfAborted();
      if (finish || !report) return;
      try { finish = report(method, params, { ...target, teamRef }); } catch { return; }
      if (finish) signal.addEventListener("abort", abort, { once: true });
    },
  };
  return { context, end };
}
