import type { ProposalIdentity } from "../api/proposalPreview.ts";
import { randomUUID } from "node:crypto";
import {
  TeamLaunchSchema,
  TeamMessageSchema,
  assertTeamTarget,
  type TeamState,
  type TeamParticipant,
  type TeamPresence,
} from "../../core/agents/team.ts";
import { changedUnits, planRevert } from "../../core/operations/revert.ts";
import { MAX_TEAM_DECISIONS, MAX_TEAM_MESSAGES } from "../../core/agents/teamState.ts";
import { nameOf } from "./groupThreads.ts";
import { parseSettings } from "../../core/agents/settings.ts";
import type { AgentRunner } from "./runner.ts";
import type { DocStore } from "../storage/documents.ts";
import type { Exclusive } from "../api/docLocks.ts";
import type { Rpc } from "../api/rpc.ts";
import { assertWebFrameOrigin } from "../api/editorOrigin.ts";
import {
  TeamStorage,
  MAX_STORED_TEAMS,
  emptyTeamCheckpoint,
  teamHash,
  type TeamRecord,
} from "./teamStorage.ts";
import { TeamExecution } from "./teamExecution.ts";
import { TeamActivity, participantPresence } from "./teamActivity.ts";
const active = (s: TeamState) =>
  ["planning", "working", "reviewing"].includes(s.phase);
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Runner = Pick<
  AgentRunner,
  | "sendTeam"
  | "stop"
  | "isBusy"
  | "list"
  | "providers"
  | "reserveNames"
  | "releaseNames"
  | "holdTeamNames"
> &
  Pick<import("node:events").EventEmitter, "on" | "off">;
export interface TeamRuntimeDeps {
  runner: Runner;
  store: DocStore;
  exclusive: Exclusive;
  batch: Rpc[string];
  storage: TeamStorage;
  onState?: (state: TeamState, presence: TeamPresence[]) => void;
  onArchived?: (id: string) => void;
}
interface Running {
  controller: AbortController;
  done: Promise<void>;
}
export class TeamRuntime {
  private records = new Map<string, TeamRecord>();
  private running = new Map<string, Running>();
  private launches = Promise.resolve();
  private execution: TeamExecution;
  private activity = new Map<string, TeamActivity>();
  constructor(private deps: TeamRuntimeDeps) {
    this.execution = new TeamExecution({
      ...deps,
      activity: this.activity,
      save: (r) => this.save(r),
      emit: (r) => this.emit(r),
      check: (r, signal) => this.check(r, signal),
      ensureWorkers: (r, count) => this.ensureWorkers(r, count),
    });
  }
  async init() {
    await this.deps.storage.init();
    for (const r of await this.deps.storage.load()) {
      if (r.intent) {
        const hash = await this.deps.store.get(r.state.target.docId).then(teamHash).catch(() => undefined);
        if (hash === r.intent.after) {
          r.checkpoint = r.intent.checkpoint;
          if (r.intent.revert) r.state.checkpoint.reverted = true;
        } else if (hash !== r.intent.before)
          r.state.error =
            "Resultado de escritura desconocido tras interrupción. Revisa el documento; no se repetirá el lote.";
        // Una intención nunca se reproduce: se conserva para impedir reanudar si no pudo reconciliarse.
        if (hash === r.intent.after || hash === r.intent.before)
          delete r.intent;
      }
      if (r.startedAt) {
        r.elapsedMs += Math.max(0, Date.now() - r.startedAt);
        delete r.startedAt;
      }
      if (active(r.state)) r.state.phase = "interrupted";
      for (const p of r.state.participants) p.activity = "idle";
      for (const t of r.state.tasks)
        if (t.state === "running") t.state = "blocked";
      const recovered = await this.deps.storage.recover(r, () => {
        this.execution.updateUsage(r);
        this.prepareState(r);
      });
      if (!recovered) continue;
      this.deps.runner.holdTeamNames(
        r.state.id,
        r.state.participants.map((p) => p.name),
      );
      this.records.set(r.state.id, r);
      this.deps.onState?.(structuredClone(r.state), this.presence(r.state));
    }
  }
  list(): TeamState[] {
    return [...this.records.values()].map((r) => structuredClone(r.state));
  }
  status(id: string): TeamState {
    return structuredClone(this.get(id).state);
  }
  private get(id: string): TeamRecord {
    if (this.deps.storage.isIsolated(id)) throw new Error("El estado aislado requiere recuperación manual.");
    const r = this.records.get(id);
    if (!r) throw new Error("Ese equipo no existe.");
    return r;
  }
  presence(state: TeamState): TeamPresence[] {
    return state.participants
      .filter((p) => p.activity !== "idle" && active(state))
      .map(p => participantPresence(state, p, this.activity.get(p.id)));
  }

