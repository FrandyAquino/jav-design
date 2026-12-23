import { AsyncLocalStorage } from "node:async_hooks";
import type { IncomingHttpHeaders } from "node:http";
import type { DiagnosticCommit, DiagnosticStage } from "../../core/agents/diagnosticEvents.ts";
import type { CommittedEvent } from "../storage/documents.ts";
import type { TurnDiagnostics } from "./turnDiagnostics.ts";

export interface SendObservationTarget {
  stage(windowId: string, event: DiagnosticStage): void;
  commit(windowId: string, event: CommittedEvent, record: (revision: DiagnosticCommit["revision"], documentKey: string) => DiagnosticCommit | undefined): void;
}

/** El contexto atraviesa los awaits del RPC y se lee al confirmar el cambio. Una firma de chat no identifica un turno. */
export class SendObservation {
  private readonly request = new AsyncLocalStorage<{ token: string; call: string; at: number; signal: AbortSignal; agent: string; completed: boolean }>();

  constructor(private readonly diagnostics: TurnDiagnostics) {}

  lifecycle(headers: IncomingHttpHeaders, phase: unknown) {
    const token = this.token(headers);
    if (token && (phase === "mcp-connected" || phase === "mcp-listed")) this.diagnostics.stageForToken(token, phase);
  }

  async run<T>(headers: IncomingHttpHeaders, signal: AbortSignal, agent: string, fn: () => T): Promise<T> {
    const token = this.token(headers), call = headers["x-jav-diagnostic-call"];
    if (!token || typeof call !== "string" || !/^[0-9a-f-]{36}$/.test(call) || !this.diagnostics.stageForToken(token, "first-rpc")) return fn();
    const request = { token, call, signal, agent, at: performance.now(), completed: false };
    try { return await this.request.run(request, fn); }
    finally { request.completed = true; }
  }

  committed(event: CommittedEvent, target: SendObservationTarget["commit"]) {
    const request = this.request.getStore();
    if (!request || request.completed || request.signal.aborted || request.agent !== event.agent) return;
    const windowId = this.diagnostics.windowForToken(request.token);
    if (windowId) target(windowId, event, (revision, documentKey) => this.diagnostics.commitForToken(request.token, request.call, { revision, documentKey }, request.at));
  }

  private token(headers: IncomingHttpHeaders) {
    const token = headers["x-jav-diagnostic-turn"];
    return headers.origin === undefined && headers["x-jav-client"] === "mcp" && typeof token === "string" && token.length === 36 ? token : undefined;
  }
}
