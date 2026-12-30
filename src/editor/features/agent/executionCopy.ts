/**
 * Una línea con lo que va a pasar al enviar desde el popover «Ejecución» («3 agentes dividen un diseño, cada uno
 * una parte · ≈ 4× el coste»). Puro; los cálculos de modo y coste siguen en `executionModel.ts`.
 */
import { baseModeOf, costMultiplier, exploreOf } from "./executionModel.ts";
import { isSingle, sequentialOf } from "./launchFlags.ts";
import type { LaunchDraft } from "./launchModel.ts";

const AXIS: Record<LaunchDraft["axis"], string> = { layout: "de layout", style: "de estilo", creative: "creativas" };

export function executionLine(draft: LaunchDraft, frame: string | null = null): string {
  if (isSingle(draft)) return "Un agente: como un mensaje normal.";
  const n = draft.rows.length;
  const cost = costMultiplier(draft);
  const tail = cost > 1 ? ` · ≈ ${cost}× el coste` : "";
  if (exploreOf(draft) > 0) {
    const what = `${n === 1 ? "Una variación" : `${n} variaciones`} ${AXIS[draft.axis]}${frame ? ` de «${frame}»` : ""}`;
    const how = n > 1 && sequentialOf(draft) ? ", una tras otra" : "";
    const judge = draft.judge && n > 1 ? "; el Crítico las puntúa" : "";
    return `${what}${how}${judge}${tail}.`;
  }
  const mode = baseModeOf(draft);
  if (mode === "team") return `${n} agentes mejoran ${frame ? `«${frame}»` : "el frame"} con un coordinador${tail}.`;
  if (mode === "compare") return `${n} agentes hacen el mismo encargo, cada uno en su frame${tail}.`;
  return `${n} agentes dividen un diseño: cada uno hace una parte${tail}.`;
}
