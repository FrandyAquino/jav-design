import type { TeamRecord } from "./teamStorage.ts";
import type { TeamRuntimeDeps } from "./teamRuntime.ts";
export interface TeamExecutionDeps extends TeamRuntimeDeps {
  ensureWorkers(r: TeamRecord, count: number): Promise<void>;
  save(r: TeamRecord): Promise<void>;
  emit(r: TeamRecord): void;
  check(r: TeamRecord, signal: AbortSignal): void;
}
