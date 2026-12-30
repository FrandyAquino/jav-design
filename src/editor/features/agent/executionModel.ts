/**
 * Lo que el popover «Ejecución» (spec 065 · D1) hace con el borrador del lanzador: nº de agentes, modo, «Explorar
 * variaciones», coste. Puro (sin React ni store); la lógica de filas, partes y envío sigue en `launchModel.ts`.
 *
 * Idea: el borrador guarda el modo real (`split`, `compare` o `variants`). «Explorar variaciones» ≠ No es el modo
 * `variants` con tantas filas como variaciones; al volver a No se recupera el modo y el nº de agentes de antes
 * (`draft.back`). Con un agente y sin variaciones no hay grupo: el compositor de siempre (`isSingle`).
 */
import type { GroupMode } from "../../../core/agents/group.ts";
import { MAX_EXPLORE, initialDraft, setCount, setMode, type CatalogModel, type LaunchDraft, type MultiPrefs } from "./launchModel.ts";
import { usesLead } from "./launchFlags.ts";
import { MAX_TEAM_WORKERS, TEAM_HINT, TEAM_LABEL } from "./teamLaunch.ts";

export { MAX_EXPLORE };

/** Valores de los selectores 1…6 y de «Explorar variaciones». */
export const AGENT_COUNTS = [1, 2, 3, 4, 5, 6] as const;
export const EXPLORE_COUNTS = [0, 1, 2, 3, 4, 5, 6] as const;

/** Los tres modos con 2+ agentes: `team` es «Mejorar el frame seleccionado» (equipo coordinado, D7). */
export type BaseMode = "split" | "compare" | "team";

export const BASE_MODE_OPTIONS: { value: BaseMode; label: string; hint: string }[] = [
  { value: "split", label: "Repartir el trabajo", hint: "Un coordinador divide tu encargo y cada agente hace una parte del mismo diseño." },
  { value: "compare", label: "Versiones separadas", hint: "Todos hacen el mismo encargo, cada uno en su frame, para comparar." },
  { value: "team", label: TEAM_LABEL, hint: TEAM_HINT },
];

export const EXPLORE_TIP = "Cada agente hace una variación del frame seleccionado.";
export const AGENTS_LOCKED_TIP = "Con variaciones, el número de agentes es el de variaciones";
export const NEEDS_FRAME = "Selecciona un frame";

/** Variaciones pedidas (0 = No). */
export const exploreOf = (draft: Pick<LaunchDraft, "mode" | "rows">): number => (draft.mode === "variants" ? draft.rows.length : 0);

/** Modo de trabajo de fondo: el actual o, explorando, al que se vuelve con «No». */
export const baseModeOf = (draft: Pick<LaunchDraft, "mode" | "back" | "team">): BaseMode =>
  draft.mode === "variants" ? (draft.back?.team ? "team" : (draft.back?.mode ?? "split")) : draft.team ? "team" : draft.mode;

/** Nº de agentes (1…6). Con variaciones no se toca: lo marca «Explorar variaciones». */
export function setAgents(draft: LaunchDraft, n: number, catalog: readonly CatalogModel[]): LaunchDraft {
  return draft.mode === "variants" ? draft : setCount(draft, n, catalog);
}

/** Repartir o Versiones separadas. Explorando, solo cambia el modo al que se volverá. */
export function setBaseMode(draft: LaunchDraft, mode: BaseMode, catalog: readonly CatalogModel[]): LaunchDraft {
  const team = mode === "team";
  const real: "split" | "compare" = team ? "split" : mode;
  if (draft.mode === "variants") return { ...draft, back: { mode: real, count: draft.back?.count ?? 1, ...(team ? { team } : {}) } };
  // Un equipo admite 1…5 trabajadores: con 6 se recorta a 5 al elegirlo.
  const next = { ...setMode(draft, real as GroupMode, catalog), team };
  return team ? setCount(next, Math.min(next.rows.length, MAX_TEAM_WORKERS), catalog) : next;
}

/** «Explorar variaciones»: 0 = No (vuelve a lo de antes); 1…5 = esas variaciones del frame seleccionado. */
export function setExplore(draft: LaunchDraft, n: number, catalog: readonly CatalogModel[]): LaunchDraft {
  if (!Number.isFinite(n) || n <= 0) {
    if (draft.mode !== "variants") return draft;
    const back = draft.back ?? { mode: "split" as const, count: 1 };
    const team = !!back.team;
    return { ...setCount({ ...setMode(draft, back.mode, catalog), team }, back.count, catalog), back: null };
  }
  let next = draft;
  if (draft.mode !== "variants") {
    const back = { mode: draft.mode as "split" | "compare", count: draft.rows.length, ...(draft.team ? { team: true } : {}) };
    // Un equipo mejora un frame; las variaciones lo copian: no se combinan.
    next = { ...setMode({ ...draft, team: false }, "variants", catalog), back };
  }
  return setCount(next, n, catalog);
}

/** Borrador del popover sin grupo: lo recordado, con un agente y sin variaciones («Agentes: 1» por defecto). */
export function idleDraft(
  multi: MultiPrefs,
  base: Parameters<typeof initialDraft>[1],
  catalog: readonly CatalogModel[],
  appliedStyle: string | null,
): LaunchDraft {
  const mode: BaseMode = multi.mode === "compare" ? "compare" : "split";
  return initialDraft({ ...multi, mode, count: 1 }, base, catalog, { appliedStyle });
}

/** ¿Planifica un orquestador (y cuenta en el coste)? */
export { usesLead };

/** Mensajes de coste: agentes + el orquestador. null con un solo agente sin orquestador (es un mensaje normal). */
export function costMultiplier(draft: Pick<LaunchDraft, "mode" | "rows" | "team">): number {
  return draft.rows.length + (usesLead(draft) ? 1 : 0);
}

export function costLine(draft: Pick<LaunchDraft, "mode" | "rows" | "team">): string | null {
  const n = costMultiplier(draft);
  return n > 1 ? `≈ ${n}× el coste de un mensaje` : null;
}

/** Resumen de la píldora y de su nombre accesible: «3 agentes · Repartir», «2 variaciones · Layout». */
export function executionSummary(draft: Pick<LaunchDraft, "mode" | "rows" | "axis" | "back" | "team">): string {
  const n = draft.rows.length;
  if (draft.mode === "variants") {
    const axis = draft.axis === "layout" ? "Layout" : draft.axis === "style" ? "Estilo" : "Creativo";
    return `${n} ${n === 1 ? "variación" : "variaciones"} · ${axis}`;
  }
  return `${n} ${n === 1 ? "agente" : "agentes"} · ${draft.team ? "Mejorar el frame" : draft.mode === "split" ? "Repartir" : "Versiones separadas"}`;
}

/** Texto bajo «Qué variar». */
export const AXIS_HINT: Record<"layout" | "style" | "creative", string> = {
  layout: "Misma identidad visual, otra disposición y jerarquía.",
  style: "Misma estructura, otra dirección visual.",
  creative: "Libre: inspiración de otro campo; puede replantear el concepto.",
};
