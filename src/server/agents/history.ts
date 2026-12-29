import { existsSync } from "node:fs";
import { TeamTargetSchema } from "../../core/agents/team.ts";
import { readRecoveryFile, writeRecoveryFile, writeRecoveryFileAsync } from "./chatRecoveryStorage.ts";
import { ATTACHMENT_ID, MAX_QUEUE, MAX_ATTACHMENTS, MAX_REVIEW_ROUNDS, threadTitle, type AgentProvider, type ChatThread } from "../../core/agents/chat.ts";
import { parseJudgeLink, parseThreadGroup } from "../../core/agents/group.ts";
import { groupSettings, parseSettings } from "../../core/agents/settings.ts";
import { parseUsage } from "../../core/agents/usage.ts";
import { judgeSettings } from "./groupThreads.ts";
import { isSkillName } from "../../core/agents/skills.ts";
import { MAX_PROMPT } from "./turnInput.ts";
import { persistable, QUEUE_ID } from "./queue.ts";
import { closeOpenItems } from "./transcript.ts";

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
  // Las colas se recuperan pausadas; los checkpoints vienen de su archivo privado.
  const savedQueue = t.queue;
  if (t.queueVersion !== undefined && t.queueVersion !== 1) throw new Error("Versión de cola no compatible");
  delete t.orchestraRecovery;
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
    else {
      if (savedQueue?.length || t.queueInFlight) throw new Error("El grupo de la cola guardada es inválido");
      delete saved.group;
    }
  }
  // Crítico de variantes (spec 019 · V6): de él sale el «solo lectura» del RPC; roto → hilo suelto.
  if (saved.judge !== undefined) {
    const judge = parseJudgeLink(saved.judge);
    if (judge) saved.judge = judge;
    else {
      if (savedQueue?.length || t.queueInFlight) throw new Error("El permiso de lectura de la cola guardada es inválido");
      delete saved.judge;
    }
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
  // Se valida toda la cola: un mensaje roto no se convierte silenciosamente en otro encargo.
  if (savedQueue !== undefined) {
    if (!Array.isArray(savedQueue) || savedQueue.length > MAX_QUEUE + 1) throw new Error("Cola guardada inválida");
    const ids = new Set<string>();
    t.queue = savedQueue.map((m) => {
      if (!m || !QUEUE_ID.test(m.id) || ids.has(m.id) || typeof m.text !== "string" || m.text.length > MAX_PROMPT ||
          !["designer", "ui", "ux", "critic"].includes(m.role) || !Number.isInteger(m.review) || m.review < 0 || m.review > MAX_REVIEW_ROUNDS ||
          typeof m.withSelection !== "boolean" || typeof m.at !== "string" || (m.skill !== undefined && !isSkillName(m.skill))) throw new Error("Mensaje guardado inválido");
      ids.add(m.id);
      const settings = parseSettings(t.provider, m.settings);
      if (m.attachments !== undefined && (!Array.isArray(m.attachments) || m.attachments.length > MAX_ATTACHMENTS || m.attachments.some(a => !ATTACHMENT_ID.test(a?.id ?? "")))) throw new Error("Adjuntos guardados inválidos");
      if (m.context && (typeof m.context.docId !== "string" || typeof m.context.pageId !== "string" || !Array.isArray(m.context.selection) || m.context.selection.length > 12 || m.context.selection.some(id => typeof id !== "string"))) throw new Error("Contexto guardado inválido");
      return { ...m, settings: t.judge ? judgeSettings(settings) : t.group ? groupSettings(settings) : settings };
    });
    if (t.queue.length) t.queuePaused = true;
  }
  if (t.queueInFlight) {
    const m = t.queueInFlight;
    t.items.push({ id: Math.max(0, ...t.items.map(i => i.id)) + 1, kind: "status", at: new Date().toISOString(), text: `Envío interrumpido; su resultado puede ser desconocido. No se reenviará automáticamente: ${typeof m.text === "string" ? m.text.slice(0, MAX_PROMPT) : ""}` });
    delete t.queueInFlight;
  }
  for (const i of t.items) {
    if (i.attachments) i.attachments = Array.isArray(i.attachments) ? i.attachments.filter((a) => ATTACHMENT_ID.test(a?.id ?? "")) : undefined;
  }
  const first = t.items.find((i) => i.kind === "user");
  if (first) t.title = threadTitle(first.text);
  closeOpenItems(t);
  return t;
}

