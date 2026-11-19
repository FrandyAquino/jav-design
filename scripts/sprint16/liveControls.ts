import assert from "node:assert/strict";
import type { TeamState } from "../../src/core/agents/team.ts";
import type { ChatThread } from "../../src/core/agents/chat.ts";
import { until } from "./liveBrowser.ts";

interface ControlContext {
  initial: TeamState;
  objective: string;
  json: <T>(name: string, args?: Record<string, unknown>) => Promise<T>;
  threads: () => ChatThread[];
  snapshot: () => Promise<unknown>;
  observeOverlay: (state: TeamState) => Promise<boolean>;
  restartStopped: (state: TeamState) => Promise<TeamState>;
  save: (name: string, data: unknown) => void;
}
/** Real controls on running provider turns; no replay or reset of the product budgets. */
export async function exerciseLiveControls(
  ctx: ControlContext,
): Promise<TeamState> {
  const { id: teamId, target } = ctx.initial;
  const receipts: unknown[] = [];
  const record = (action: string, state: TeamState) => {
    receipts.push({
      at: Date.now(),
      action,
      phase: state.phase,
      generation: state.generation,
      round: state.round,
      target: state.target,
      threads: ctx
        .threads()
        .filter((t) => t.team?.id === teamId)
        .map((t) => ({
          id: t.id,
          participantId: t.team!.participantId,
          status: t.status,
        })),
    });
    ctx.save("controls.json", receipts);
  };
  const status = () => ctx.json<TeamState>("jav_team_status", { teamId });
  const runningWorkers = (state: TeamState) =>
    state.participants.filter(
      (p) =>
        p.role === "worker" &&
        p.taskId &&
        state.tasks.some((t) => t.id === p.taskId && t.state === "running") &&
        ctx
          .threads()
          .some((t) => t.id === p.threadId && t.status === "running"),
    );
  let current = ctx.initial;
  record("controls-start", current);
  await until(
    async () => {
      current = await status();
      if (!["planning", "working", "reviewing"].includes(current.phase))
        throw Error(
          `Equipo terminó antes de stop activo: ${current.phase}: ${current.error ?? current.summary}`,
        );
      return (
        current.phase === "working" &&
        runningWorkers(current).length >= 2 &&
        (await ctx.observeOverlay(current))
      );
    },
    300000,
    "dos trabajadores reales y presencia antes de stop",
  );
  record("before-active-stop", current);
  ctx.save("controls-before-stop-document.json", await ctx.snapshot());
  const stopped = await ctx.json<TeamState>("jav_team_stop", { teamId });
  assert.equal(stopped.phase, "stopped");
  assert.equal(stopped.generation, current.generation);
  assert.deepEqual(stopped.target, target);
  await until(
    async () =>
      ctx
        .threads()
        .filter((t) => t.team?.id === teamId)
        .every((t) => t.status !== "running"),
    10000,
    "todos los turnos confirmaron stop",
  );
  record("active-stop-confirmed", stopped);
  const stopDocument = await ctx.snapshot();
  ctx.save("controls-stop-confirmed-document.json", stopDocument);
  // Observe a bounded quiet window, checking both document and real thread state repeatedly.
  const quietUntil = Date.now() + 1800;
  await until(
    async () => {
      assert.deepEqual(
        await ctx.snapshot(),
        stopDocument,
        "No mutaciones después de stop confirmado",
      );
      assert.ok(
        ctx
          .threads()
          .filter((t) => t.team?.id === teamId)
          .every((t) => t.status !== "running"),
        "Un hilo volvió a running después de stop",
      );
      return Date.now() >= quietUntil;
    },
    5000,
    "ventana estable tras stop",
  );
  ctx.save("controls-after-stop-document.json", await ctx.snapshot());
  const recovered = await ctx.restartStopped(stopped);
  record("clean-restart-confirmed", recovered);
  const resumed = await ctx.json<TeamState>("jav_team_resume", {
    teamId,
    expectedGeneration: recovered.generation,
  });
  assert.equal(resumed.generation, stopped.generation + 1);
  assert.deepEqual(resumed.target, target);
  record("resume-confirmed", resumed);
  ctx.save("controls-resume-document.json", await ctx.snapshot());
  await until(
    async () => {
      current = await status();
      if (!["planning", "working", "reviewing"].includes(current.phase))
        throw Error(
          `Equipo terminó antes de correct activo: ${current.phase}: ${current.error ?? current.summary}`,
        );
      return (
        current.generation === resumed.generation &&
        current.phase === "working" &&
        runningWorkers(current).length >= 1
      );
    },
    300000,
    "trabajador real tras resume antes de corrección",
  );
  record("before-active-correct", current);
  const correctedObjective =
    ctx.objective + " Conserva todo resultado ya válido; no dupliques trabajo.";
  const corrected = await ctx.json<TeamState>("jav_team_correct", {
    teamId,
    expectedGeneration: current.generation,
    objective: correctedObjective,
  });
  assert.equal(corrected.generation, current.generation + 1);
  assert.equal(corrected.objective, correctedObjective);
  assert.deepEqual(corrected.target, target);
  record("correct-confirmed", corrected);
  ctx.save("controls-correct-document.json", await ctx.snapshot());
  return corrected;
}
