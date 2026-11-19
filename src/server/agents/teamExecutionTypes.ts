import type { TeamRecord } from "./teamStorage.ts";
import type { TeamRuntimeDeps } from "./teamRuntime.ts";
import type { TeamParticipant, TeamTask } from "../../core/agents/team.ts";
export interface TeamExecutionDeps extends TeamRuntimeDeps {
  save(r: TeamRecord): Promise<void>;
  emit(r: TeamRecord): void;
  check(r: TeamRecord, signal: AbortSignal): void;
}
