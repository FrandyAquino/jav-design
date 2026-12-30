import { MAX_REVIEW_ROUNDS, parseAgentNames, type AgentProvider, type AgentRole, type ChatThread } from "../../core/agents/chat.ts";
import { MAX_RUNNING_GROUP_AGENTS, parseJudgeLink, parseThreadGroup, type ThreadGroup } from "../../core/agents/group.ts";
import { groupSettings, leadSettings, parseSettings } from "../../core/agents/settings.ts";
import type { JudgeLink } from "../../core/agents/variants.ts";
import { groupCapMessage, judgeSettings, runningGrouped, type NameReservations } from "./groupThreads.ts";
import { blankThread } from "./history.ts";
import { criticAttachments, turnMessage, type AgentContext } from "./prompts.ts";
import { reviewPlan, type ReviewPlan } from "./reviewChain.ts";
import { push } from "./transcript.ts";
import { assertInstalled, assertPromptSize, installedProvider, type SendInput, type TurnAttachments, type TurnImage } from "./turnInput.ts";

// Primer turno de un agente en paralelo (spec 021 · D6) y del Crítico de variantes (spec 019 · V6). Valida todo lo
// que llega del lanzador (grupo, enlace del juez, nombre reservado, ajustes) y construye el hilo; arrancarlo es
// cosa del runner (`startNewThread`/`turn`), que la compone con sus dependencias explícitas.

/** Lo que estos flujos necesitan del runner. */
export interface GroupTurnHost {
  threads: Map<string, ChatThread>;
  bins: Record<AgentProvider, string | null>;
  context(withSelection?: boolean): Promise<AgentContext>;
  attachments: TurnAttachments;
  names: NameReservations;
  newThreadId(): string;
  /** Pone (o quita, con undefined) el plan de crítica de un hilo. */
  setPlan(threadId: string, plan: ReviewPlan | undefined): void;
  hasProcess(threadId: string): boolean;
  /** Registra el hilo nuevo y lanza su primer turno; si no llega a lanzarse, lo quita y relanza el error. */
  startNewThread(thread: ChatThread, name: string, role: AgentRole, message: string, images: readonly TurnImage[]): Promise<void>;
  /** Turno nuevo en un hilo que ya existe. */
  turn(thread: ChatThread, role: AgentRole, message: string): Promise<void>;
}

export interface GroupTurns {
  sendGrouped(input: SendInput, group: ThreadGroup, agentName: string, brief: string): Promise<ChatThread>;
  sendJudge(input: SendInput, link: JudgeLink, name: string, prompt: string): Promise<ChatThread>;
}

