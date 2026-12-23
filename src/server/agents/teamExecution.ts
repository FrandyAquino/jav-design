import { createTeamThreadObserver } from "./teamThreadUpdates.ts";
import { z } from "zod";
import {
  assertTeamTarget,
  assertTeamFresh,
  validateTeamPlan,
  teamTasksCompatible,
  TeamMessageSchema,
  type TeamState,
  type TeamParticipant,
  type TeamMessage,
} from "../../core/agents/team.ts";
import type { ChatThread } from "../../core/agents/chat.ts";
import { threadCost } from "../../core/agents/usage.ts";
import type { TeamRecord } from "./teamStorage.ts";
import { planPrompt, reviewPrompt, teamContext } from "./teamPrompts.ts";
import type { TeamExecutionDeps } from "./teamExecutionTypes.ts";
import { TeamWorker } from "./teamWorker.ts";
import { TeamActivity } from "./teamActivity.ts";
import { extractTeamJson } from "../../core/agents/teamJson.ts";
import { MAX_TEAM_DECISIONS, MAX_TEAM_MESSAGES } from "../../core/agents/teamState.ts";
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const answerSchema = z.object({
  reply: TeamMessageSchema.shape.text,
  decisions: z.array(TeamMessageSchema.shape.text).max(12),
}).strict();
const ReviewResult = z
  .object({
    approved: z.boolean(),
    summary: z.string().min(1).max(4000),
    checks: z
      .array(
        z
          .object({
            taskId: z.string(),
            criterion: z.string(),
            passed: z.boolean(),
            evidence: z.string().trim().min(1).max(2000),
          })
          .strict(),
      )
      .max(288),
    corrections: z.array(TeamMessageSchema.shape.text).max(40),
  })
  .strict();