/** Escribe el historial de forma atómica (tmp + rename), incluida la cola, sin valores de puntos de control. Contiene tus prompts: 0600. */
// El historial anterior no tenía límite: se conserva completo con un margen propio de 128 MiB.
const MAX_HISTORY_BYTES = 128 * 1024 * 1024;

export function writeHistorySync(file: string, threads: readonly ChatThread[]): void {
  writeRecoveryFile(file, threads.map(persistable), MAX_HISTORY_BYTES);
}

export async function writeHistory(file: string, threads: readonly ChatThread[]): Promise<void> {
  await writeRecoveryFileAsync(file, threads.map(persistable), MAX_HISTORY_BYTES);
}

export async function readHistory(file: string): Promise<(ChatThread & { sessionId?: string })[]> {
  const value = readRecoveryFile(file, MAX_HISTORY_BYTES);
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("Historial de chat inválido");
  return value as (ChatThread & { sessionId?: string })[];
}

// Diario de la cola (`.agents-queue.json`): confirma encolar, consumir e interrumpir sin reescribir el historial de
// todos los hilos. Solo lleva los hilos con cola o intención en curso, sin mensajes ni diagnósticos: su coste no crece
// con el historial ajeno. Si existe, manda sobre los campos de cola de `.agents.json`; sin él (historiales anteriores)
// se usa lo que traiga el historial.
const MAX_QUEUE_JOURNAL_BYTES = 8 * 1024 * 1024;

interface QueueJournal { version: 1; threads: ChatThread[] }

function queueJournalOf(threads: readonly ChatThread[]): QueueJournal {
  const entries = threads.filter((t) => t.queue?.length || t.queueInFlight).map((t) => {
    const { items: _items, turnDiagnostics: _diagnostics, ...rest } = persistable(t);
    return { ...rest, items: [] } as ChatThread;
  });
  return { version: 1, threads: entries };
}

/** Sin colas ni diario previo no hay nada que confirmar: el historial basta (y no se crea un archivo vacío). */
const nothingToJournal = (file: string, journal: QueueJournal) => !journal.threads.length && !existsSync(file);

export function writeQueueJournalSync(file: string, threads: readonly ChatThread[]): void {
  if (nothingToJournal(file, queueJournalOf(threads))) return;
  writeRecoveryFile(file, queueJournalOf(threads), MAX_QUEUE_JOURNAL_BYTES);
}

export async function writeQueueJournal(file: string, threads: readonly ChatThread[]): Promise<void> {
  if (nothingToJournal(file, queueJournalOf(threads))) return;
  await writeRecoveryFileAsync(file, queueJournalOf(threads), MAX_QUEUE_JOURNAL_BYTES);
}

/** Aplica el diario sobre el historial leído (en sitio). Un diario con otra forma impide arrancar: nunca se ignora. */
export function mergeQueueJournal(file: string, saved: (ChatThread & { sessionId?: string })[]): void {
  const value = readRecoveryFile(file, MAX_QUEUE_JOURNAL_BYTES) as Partial<QueueJournal> | undefined;
  if (value === undefined) return;
  if (!value || value.version !== 1 || !Array.isArray(value.threads)) throw new Error("Diario de cola inválido");
  const byId = new Map<string, ChatThread>();
  for (const t of value.threads) {
    if (!t || typeof t.id !== "string" || byId.has(t.id) || !Array.isArray(t.items) || t.items.length) throw new Error("Diario de cola inválido");
    byId.set(t.id, t);
  }
  for (const t of saved) {
    delete t.queue;
    delete t.queueInFlight;
    delete t.queueVersion;
    const entry = byId.get(t.id);
    if (!entry) continue;
    byId.delete(t.id);
    if (entry.queue !== undefined) t.queue = entry.queue;
    if (entry.queueInFlight !== undefined) t.queueInFlight = entry.queueInFlight;
    if (entry.queueVersion !== undefined) t.queueVersion = entry.queueVersion;
  }
  // Hilo nuevo que aún no llegó al historial periódico: vuelve con sus ajustes y su cola, sin mensajes.
  saved.push(...byId.values());
}
