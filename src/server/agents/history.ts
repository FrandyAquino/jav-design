import { TeamTargetSchema } from "../../core/agents/team.ts";
import { chmod, rename, writeFile } from "node:fs/promises";
import { ATTACHMENT_ID, threadTitle, type AgentProvider, type ChatThread } from "../../core/agents/chat.ts";
import { parseJudgeLink, parseThreadGroup } from "../../core/agents/group.ts";
import { groupSettings, parseSettings } from "../../core/agents/settings.ts";
import { parseUsage } from "../../core/agents/usage.ts";
import { judgeSettings } from "./groupThreads.ts";
import { persistable } from "./queue.ts";

// Historial del chat (`documents/.agents.json`) al arrancar: cada hilo guardado se revalida antes de volver al
// runner (ajustes, grupo, juez, adjuntos), porque de él salen argumentos del CLI, zonas y permisos del RPC.

/** Hilo nuevo y vacío (`idle`, sin turnos ni sesiones); `extra` añade ajustes, grupo o juez. */
export function blankThread(
  id: string,
  provider: AgentProvider,
  model: string,
  title: string,
  agentName: string,
  extra: Partial<Pick<ChatThread, "settings" | "group" | "judge">> = {},
): ChatThread {
  const now = new Date().toISOString();
  return { id, provider, model, title: threadTitle(title), agentName, status: "idle", items: [], sessions: {}, createdAt: now, updatedAt: now, ...extra };
}

/** Revalida en sitio un hilo guardado y lo devuelve (un hilo con una forma imposible lanza: el runner para ahí). */
export function restoreThread(t: ChatThread & { sessionId?: string }): ChatThread {
  if (t.team) {
    if (!/^team-[a-f0-9-]{36}$/.test(t.team.id) || !/^member-[a-f0-9-]{36}$/.test(t.team.participantId)) throw new Error("Identidad de equipo inválida.");
    TeamTargetSchema.parse(t.team.target);
  }
  // Historial anterior a los roles: una sola sesión, del diseñador UI.
  t.sessions ??= t.sessionId ? { ui: t.sessionId } : {};
  delete t.sessionId;
  // Dueño de la sesión del Crítico (otra familia): uno desconocido o igual al del hilo no se guarda.
  if (t.criticProvider === t.provider) delete t.criticProvider;
  else if (t.criticProvider !== undefined && t.criticProvider !== "claude" && t.criticProvider !== "codex") {
    delete t.criticProvider;
    delete t.sessions.critic;
  }
  // Un proceso que corría cuando se apagó el servidor ya no existe.
  if (t.status === "running") t.status = "idle";
  delete t.reviewLeft;
  // Cola y puntos de control viven solo en memoria (spec 022 · D5, D7): nada se reenvía solo tras un reinicio.
  delete t.queue;
  delete t.queuePaused;
  delete t.checkpoints;
  const usage = parseUsage(t.usage);
  if (usage) t.usage = usage;
  else delete t.usage;
  // Ajustes guardados: se revalidan (van a la línea de comandos); un plan a medias se descarta.
  const saved = t as ChatThread;
  if (saved.settings) {
    try {
      saved.settings = parseSettings(saved.provider, saved.settings);
    } catch {
      delete saved.settings;
    }
  }
  if (saved.pendingPlan && !saved.pendingPlan.ready) delete saved.pendingPlan;
  // Grupo (spec 021): de él salen la zona y las herramientas; uno roto se descarta y el hilo queda suelto.
  if (saved.group !== undefined) {
    const group = parseThreadGroup(saved.group);
    if (group) saved.group = group;
    else delete saved.group;
  }
  // Crítico de variantes (spec 019 · V6): de él sale el «solo lectura» del RPC; roto → hilo suelto.
  if (saved.judge !== undefined) {
    const judge = parseJudgeLink(saved.judge);
    if (judge) saved.judge = judge;
    else delete saved.judge;
  }
  // Un juez no es miembro de ningún grupo: si llegan las dos cosas, gana la más restrictiva (solo lectura).
  if (saved.judge) delete saved.group;
  if (saved.judge && saved.settings) saved.settings = judgeSettings(saved.settings);
  if (saved.group && saved.settings) {
    try {
      saved.settings = groupSettings(saved.settings);
    } catch {
      delete saved.settings;
    }
  }
  for (const i of t.items) {
    if (i.attachments) i.attachments = Array.isArray(i.attachments) ? i.attachments.filter((a) => ATTACHMENT_ID.test(a?.id ?? "")) : undefined;
  }
  const first = t.items.find((i) => i.kind === "user");
  if (first) t.title = threadTitle(first.text);
  for (const i of t.items) if (i.status === "running") i.status = "error";
  return t;
}

/** Escribe el historial de forma atómica (tmp + rename), sin cola ni puntos de control. Contiene tus prompts: 0600. */
export async function writeHistory(file: string, threads: readonly ChatThread[]): Promise<void> {
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(threads.map(persistable), null, 1), { mode: 0o600 });
  await chmod(tmp, 0o600);
  await rename(tmp, file);
}