export class TeamExecution {
  private reservedBudget = new Map<string, number>();
  private answers = new Map<string, Promise<void>>();
  private worker: TeamWorker;
  constructor(private deps: TeamExecutionDeps) {
    this.worker = new TeamWorker({
      ...deps,
      turn: (...args) => this.turn(...args),
    });
  }
  async answer(r: TeamRecord, message: TeamMessage, signal: AbortSignal): Promise<void> {
    const previous = this.answers.get(r.state.id) ?? Promise.resolve();
    const work = previous.catch(() => {}).then(async () => {
      this.deps.check(r, signal);
      if (r.state.phase !== "working") throw new Error("La solicitud ya no pertenece a una ejecución activa.");
      if ((r.coordinationTurns ?? 0) >= 20) throw new Error("Se agotaron las 20 consultas al coordinador del encargo.");
      r.coordinationTurns = (r.coordinationTurns ?? 0) + 1;
      await this.deps.save(r);
      const parsed = answerSchema.safeParse(await this.turn(r, r.state.participants[0],
        "Atiende la solicitud de un trabajador de este equipo. Relee el contexto real y los mensajes; conserva el objetivo y la propiedad asignada. No escribas, no lances tareas ni solicites ayuda recursiva. Responde SOLO JSON: {\"reply\":\"respuesta concreta o bloqueo explicado\",\"decisions\":[\"decisiones compartidas necesarias\"]}. No inventes datos ausentes.\nSOLICITUD:\n" + JSON.stringify(message) + "\nDATOS:\n" + teamContext(r.state, await this.deps.store.get(r.state.target.docId)), signal));
      this.deps.check(r, signal);
      if (!parsed.success) throw new Error("Respuesta de coordinación inválida.");
      const response = parsed.data;
      if (r.state.messages.length + response.decisions.length + 1 > MAX_TEAM_MESSAGES) throw new Error("Se alcanzó el límite de mensajes del equipo.");
      if (r.state.decisions.length + response.decisions.length > MAX_TEAM_DECISIONS) throw new Error("Se alcanzó el límite de decisiones del equipo.");
      for (const text of response.decisions) {
        r.state.decisions.push(text);
        r.state.messages.push({ id: r.state.messages.length + 1, from: r.state.participants[0].id, kind: "decision", text, at: new Date().toISOString() });
      }
      r.state.messages.push({ id: r.state.messages.length + 1, from: r.state.participants[0].id, to: message.from, kind: "result", text: response.reply, at: new Date().toISOString() });
      await this.deps.save(r);
    });
    this.answers.set(r.state.id, work);
    try { await work; }
    finally { if (this.answers.get(r.state.id) === work) this.answers.delete(r.state.id); }
  }
  updateUsage(r: TeamRecord) {
    const previous = r.state.usage;
    const ts = this.deps.runner
      .list()
      .filter((t) => r.threadIds.includes(t.id));
    r.state.usage = {
      inputTokens: Math.max(
        r.state.usage.inputTokens,
        ts.reduce((n, t) => n + (t.usage?.inputTokens ?? 0), 0),
      ),
      outputTokens: Math.max(
        r.state.usage.outputTokens,
        ts.reduce((n, t) => n + (t.usage?.outputTokens ?? 0), 0),
      ),
      costUsd: Math.max(
        r.state.usage.costUsd,
        ts.reduce((n, t) => n + (threadCost(t.usage) ?? 0), 0),
      ),
      costKnown: ts.length > 0 && ts.every((t) => threadCost(t.usage) !== null),
    };
    const next = r.state.usage;
    return previous.inputTokens !== next.inputTokens || previous.outputTokens !== next.outputTokens || previous.costUsd !== next.costUsd || previous.costKnown !== next.costKnown;
  }
  private async turn(
    r: TeamRecord,
    p: TeamParticipant,
    prompt: string,
    signal: AbortSignal,
  ): Promise<unknown> {
    this.deps.check(r, signal);
    p.activity = "working";
    this.deps.activity.set(p.id, new TeamActivity());
    delete p.threadId;
    let thread: ChatThread | undefined;
    const observe = createTeamThreadObserver(r.state.id, p, r.threadIds, {
      updateUsage: () => this.updateUsage(r),
      emit: () => this.deps.emit(r),
      check: () => this.deps.check(r, signal),
      stop: id => this.deps.runner.stop(id),
    });
    const changed = (event: ChatThread) => {
      // Un evento demorado de un intento previo no puede recuperar la identidad del turno.
      if (event.id !== p.threadId && r.threadIds.includes(event.id)) return;
      observe(event);
    };
    try {
      await this.deps.save(r);
      this.deps.check(r, signal);
      this.deps.runner.on("thread", changed);
      this.deps.runner.on("heartbeat", changed);
      let budgetUsd: number | undefined;
      if (r.state.options.budgetUsd !== undefined) {
        const available =
          r.state.options.budgetUsd -
          r.state.usage.costUsd -
          [...this.reservedBudget.values()].reduce((a, b) => a + b, 0);
        budgetUsd =
          available / (p.role === "worker" ? r.state.options.maxWorkers : 1);
        if (budgetUsd < 0.05)
          throw new Error("Presupuesto global insuficiente para otro turno.");
        this.reservedBudget.set(p.id, budgetUsd);
      }
      thread = await this.deps.runner.sendTeam({
        teamId: r.state.id,
        participantId: p.id,
        name: p.name,
        target: r.state.target,
        provider: p.provider,
        model: r.state.options.model,
        effort: r.state.options.effort,
        prompt,
        budgetUsd,
      });
      p.threadId = thread.id;
      if (!r.threadIds.includes(thread.id)) r.threadIds.push(thread.id);
      await this.deps.save(r);
      await new Promise<void>((resolve, reject) => {
        let timeout: ReturnType<typeof setTimeout> | undefined;
        const cleanup = () => {
          clearTimeout(timeout);
          this.deps.runner.off("settled", done);
          signal.removeEventListener("abort", abort);
        };
        const done = (id: string) => {
          if (id !== thread!.id) return;
          cleanup();
          resolve();
        };
        const abort = () => {
          timeout = setTimeout(() => {
            cleanup();
            reject(new Error("El proceso no confirmó su parada."));
          }, 5000);
          this.deps.runner.stop(thread!.id);
        };
        this.deps.runner.on("settled", done);
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
        if (!this.deps.runner.isBusy(thread!.id)) {
          cleanup();
          resolve();
        }
      });
      this.updateUsage(r);
      this.deps.check(r, signal);
      if (
        r.state.options.budgetUsd !== undefined &&
        threadCost(thread.usage) === null
      )
        throw new Error(
          "El proveedor no informó coste verificable; no se iniciarán más turnos con presupuesto monetario.",
        );
      if (thread.status === "error")
        throw new Error(
          thread.items.findLast((i) => i.kind === "error")?.text ??
            "Falló el proveedor.",
        );
      if (
        p.role === "reviewer" &&
        !["jav_get_nodes", "jav_screenshot"].every((tool) =>
          thread!.items.some(
            (i) => i.kind === "tool" && i.tool === tool && i.status === "done",
          ),
        )
      )
        throw new Error("La revisión no leyó y capturó el documento real.");
      // Un turno de Codex puede incluir mensajes de progreso antes de la respuesta
      // estructurada final. No forman parte del JSON ni se concatenan con él.
      const raw = thread.items.findLast(
        item => item.kind === "assistant" && item.role === "designer",
      )?.text ?? "";
      if (raw.length > 200000)
        throw new Error("Respuesta estructurada demasiado grande.");
      return extractTeamJson(raw);
    } finally {
      this.reservedBudget.delete(p.id);
      this.deps.runner.off("thread", changed);
      this.deps.runner.off("heartbeat", changed);
      this.deps.activity.delete(p.id);
      p.activity = p.role === "worker" && !signal.aborted ? "working" : "idle";
      this.deps.emit(r);
    }
  }
  async execute(r: TeamRecord, signal: AbortSignal) {
    const s = r.state,
      coordinator = s.participants[0];
    while (s.round < s.options.maxRounds) {
      this.deps.check(r, signal);
      if (r.intent) throw new Error("Escritura pendiente de reconciliar.");
      s.round++;
      s.phase = "planning";
      coordinator.role = "coordinator";
      const base = await this.deps.store.get(s.target.docId);
      assertTeamTarget(base, s.target);
      let plan;
      try {
        const raw = await this.turn(
          r,
          coordinator,
          planPrompt(s, base),
          signal,
        );
        const current = await this.deps.store.get(s.target.docId);
        assertTeamFresh(base, current, s.target, {
          roots: [s.target.frameId],
          variables: [],
          components: [],
          themes: false,
        });
        plan = validateTeamPlan(raw, current, s.target);
      } catch (e) {
        this.deps.check(r, signal);
        s.error = errorText(e);
        continue;
      }
      const done = new Set<string>();
      let width = 1;
      while (done.size < plan.tasks.length) {
        const ready = plan.tasks.filter(task => !done.has(task.id) && task.dependencies.every(id => done.has(id)));
        width = Math.max(width, ready.length);
        for (const task of ready) done.add(task.id);
      }
      await this.deps.ensureWorkers(r, width);
      this.deps.check(r, signal);
      s.planRound = s.round;
      s.decisions = plan.decisions;
      s.tasks = plan.tasks.map((t, index) => ({
        ...t,
        state: t.dependencies.length ? "waiting" : "pending",
        attempts: 0,
        participantId:
          s.participants[1 + (index % (s.participants.length - 1))].id,
      }));
      s.phase = "working";
      await this.deps.save(r);
      const workers = s.participants.slice(1);
      const pending = new Map<string, Promise<void>>();
      try {
        while (
          s.tasks.some((t) =>
            ["pending", "waiting", "running"].includes(t.state),
          )
        ) {
          this.deps.check(r, signal);
          const doc = await this.deps.store.get(s.target.docId);
          assertTeamTarget(doc, s.target);
          for (const task of s.tasks) {
            if (!["pending", "waiting"].includes(task.state)) continue;
            if (
              task.dependencies.some((id) =>
                ["failed", "blocked"].includes(
                  s.tasks.find((t) => t.id === id)!.state,
                ),
              )
            ) {
              task.state = "blocked";
              task.error = "Dependencia bloqueada.";
              continue;
            }
            if (
              !task.dependencies.every((id) =>
                ["reviewing", "completed"].includes(
                  s.tasks.find((t) => t.id === id)!.state,
                ),
              )
            ) {
              task.state = "waiting";
              continue;
            }
            const worker = workers.find((p) => !pending.has(p.id));
            if (!worker) break;
            if (
              s.tasks.some(
                (t) =>
                  t.state === "running" && !teamTasksCompatible(t, task, doc),
              )
            )
              continue;
            worker.taskId = task.id;
            task.participantId = worker.id;
            task.state = "running";
            const work = this.worker
              .work(r, task, worker, signal)
              .finally(() => {
                pending.delete(worker.id);
                delete worker.taskId;
              });
            pending.set(worker.id, work);
          }
          if (pending.size) await Promise.race(pending.values());
          else break;
        }
      } finally {
        if (signal.aborted)
          for (const p of workers)
            if (p.threadId) this.deps.runner.stop(p.threadId);
        await Promise.all(pending.values());
        await this.answers.get(s.id)?.catch(() => {});
      }
      this.deps.check(r, signal);
      if (s.tasks.some((t) => t.state === "blocked" || t.state === "failed")) {
        s.error = "Hay tareas bloqueadas; el coordinador revisará el reparto.";
        await this.deps.save(r);
        continue;
      }
      try {
        s.phase = "reviewing";
        coordinator.role = "reviewer";
        await this.deps.save(r);
        const snapshot = await this.deps.store.getVersioned(s.target.docId);
        const review = ReviewResult.parse(
          await this.turn(
            r,
            coordinator,
            reviewPrompt(s, snapshot.doc),
            signal,
          ),
        );
        await this.deps.exclusive(s.target.docId, async () => {
          this.deps.check(r, signal);
          const current = await this.deps.store.getVersioned(s.target.docId);
          if (snapshot.revision !== current.revision)
            throw new Error(
              "El documento cambió durante la revisión; vuelve a revisar.",
            );
          const complete = s.tasks.every((t) =>
            t.criteria.every((c) =>
              review.checks.some(
                (x) => x.taskId === t.id && x.criterion === c && x.passed,
              ),
            ),
          );
          if (review.approved && complete && !review.corrections.length) {
            s.phase = "completed";
            s.summary = review.summary;
            delete s.error;
            for (const t of s.tasks) t.state = "completed";
          } else {
            if (s.decisions.length + review.corrections.length > MAX_TEAM_DECISIONS) throw new Error("Se alcanzó el límite de decisiones del equipo.");
            s.error = review.summary;
            s.decisions.push(...review.corrections);
          }
          await this.deps.save(r);
        });
        if ((s as TeamState).phase === "completed") return;
      } catch (error) {
        this.deps.check(r, signal);
        s.error = errorText(error);
        await this.deps.save(r);
      }
    }
    s.phase = "blocked";
    s.error ??= "Se agotaron las rondas sin una revisión aprobada.";
    await this.deps.save(r);
  }
}
