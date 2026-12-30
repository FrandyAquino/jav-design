import type { AgentProvider, AgentRole, SessionTokens } from './chat.ts';

/** Evidencia de ejecución, nunca una puntuación estética ni una garantía de aceptación humana. */
export interface DeliveryVerification {
  status: 'verified' | 'unverified' | 'stale' | 'not-required';
  reason: string;
  roots: { docId: string; rootId: string; revision: string; captured: boolean; audited: boolean; removed?: true }[];
  /** La auditoría puede abarcar varias raíces; no atribuye sus incidencias a cada una. */
  hasObjectiveDefects?: true;
  /** La entrega superó el límite de raíces verificables: `roots` es parcial y nunca acredita completitud. */
  scopeIncomplete?: true;
}

/** Tope de raíces que publica la evidencia; una lista que lo alcanza sin `verified` se trata como parcial. */
export const MAX_DELIVERY_ROOTS = 256;

/** Solo metadatos acotados; no contiene prompts, resultados de herramientas ni valores del documento. */
export interface TurnDiagnostic {
  id: string;
  role: AgentRole;
  provider: AgentProvider;
  promptHash: string;
  criteriaVersion: string;
  requestedModel: string;
  requestedEffort: string | null;
  observedModel?: string;
  observedEffort?: string;
  startedAt: string;
  durationMs?: number;
  /** Ref WS validado, solo para el primer turno del envío; no se recupera tras reiniciar. */
  sendRef?: string;
  preparationMs?: number;
  queueWaitMs?: number;
  /** Desde begin hasta init observado; null si el proveedor no lo informa. */
  providerStartupMs?: number | null;
  /** Desde begin hasta texto no vacío o actividad de herramienta, nunca init/ACK. */
  firstResponseMs?: number | null;
  outcome: 'running' | 'success' | 'error' | 'stopped' | 'unknown';
  toolCalls: number;
  toolErrors: number;
  toolCountsTruncated?: true;
  tokens?: SessionTokens;
  tokenStatus: 'unknown' | 'delta' | 'reset';
  verification?: DeliveryVerification['status'];
}

export const MAX_TURN_DIAGNOSTICS = 20;
