import type { PresenceEntry, PresenceScan } from "../editorProtocol.ts";
import type { DiagnosticCommit } from "./diagnosticEvents.ts";

export const JOURNAL_LIMIT = 200;
export const JOURNAL_BYTES = 1024 * 1024;

/** Actividad efímera de una apertura de documento. No contiene argumentos ni respuestas. */
export interface AgentEvent {
  seq: number;
  at: number;
  participant: string;
  agent: string;
  kind: "read" | "search" | "capture" | "commit" | "work" | "wait" | "review" | "team";
  phase: PresenceScan["phase"];
  callId?: string;
  revision?: string;
  pageId?: string;
  targets: string[];
}

export interface AgentTimeline {
  session: string;
  docId: string;
  events: AgentEvent[];
  /** Última secuencia descartada en el servidor. */
  omitted: number;
}

export type JournalMessage =
  | ({ type: "timeline:sync"; active: PresenceEntry[] } & AgentTimeline)
  | { type: "timeline:event"; docId: string; session: string; event: AgentEvent };

export interface CommitReceipt {
  proof: DiagnosticCommit;
  /** Solo altas comprobadas, sin nombres ni texto del documento. */
  inserted: string[];
}
