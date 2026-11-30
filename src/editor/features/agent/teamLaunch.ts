/**
 * «Mejorar el frame seleccionado» del popover «Ejecución» (spec 065 · D7): lanza un equipo coordinado (spec 062)
 * sobre el frame elegido en vez de un grupo de la spec 021. Puro (sin React ni store): decide si hay destino y
 * permisos, y arma la petición `team:request` que antes armaba el formulario de la pestaña Equipo.
 */
import type { AgentProvider, AgentRole } from "../../../core/agents/chat.ts";
import type { AgentSettings } from "../../../core/agents/settings.ts";
import type { TeamLaunchRequest, TeamTarget } from "../../../core/agents/team.ts";
import { inferTeamTarget } from "../../../core/agents/teamTarget.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import type { LaunchDraft } from "./launchModel.ts";

/** El runtime de equipos admite 1…5 trabajadores. */
export const MAX_TEAM_WORKERS = 5;
export const TEAM_TOO_MANY = "Como mucho 5 agentes en un equipo";
export const TEAM_NEEDS_TWO = "Hace falta al menos 2 agentes";
export const TEAM_LABEL = "Mejorar el frame seleccionado";
export const TEAM_HINT = "Un coordinador reparte tareas sobre ese frame (con dependencias) y revisa; los cambios se aplican al mismo frame.";
export const TEAM_READONLY = "El modo plan o de solo lectura no permite iniciar un equipo";
export const TEAM_NO_IMAGES = "Un equipo no admite imágenes adjuntas";

export type TeamCheck = { target: TeamTarget; name: string; problem: null } | { target: null; name: ""; problem: string };

/** Destino del equipo: el frame seleccionado o mencionado en el encargo, o el motivo (el texto del error). */
export function teamCheck(doc: JavDocument | null, docId: string, selection: readonly string[], task: string, pageId?: string): TeamCheck {
  if (!doc) return { target: null, name: "", problem: "Abre un documento" };
  try {
    const target = inferTeamTarget(doc, docId, selection, task, pageId);
    return { target, name: locate(doc, target.frameId)?.node.name || target.frameId, problem: null };
  } catch (e) {
    return { target: null, name: "", problem: e instanceof Error ? e.message : String(e) };
  }
}

/** Plan, Crítico o Solo lectura: no pueden cambiar el frame, así que no inician equipos. */
export function teamReadonly(role: AgentRole, settings: Pick<AgentSettings, "plan" | "permissions">): string | null {
  return role === "critic" || settings.plan || settings.permissions.level === "read" ? TEAM_READONLY : null;
}

export interface TeamContext {
  check: TeamCheck;
  readonlyReason: string | null;
  images: number;
  task: string;
  available: Partial<Record<AgentProvider, boolean>>;
}

/** Motivo por el que no se puede iniciar el equipo (el `data-tip` de Lanzar) o null. */
export function teamBlocker(draft: Pick<LaunchDraft, "rows">, ctx: TeamContext): string | null {
  if (ctx.images > 0) return TEAM_NO_IMAGES;
  if (!ctx.task.trim()) return "Escribe el encargo";
  if (ctx.check.problem) return ctx.check.problem;
  if (ctx.readonlyReason) return ctx.readonlyReason;
  if (draft.rows.length > MAX_TEAM_WORKERS) return TEAM_TOO_MANY;
  const provider = draft.rows[0]?.provider ?? "claude";
  if (provider !== "api" && !ctx.available[provider]) return provider === "codex" ? "Codex no está instalado" : "Claude Code no está instalado";
  return null;
}

/** Petición `team:request` de lanzar: proveedor, modelo y esfuerzo de la primera fila; presupuesto solo en Claude. */
export function toTeamRequest(
  draft: Pick<LaunchDraft, "rows">,
  input: { task: string; target: TeamTarget; budgetUsd?: number | null },
): { action: "launch"; spec: TeamLaunchRequest } {
  const row = draft.rows[0]!;
  const options = {
    maxWorkers: Math.min(MAX_TEAM_WORKERS, Math.max(1, draft.rows.length)),
    maxRounds: 3,
    maxTokens: 300_000,
    timeoutMs: 20 * 60_000,
    providers: [row.provider],
    ...(row.effort ? { effort: row.effort } : {}),
    ...(row.model ? { model: row.model } : {}),
    ...(row.provider === "claude" && input.budgetUsd ? { budgetUsd: input.budgetUsd } : {}),
  };
  return { action: "launch", spec: { objective: input.task.trim(), target: input.target, options } as TeamLaunchRequest };
}
