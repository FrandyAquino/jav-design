/**
 * Lecturas puras del borrador del lanzador (spec 065): qué parte del trabajo escribe la persona y qué decide el
 * orquestador. Sin ellas el borrador manda `orchestrate`/`auto`; con partes o direcciones escritas en «Avanzado»,
 * el comportamiento de antes (las partes y direcciones fijas).
 */
import { cleanPart } from "../../../core/agents/group.ts";
import type { LaunchDraft } from "./launchModel.ts";

/** Repartir con alguna parte escrita a mano: el orquestador no reparte (comportamiento de la spec 021). */
export const hasManualParts = (draft: Pick<LaunchDraft, "mode" | "rows">): boolean =>
  draft.mode === "split" && draft.rows.some((r) => !!cleanPart(r.part));

/** Variaciones con alguna dirección escrita a mano: el orquestador no las escribe (`variant.auto` apagado). */
export const hasManualDirections = (draft: Pick<LaunchDraft, "mode" | "rows">): boolean =>
  draft.mode === "variants" && draft.rows.some((r) => !!cleanPart(r.direction));

/** ¿Planifica un orquestador? Repartir sin partes a mano (con 2+ agentes) o variaciones sin direcciones a mano. */
export const usesLead = (draft: Pick<LaunchDraft, "mode" | "rows" | "team">): boolean =>
  draft.mode === "variants"
    ? !hasManualDirections(draft)
    : draft.mode === "split" && draft.rows.length > 1 && (draft.team || !hasManualParts(draft));

/** «Una a una»: lo elegido, o por defecto activo con un solo agente y apagado con varios. */
export const sequentialOf = (draft: Pick<LaunchDraft, "sequential" | "rows">): boolean => draft.sequential ?? draft.rows.length === 1;

/** Un solo agente y sin variaciones: el compositor de siempre, sin grupo. */
export const isSingle = (draft: Pick<LaunchDraft, "mode" | "rows">): boolean => draft.mode !== "variants" && draft.rows.length <= 1;