  /** El llamante filtra firmas internas del chat. No deriva actividad del texto del modelo. */
  beginRead(agent: string, method: string, docId: string, nodeIds: readonly string[] = []) {
    if (method !== "getNodes" && method !== "searchNodes" && method !== "screenshot") return;
    const id = nameOf(agent);
    const turn = this.activity.get(id);
    if (!turn) return;
    const r = [...this.records.values()].find(r => r.state.participants.some(p => p.id === id));
    const p = r?.state.participants.find(p => p.id === id);
    if (!r || !p?.threadId || r.state.target.docId !== docId || !active(r.state) ||
        !this.deps.runner.isBusy(p.threadId) || this.running.get(r.state.id)?.controller.signal.aborted !== false) return;
    const threadId = p.threadId;
    return turn.beginRead(method, nodeIds, () => {
      if (this.activity.get(id) === turn && p.threadId === threadId && active(r.state)) this.emit(r);
    });
  }
  private prepareState(r: TeamRecord) {
    r.state.updatedAt = new Date().toISOString();
    r.state.checkpoint.changed = changedUnits(r.checkpoint);
  }
  private emit(r: TeamRecord) {
    this.prepareState(r);
    this.deps.onState?.(structuredClone(r.state), this.presence(r.state));
  }
  private async save(r: TeamRecord) {
    this.emit(r);
    await this.deps.storage.save(r);
  }
  private async control<T>(fn: () => Promise<T>): Promise<T> {
    const prior = this.launches;
    let release!: () => void;
    this.launches = new Promise((resolve) => {
      release = resolve;
    });
    await prior;
    try {
      return await fn();
    } finally {
      release();
    }
  }
  launch(raw: unknown) {
    return this.control(() => this.launchNow(raw));
  }
  private async launchNow(raw: unknown): Promise<TeamState> {
    const spec = TeamLaunchSchema.parse(raw);
    if (this.running.size)
      throw new Error(
        "Ya hay un equipo activo; detenlo antes de iniciar otro.",
      );
    if (this.records.size + this.deps.storage.isolatedCount >= MAX_STORED_TEAMS)
      throw new Error("Se alcanzó el límite de 20 encargos guardados. Archiva uno terminado para iniciar otro.");
    const doc = await this.deps.store.get(spec.target.docId);
    assertTeamTarget(doc, spec.target);
    const available = this.deps.runner.providers().filter((p) => p.available);
    const provider = spec.options.providers.find((p) =>
      available.some(
        (a) =>
          a.id === p &&
          (!spec.options.model ||
            a.models.some((m) => m.id === spec.options.model)),
      ),
    );
    if (!provider) throw new Error("No hay proveedor permitido disponible.");
    parseSettings(provider, { model: spec.options.model, effort: spec.options.effort });
    if (spec.options.budgetUsd !== undefined && provider !== "claude")
      throw new Error(
        "Este proveedor no admite un tope monetario verificable: usa el límite de tokens y tiempo, o un proveedor permitido con coste verificable.",
      );
    const names = this.deps.runner.reserveNames(
      1,
      undefined,
    );
    const id = "team-" + randomUUID(),
      now = new Date().toISOString();
    const participants: TeamParticipant[] = names.map((name, i) => ({
      id: "member-" + randomUUID(),
      name,
      color: i,
      role: i === 0 ? "coordinator" : "worker",
      provider,
      activity: "idle",
    }));
    const state: TeamState = {
      id,
      ...spec,
      phase: "planning",
      generation: 0,
      round: 0,
      tasks: [],
      participants,
      decisions: [],
      messages: [],
      createdAt: now,
      updatedAt: now,
      usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, costKnown: false },
      checkpoint: { changed: 0, reverted: false },
    };
    this.deps.runner.holdTeamNames(id, names);
    const r: TeamRecord = {
      state,
      checkpoint: emptyTeamCheckpoint(),
      threadIds: [],
      elapsedMs: 0,
    };
    this.records.set(id, r);
    try {
      await this.save(r);
      this.start(r);
    } catch (e) {
      this.records.delete(id);
      this.deps.runner.holdTeamNames(id, []);
      this.deps.runner.releaseNames(names);
      throw e;
    }
    return this.status(id);
  }
  private async ensureWorkers(r: TeamRecord, count: number) {
    const missing = Math.min(count, r.state.options.maxWorkers) - (r.state.participants.length - 1);
    if (missing <= 0) return;
    const names = this.deps.runner.reserveNames(missing, undefined);
    for (const name of names) r.state.participants.push({
      id: "member-" + randomUUID(), name, color: r.state.participants.length,
      role: "worker", provider: r.state.participants[0].provider, activity: "idle",
    });
    this.deps.runner.holdTeamNames(r.state.id, r.state.participants.map(p => p.name));
    await this.save(r);
  }
  private check(r: TeamRecord, signal: AbortSignal) {
    signal.throwIfAborted();
    const u = r.state.usage;
    if (u.inputTokens + u.outputTokens >= r.state.options.maxTokens)
      throw new Error("Se alcanzó el límite global de tokens del equipo.");
    if (
      r.state.options.budgetUsd !== undefined &&
      u.costUsd >= r.state.options.budgetUsd
    )
      throw new Error("Se alcanzó el presupuesto global del equipo.");
  }
  private start(r: TeamRecord) {
    const controller = new AbortController();
    const started = Date.now();
    r.startedAt = started;
    const timer = setTimeout(
      () =>
        controller.abort(new Error("Se agotó el tiempo global del equipo.")),
      Math.max(1, r.state.options.timeoutMs - r.elapsedMs),
    );
    timer.unref();
    const running: Running = {
      controller,
      done: Promise.resolve(),
    };
    this.running.set(r.state.id, running);
    running.done = this.execution
      .execute(r, controller.signal)
      .catch((e) => {
        if (active(r.state)) {
          r.state.phase = controller.signal.aborted ? "stopped" : "blocked";
          r.state.error = errorText(e);
        }
      })
      .finally(async () => {
        clearTimeout(timer);
        r.elapsedMs += Date.now() - started;
        delete r.startedAt;
        for (const p of r.state.participants) {
          this.activity.delete(p.id);
          p.activity = "idle";
        }
        if (this.running.get(r.state.id) === running)
          this.running.delete(r.state.id);
        try {
          await this.save(r);
        } catch (e) {
          r.state.phase = "failed";
          r.state.error = "No se pudo persistir el equipo: " + errorText(e);
          this.emit(r);
        }
      });
  }
  async settled(id: string) {
    await this.running.get(id)?.done;
    return this.status(id);
  }
  stop(id: string) {
    return this.control(() => this.stopNow(id));
  }
  private async stopNow(id: string) {
    const r = this.get(id),
      run = this.running.get(id);
    if (r.intent && !run) throw new Error("Hay una escritura de resultado desconocido; requiere reconciliación manual.");
    r.state.phase = "stopped";
    run?.controller.abort(new Error("Equipo detenido."));
    for (const p of r.state.participants) {
      this.activity.delete(p.id);
      if (p.threadId) this.deps.runner.stop(p.threadId);
      p.activity = "idle";
    }
    this.emit(r);
    await run?.done;
    await this.save(r);
    return this.status(id);
  }
  correct(id: string, objective: unknown, generation: unknown) {
    return this.control(() => this.correctNow(id, objective, generation));
  }
  private async correctNow(
    id: string,
    objective: unknown,
    generation: unknown,
  ) {
    const r = this.get(id);
    this.expected(r, generation);
    const parsed = TeamLaunchSchema.parse({
      objective,
      target: r.state.target,
      options: r.state.options,
    });
    this.assertResumeLimits(r);
    assertTeamTarget(await this.deps.store.get(r.state.target.docId), r.state.target);
    await this.stopNow(id);
    if (r.elapsedMs >= r.state.options.timeoutMs) {
      r.state.objective = parsed.objective;
      r.state.generation++;
      delete r.state.summary;
      r.state.error = "Corrección guardada. Se agotó el tiempo mientras se detenían los procesos; inicia otro encargo para continuar.";
      await this.save(r);
      return this.status(id);
    }
    return this.resumeNow(id, r.state.generation, parsed.objective);
  }
  private expected(r: TeamRecord, generation: unknown) {
    if (generation !== r.state.generation)
      throw new Error("El equipo cambió; vuelve a consultar su estado.");
  }
  resume(id: string, generation: unknown) {
    return this.control(() => this.resumeNow(id, generation));
  }
  private assertResumeLimits(r: TeamRecord) {
    if (r.intent) throw new Error("Hay una escritura de resultado desconocido; requiere reconciliación manual.");
    if (r.state.checkpoint.reverted) throw new Error("El equipo ya fue revertido; inicia otro encargo.");
    const running = this.running.get(r.state.id);
    const elapsed = r.elapsedMs + (running && r.startedAt ? Date.now() - r.startedAt : 0);
    if (r.state.round >= r.state.options.maxRounds || elapsed >= r.state.options.timeoutMs)
      throw new Error("El equipo agotó sus rondas o tiempo; inicia otro encargo.");
  }
  private async resumeNow(id: string, generation: unknown, objective?: string) {
    const r = this.get(id);
    this.expected(r, generation);
    if (this.running.size)
      throw new Error(
        "Espera a que se detengan todos los procesos del equipo.",
      );
    if (r.state.phase === "completed" && objective === undefined)
      throw new Error(
        "El equipo ya terminó; envía una corrección o inicia otro encargo.",
      );
    this.assertResumeLimits(r);
    if (r.threadIds.some((id) => this.deps.runner.isBusy(id)))
      throw new Error("Todavía hay procesos del equipo cerrándose.");
    assertTeamTarget(
      await this.deps.store.get(r.state.target.docId),
      r.state.target,
    );
    if (objective !== undefined) {
      r.state.objective = objective;
      delete r.state.summary;
    }
    r.state.generation++;
    r.state.phase = "planning";
    delete r.state.error;
    await this.save(r);
    this.start(r);
    return this.status(id);
  }
  /** La identidad procede del participante vigente, nunca del ámbito enviado por el cliente. */
  previewIdentity(agent: string): ProposalIdentity {
    const who = nameOf(agent);
    const r = [...this.records.values()].find(r => r.state.participants.some(p => p.id === who));
    const p = r?.state.participants.find(p => p.id === who);
    const task = r?.state.tasks.find(t => t.id === p?.taskId && t.participantId === p?.id);
    const run = r && this.running.get(r.state.id);
    if (!r || r.state.phase !== "working" || !p || p.role !== "worker" || !task || task.state !== "running" ||
        !p.threadId || !this.deps.runner.isBusy(p.threadId) || !run)
      throw new Error("Solo un trabajador con tarea vigente puede previsualizar una propuesta.");
    this.check(r, run.controller.signal);
    return { target: structuredClone(r.state.target), scope: structuredClone(task.scope),
      key: `${r.state.id}/${r.state.generation}/${task.id}/${p.threadId}`, signal: run.controller.signal };
  }
  async message(agent: string, raw: unknown) {
    const who = nameOf(agent);
    const r = [...this.records.values()].find((r) =>
      r.state.participants.some((p) => p.id === who),
    );
    if (!r || !active(r.state))
      throw new Error(
        "No hay una tarea de equipo vigente para esta identidad.",
      );
    const p = r.state.participants.find((p) => p.id === who)!;
    if (!p.threadId || !this.deps.runner.isBusy(p.threadId))
      throw new Error("El participante no está ejecutando una tarea.");
    const input = TeamMessageSchema.parse(raw);
    if (
      input.taskId &&
      (p.role === "worker"
        ? input.taskId !== p.taskId
        : !r.state.tasks.some((t) => t.id === input.taskId))
    )
      throw new Error("El mensaje no corresponde a tu tarea.");
    if (input.to && !r.state.participants.some((p) => p.id === input.to))
      throw new Error("El destinatario no pertenece a este equipo.");
    if (input.kind === "decision" && p.role === "worker")
      throw new Error("Solicita la decisión al coordinador.");
    if (r.state.messages.length >= MAX_TEAM_MESSAGES)
      throw new Error("Se alcanzó el límite de mensajes del equipo.");
    if (input.kind === "decision" && r.state.decisions.length >= MAX_TEAM_DECISIONS)
      throw new Error("Se alcanzó el límite de decisiones del equipo.");
    const message = {
      ...input,
      id: r.state.messages.length + 1,
      from: p.id,
      at: new Date().toISOString(),
    };
    r.state.messages.push(message);
    if (input.kind === "decision") r.state.decisions.push(input.text);
    if (p.role === "worker" && (input.kind === "request" || input.kind === "blocker")) {
      const run = this.running.get(r.state.id), turn = this.activity.get(p.id);
      if (!run || !turn) throw new Error("El equipo ya no está ejecutándose.");
      const endWait = turn.beginWait();
      p.activity = "waiting";
      try {
        await this.save(r);
        await this.execution.answer(r, message, run.controller.signal);
      } finally {
        if (!endWait() && this.activity.get(p.id) === turn && !run.controller.signal.aborted) {
          p.activity = "working";
          this.emit(r);
        }
      }
    } else await this.save(r);
    return {
      decisions: r.state.decisions,
      messages: r.state.messages.slice(-40),
      tasks: r.state.tasks.map((t) => ({
        id: t.id,
        state: t.state,
        result: t.result,
        error: t.error,
      })),
      generation: r.state.generation,
    };
  }
  /** `origin` lleva la marca del editor (`editorOriginOf`): sin ella, revertir no repone direcciones de frame web. */
  revert(id: string, generation: unknown, origin: object = {}) {
    return this.control(() => this.revertNow(id, generation, origin));
  }
  archive(id: string, generation: unknown) {
    return this.control(async () => {
      const record = this.get(id);
      this.expected(record, generation);
      if (this.running.has(id) || record.threadIds.some(thread => this.deps.runner.isBusy(thread))) throw new Error("Detén el equipo antes de archivarlo.");
      if (record.intent) throw new Error("Resuelve la escritura pendiente antes de archivar.");
      await this.deps.storage.archive(record);
      this.records.delete(id);
      this.deps.runner.holdTeamNames(id, []);
      this.deps.runner.releaseNames(record.state.participants.map(p => p.name));
      this.deps.onArchived?.(id);
      return { archived: id };
    });
  }
  private async revertNow(id: string, generation: unknown, origin: object) {
    const r = this.get(id);
    this.expected(r, generation);
    if (
      this.running.has(id) ||
      r.threadIds.some((id) => this.deps.runner.isBusy(id))
    )
      throw new Error("Detén el equipo antes de revertir.");
    if (r.intent || r.state.checkpoint.reverted)
      throw new Error("El checkpoint no está disponible para revertir.");
    return this.deps.exclusive(r.state.target.docId, async () => {
      const current = await this.deps.store.get(r.state.target.docId),
        plan = planRevert(r.checkpoint, current);
      if (plan.reverted.length) {
        // Antes de persistir la intención: un rechazo no puede dejar el checkpoint a medias.
        assertWebFrameOrigin(origin, current, plan.doc);
        r.intent = {
          before: teamHash(current),
          after: teamHash(plan.doc),
          checkpoint: r.checkpoint,
          revert: true,
        };
        await this.deps.storage.save(r);
        if (
          !(await this.deps.store.commitIf(
            r.state.target.docId,
            current,
            plan.doc,
            { agent: "Tú", summary: "Deshacer equipo", nodeIds: [] },
          ))
        )
          throw new Error("Conflicto al revertir el equipo.");
        await this.deps.store.flush();
        r.state.checkpoint.reverted = true;
        delete r.intent;
        r.state.generation++;
        await this.save(r);
      }
      return {
        state: this.status(id),
        reverted: plan.reverted,
        conflicts: plan.conflicts,
      };
    });
  }
  async dispose() {
    await Promise.all([...this.running.keys()].map((id) => this.stop(id)));
  }
}
