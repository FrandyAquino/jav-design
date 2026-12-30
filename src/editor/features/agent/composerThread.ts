import type { ChatThread } from '../../../core/agents/chat.ts';
import type { Prefs } from './prefs.ts';

/** Estado operativo del compositor; mensajes y uso pertenecen al historial y al medidor. */
export type ComposerThread = Pick<ChatThread, 'id' | 'provider' | 'status' | 'agentName' | 'pendingPlan' | 'group' | 'judge' | 'team' | 'queue' | 'queuePaused'>;

/** Los modos impuestos por el encargo no cambian la preferencia para el próximo chat. */
export function composerPrefs(prefs: Prefs, thread: ComposerThread | undefined, deck: boolean): Prefs {
  if (!thread && deck) return { ...prefs, role: "designer", review: 0, withSelection: false };
  return prefs;
}

/**
 * Conversación a la que escribe el compositor. El Coordinador y el Crítico de variantes solo leen: escribir desde su
 * hilo abre una conversación nueva con el Diseñador en vez de seguir hablando con quien no puede editar.
 */
export const writableThread = (thread: ComposerThread | undefined): ComposerThread | undefined => (thread?.judge ? undefined : thread);
