import { assertNoRemoteUrls } from "../storage/exports.ts";
import { z } from "zod";
import {
  assertTeamTarget,
  assertTeamFresh,
  assertTeamChanges,
  type TeamTask,
  type TeamParticipant,
} from "../../core/agents/team.ts";
import type { TeamRecord } from "./teamStorage.ts";
import { teamHash } from "./teamStorage.ts";
import { planRevert, recordCommit } from "../../core/operations/revert.ts";
import { createDocLocks } from "../api/docLocks.ts";
import { BATCH_GUARD, BATCH_RESULT_GUARD } from "../api/batchGuard.ts";
import { workerPrompt } from "./teamPrompts.ts";
import type { TeamExecutionDeps } from "./teamExecutionTypes.ts";
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const WorkerResult = z
  .object({
    status: z.enum(["result", "blocked"]),
    summary: z.string().min(1).max(4000),
    evidence: z.array(z.string().min(1).max(2000)).max(24),
    ops: z.array(z.unknown()).max(2000),
    variables: z.record(z.string(), z.unknown()).optional(),
    themes: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export class TeamWorker {
  private writes = createDocLocks();
  private hasIntent(r: TeamRecord) {
    return r.intent !== undefined;
  }
  constructor(
    private deps: TeamExecutionDeps & {
      turn(
        r: TeamRecord,
        p: TeamParticipant,
        prompt: string,
        signal: AbortSignal,
      ): Promise<unknown>;
    },
  ) {}
  async work(
    r: TeamRecord,
    task: TeamTask,
    p: TeamParticipant,
    signal: AbortSignal,
  ) {
    try {
      for (let attempt = 0; attempt <= r.state.options.maxRetries; attempt++) {
        task.attempts++;
        const base = await this.deps.store.get(r.state.target.docId);
        assertTeamTarget(base, r.state.target);
        let applied = false;
        let acceptedResult = "";
        try {
          const result = WorkerResult.parse(
            await this.deps.turn(
              r,
              p,
              workerPrompt(r.state, task, base),
              signal,
            ),
          );
          this.deps.check(r, signal);
          if (result.status === "blocked") {
            task.state = "blocked";
            task.error = result.summary;
            return;
          }
          if (result.evidence.length < task.criteria.length)
            throw new Error("Falta evidencia para los criterios de la tarea.");
          acceptedResult = result.summary + "\n" + result.evidence.join("\n");
          // Defensa del servidor: el canal JSON no permite que el modelo añada URLs remotas.
          assertNoRemoteUrls(result.ops);
          assertNoRemoteUrls(result.variables);
          for (const value of Object.values(result.variables ?? {})) {
            if (
              value &&
              typeof value === "object" &&
              "values" in value &&
              value.values &&
              typeof value.values === "object"
            )
              assertNoRemoteUrls(
                Object.values(value.values).map((value) => ({ value })),
              );
          }
          if (result.ops.length || result.variables || result.themes) {
            p.activity = "editing";
            this.deps.emit(r);
            await this.writes(r.state.id, async () => {
              if (this.hasIntent(r))
                throw new Error("Escritura pendiente de reconciliar.");
              try {
                await this.deps.batch({
                  docId: r.state.target.docId,
                  page: r.state.target.pageId,
                  agent: "Equipo · " + p.name,
                  intent: task.title,
                  ops: result.ops,
                  ...(result.variables ? { variables: result.variables } : {}),
                  ...(result.themes ? { themes: result.themes } : {}),
                  [BATCH_GUARD]: (current) => {
                    this.deps.check(r, signal);
                    assertTeamFresh(base, current, r.state.target, task.scope);
                  },
                  [BATCH_RESULT_GUARD]: async (before, after) => {
                    this.deps.check(r, signal);
                    assertTeamChanges(
                      before,
                      after,
                      r.state.target,
                      task.scope,
                    );
                    const checkpoint = structuredClone(r.checkpoint);
                    for (const conflict of planRevert(checkpoint, before)
                      .conflicts) {
                      if (conflict.reason !== "changed") continue;
                      const map =
                        conflict.kind === "node"
                          ? checkpoint.nodes
                          : conflict.kind === "variable"
                            ? checkpoint.variables
                            : conflict.kind === "theme"
                              ? checkpoint.themes
                              : conflict.kind === "page"
                                ? checkpoint.pages
                                : checkpoint.comments;
                      const unit = map.get(conflict.id);
                      if (unit) unit.interleaved = true;
                    }
                    recordCommit(checkpoint, before, after);
                    r.intent = {
                      before: teamHash(before),
                      after: teamHash(after),
                      checkpoint,
                      taskId: task.id,
                    };
                    await this.deps.storage.save(r);
                    signal.throwIfAborted();
                  },
                });
                applied = true;
                await this.deps.store.flush();
                if (r.intent) {
                  r.checkpoint = r.intent.checkpoint;
                  delete r.intent;
                }
                await this.deps.save(r);
              } catch (error) {
                if (r.intent) {
                  const hash = teamHash(
                    await this.deps.store.get(r.state.target.docId),
                  );
                  if (hash === r.intent.after) {
                    applied = true;
                    await this.deps.store.flush();
                    r.checkpoint = r.intent.checkpoint;
                    delete r.intent;
                  } else if (hash === r.intent.before) delete r.intent;
                  await this.deps.save(r);
                }
                if (applied && !r.intent) return;
                throw error;
              }
            });
          }
          task.result = result.summary + "\n" + result.evidence.join("\n");
          task.state = "reviewing";
          delete task.error;
          await this.deps.save(r);
          return;
        } catch (e) {
          this.deps.check(r, signal);
          if (r.intent) {
            task.state = "blocked";
            throw new Error(
              "Escritura pendiente de reconciliar: " + errorText(e),
            );
          }
          if (applied) {
            task.result = acceptedResult;
            task.state = "reviewing";
            delete task.error;
            return;
          }
          task.error = errorText(e);
          if (attempt === r.state.options.maxRetries) task.state = "failed";
        }
      }
    } catch (e) {
      task.state = "blocked";
      task.error = errorText(e);
    } finally {
      p.activity = "idle";
      await this.deps.save(r);
    }
  }
}