export function createGroupTurns(host: GroupTurnHost): GroupTurns {
  const { threads, names } = host;
  const nameTaken = (name: string) => [...threads.values()].some((t) => t.agentName === name);
  const assertFreeName = (name: string) => {
    if (nameTaken(name)) throw new Error(`ya hay una conversación con el nombre «${name}»`);
  };
  /** El nombre firma la zona (`zoneOf` busca por nombre) y el «solo lectura»: válido y de nadie más. */
  const checkedName = (agentName: unknown) => {
    const name = typeof agentName === "string" ? agentName : "";
    if (!name || parseAgentNames([name])[0] !== name) throw new Error("nombre de agente no válido");
    assertFreeName(name);
    return name;
  };
  /** Mensaje del turno con el contexto actual; si falla, el nombre reservado queda libre. */
  const message = async (name: string, withSelection: boolean | undefined, attachments: Parameters<typeof turnMessage>[1], text: string) => {
    try {
      const ctx = await host.context(withSelection);
      return turnMessage(ctx, attachments, text);
    } catch (err) {
      names.release([name]);
      throw err;
    }
  };
  const newThread = (provider: AgentProvider, title: string, agentName: string, extra: Required<Pick<ChatThread, "settings">> & Pick<ChatThread, "group" | "judge">) =>
    blankThread(host.newThreadId(), provider, extra.settings.model, title, agentName, extra);

  return {
    /**
     * Siempre un hilo nuevo, con el nombre reservado y el grupo que da el lanzador, rol Diseñador y
     * `groupSettings`. Se guarda como mensaje del usuario solo el encargo; el agente recibe `brief` + encargo.
     * `input.threadId`/`role` se ignoran.
     */
    async sendGrouped(input, group, agentName, brief) {
      const prompt = String(input.prompt ?? "").trim();
      const requested = input.attachments ?? [];
      if (!Array.isArray(requested)) throw new Error("adjuntos inválidos");
      if (!prompt) throw new Error("Escribe el encargo");
      const text = `${String(brief ?? "").trim()}\n\n${prompt}`;
      assertPromptSize(text);
      const provider = installedProvider(host.bins, input.provider);
      const settings = groupSettings(parseSettings(provider.id, input.settings, input.model));
      // El grupo decide la zona del RPC: se revalida aunque lo construya el lanzador.
      const checked = parseThreadGroup(group);
      if (!checked) throw new Error("grupo de agentes no válido");
      const name = checkedName(agentName);
      const role: AgentRole = "designer";
      const rounds = Math.max(0, Math.min(MAX_REVIEW_ROUNDS, Math.floor(Number(input.review) || 0)));
      const prepared = await host.attachments.prepare(provider.id, requested);
      const attachments = prepared.attachments;
      const images = prepared.images();

      const thread = newThread(provider.id, prompt, name, { settings, group: checked });
      push(thread, { kind: "user", text: prompt, role, docId: checked.docId, ...(attachments.length ? { attachments } : {}) });
      // El hilo solo se registra con el turno listo para arrancar: si el contexto o los argumentos fallan, no queda
      // un hilo de grupo a medio crear (con zona y nombre) y el nombre vuelve a estar libre.
      const msg = await message(name, input.withSelection, attachments, text);
      if (nameTaken(name)) {
        names.release([name]);
        assertFreeName(name);
      }
      host.setPlan(thread.id, reviewPlan(role, prompt, rounds, criticAttachments(attachments)));
      thread.reviewLeft = rounds || undefined;
      await host.startNewThread(thread, name, role, msg, images);
      return thread;
    },

    /**
     * El juez es un hilo propio con `judge` (sin `group` ni zona), rol Crítico (`READ_TOOLS`) y ajustes de solo
     * lectura. Si el grupo ya tiene juez, es un turno nuevo en ese hilo (`name` se ignora y se libera); si está
     * trabajando → «El Crítico ya está puntuando». Si no, un hilo nuevo con `name` (reservado con `reserveNames(1)`).
     * `prompt` es el texto del turno (`judgeBrief`); `input.prompt`, si llega, es lo que se guarda como mensaje
     * visible. Proveedor y ajustes salen de `input` al crear; adjuntos, rol, rondas y `threadId` se ignoran.
     */
    async sendJudge(input, link, name, prompt) {
      const checked = parseJudgeLink(link);
      if (!checked) throw new Error("juez de variantes no válido");
      const members = [...threads.values()].filter((t) => t.group?.id === checked.groupId);
      const lead = checked.lead === true;
      // El juez solo existe para un grupo de variantes vivo, del mismo origen (un editor no puntúa grupos MCP). El
      // orquestador (spec 065) empieza antes que su grupo: sus miembros, si ya hay, son de su mismo origen.
      if (lead ? members.some((t) => t.group!.origin !== checked.origin) : !members.length || members.some((t) => t.group!.mode !== "variants" || t.group!.origin !== checked.origin)) {
        throw new Error("Ese grupo no existe");
      }
      const busyText = lead ? "El orquestador ya está trabajando" : "El Crítico ya está puntuando";
      const text = String(prompt ?? "").trim();
      if (!text) throw new Error(lead ? "falta el encargo del orquestador" : "falta el encargo del Crítico");
      assertPromptSize(text);
      const visible = String(input.prompt ?? "").trim().slice(0, 2_000) || (lead ? "Organiza el trabajo" : "Puntúa las variantes y recomienda una");
      const role: AgentRole = "critic";

      const sameKind = (t: ChatThread) => t.judge?.groupId === checked.groupId && (t.judge.lead === true) === lead;
      const existing = [...threads.values()].find(sameKind);
      if (existing?.status === "running") throw new Error(busyText);
      const running = runningGrouped(threads.values());
      if (running >= MAX_RUNNING_GROUP_AGENTS) throw new Error(groupCapMessage(running));

      if (existing) {
        if (typeof name === "string" && name && name !== existing.agentName) names.release([name]);
        assertInstalled(host.bins, existing.provider);
        const ctx = await host.context(input.withSelection);
        const msg = turnMessage(ctx, [], text);
        // Mientras se leía el contexto pudo arrancar otro turno o borrarse la conversación.
        const current = threads.get(existing.id);
        if (current !== existing) throw new Error("la conversación ya no existe");
        if (current.status === "running") throw new Error(busyText);
        // Plazo y firma de un turno MCP nuevo: los del enlace de este turno.
        existing.judge = checked;
        delete existing.pendingPlan;
        host.setPlan(existing.id, undefined);
        existing.reviewLeft = undefined;
        const before = existing.items.length;
        push(existing, { kind: "user", text: visible, role });
        try {
          await host.turn(existing, role, msg);
        } catch (err) {
          if (!host.hasProcess(existing.id)) existing.items.splice(before);
          throw err;
        }
        return existing;
      }

      const provider = installedProvider(host.bins, input.provider);
      const parsed = judgeSettings(parseSettings(provider.id, input.settings, input.model));
      const settings = checked.lead ? leadSettings(parsed) : parsed;
      const agentName = checkedName(name);
      const thread = newThread(provider.id, visible, agentName, { settings, judge: checked });
      push(thread, { kind: "user", text: visible, role });
      const msg = await message(agentName, input.withSelection, [], text);
      // Mientras se leía el contexto pudo arrancar otro juez del mismo grupo o coger alguien el nombre.
      if ([...threads.values()].some(sameKind)) {
        names.release([agentName]);
        throw new Error(busyText);
      }
      if (nameTaken(agentName)) {
        names.release([agentName]);
        assertFreeName(agentName);
      }
      await host.startNewThread(thread, agentName, role, msg, []);
      return thread;
    },
  };
}
