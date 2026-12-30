import { EDITOR_CONTEXT } from "../collaboration/context.ts";
import { z } from "zod";
import {
  inferTeamTarget,
  TeamLaunchSchema,
  TeamMessageSchema,
} from "../../core/agents/team.ts";
import { isChatCaller, signatureOf } from "../../core/agents/signature.ts";
import type { TeamRuntime } from "../agents/teamRuntime.ts";
import type { AgentRunner } from "../agents/runner.ts";
import type { DocStore } from "../storage/documents.ts";
import { editorOriginOf } from "./editorOrigin.ts";
import type { EditorBridge, Rpc } from "./rpc.ts";
import {
  RECURSION_MESSAGE,
  DISABLED_MESSAGE,
  NO_EDITOR_MESSAGE,
} from "./agentsRpc.ts";
const teamId = z.string().regex(/^team-[a-f0-9-]{36}$/);
export function createTeamsRpc(deps: {
  teams: TeamRuntime;
  runner: Pick<AgentRunner, "isChatAgent">;
  store: DocStore;
  bridge: Pick<EditorBridge, "connected">;
  enabled: boolean;
}): Rpc {
  const { teams, runner, store, bridge } = deps;
  const guard = (p: Record<string, unknown>) => {
    if (isChatCaller(p, (a) => runner.isChatAgent(a)))
      throw new Error(RECURSION_MESSAGE);
    if (!deps.enabled) throw new Error(DISABLED_MESSAGE);
  };
  return {
    async teamLaunch(p) {
      guard(p);
      if (!bridge.connected()) throw new Error(NO_EDITOR_MESSAGE);
      let target = p.target;
      if (target === undefined) {
        const docId =
            p[EDITOR_CONTEXT]?.docId ??
            (typeof p.docId === "string" ? p.docId : store.active),
          doc = await store.get(docId);
        target = inferTeamTarget(
          doc,
          docId,
          p[EDITOR_CONTEXT]?.selection ?? store.selection,
          typeof p.objective === "string" ? p.objective : "",
          p[EDITOR_CONTEXT]?.pageId ?? store.activePage(docId),
        );
      }
      return teams.launch(
        TeamLaunchSchema.parse({
          objective: p.objective,
          target,
          options: p.options,
        }),
      );
    },
    async teamStatus(p) {
      guard(p);
      return p.teamId === undefined
        ? { teams: teams.list() }
        : teams.status(teamId.parse(p.teamId));
    },
    async teamCorrect(p) {
      guard(p);
      return teams.correct(
        teamId.parse(p.teamId),
        p.objective,
        p.expectedGeneration,
      );
    },
    async teamStop(p) {
      guard(p);
      return teams.stop(teamId.parse(p.teamId));
    },
    async teamResume(p) {
      guard(p);
      if (!bridge.connected()) throw new Error(NO_EDITOR_MESSAGE);
      return teams.resume(teamId.parse(p.teamId), p.expectedGeneration);
    },
    async teamRevert(p) {
      guard(p);
      return teams.revert(teamId.parse(p.teamId), p.expectedGeneration, editorOriginOf(p));
    },
    async teamArchive(p) {
      guard(p);
      return teams.archive(teamId.parse(p.teamId), p.expectedGeneration);
    },
    async teamMessage(p) {
      return teams.message(signatureOf(p), TeamMessageSchema.parse(p.message));
    },
  };
}
