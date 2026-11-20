import type { ChatThread } from '../../../core/agents/chat.ts';

/** Estado operativo del compositor; mensajes y uso pertenecen al historial y al medidor. */
export type ComposerThread = Pick<ChatThread, 'id' | 'provider' | 'status' | 'agentName' | 'pendingPlan' | 'group' | 'queue' | 'queuePaused'>;
