import { create } from 'zustand';
import type { QueuedMessage } from '../../../core/agents/chat.ts';
import { confirmQueueAction, QueueActionError } from '../../services/net.ts';
import { deliveries, holdDelivery } from './deliveries.ts';

type Action = 'remove' | 'now' | 'resume';
interface Operation { key: string; threadId: string; action: Action; item?: QueuedMessage; status: 'pending' | 'unknown' | 'rejected'; message?: string }
export const useQueueOperations = create<{ operations: Record<string, Operation> }>(() => ({ operations: {} }));
export const queueOperationKey = (threadId: string, action: Action, queueId?: string) => `${threadId}:${action}:${queueId ?? ''}`;
const put = (operation: Operation) => useQueueOperations.setState(state => ({ operations: { ...state.operations, [operation.key]: operation } }));
export function dismissQueueOperation(key: string) {
  useQueueOperations.setState(state => { const { [key]: _, ...operations } = state.operations; return { operations }; });
}

let sequence = 0;
function retainRecovered(threadId: string, item: QueuedMessage, unknown: boolean) {
  const ref = `recovered-queue-${++sequence}`;
  holdDelivery({ ref, tray: threadId, threadId, payload: {
    text: item.text, skill: item.skill,
    items: (item.attachments ?? []).map((attachment, index) => ({ key: `${ref}-${index}`, name: attachment.name, attachment, source: attachment.source })),
  } });
  if (unknown) deliveries.expire(ref);
  else deliveries.reject(ref, 'Mensaje retirado de la cola. Su texto y adjuntos están disponibles para recuperar.');
}

/** Recuperación explícita de una acción incierta: no envía ni repite el comando de cola. */
export function reviewUnknownQueueOperation(key: string) {
  const operation = useQueueOperations.getState().operations[key];
  if (!operation || operation.status !== 'unknown') return;
  if (operation.action === 'remove' && operation.item) retainRecovered(operation.threadId, operation.item, true);
  dismissQueueOperation(key);
}

export async function runQueueOperation(threadId: string, action: Action, item?: QueuedMessage) {
  if (action !== 'resume' && !item) return;
  const key = queueOperationKey(threadId, action, item?.id);
  const previous = useQueueOperations.getState().operations[key];
  if (previous && previous.status !== 'rejected') return;
  if (Object.values(useQueueOperations.getState().operations).some(entry => entry.threadId === threadId && entry.status !== 'rejected')) return;
  const operation: Operation = { key, threadId, action, item, status: 'pending' };
  put(operation);
  try {
    await confirmQueueAction(threadId, action, item?.id);
    if (action === 'remove' && item) retainRecovered(threadId, item, false);
    dismissQueueOperation(key);
  } catch (error) {
    put({ ...operation, status: error instanceof QueueActionError && error.outcome === 'unknown' ? 'unknown' : 'rejected', message: error instanceof Error ? error.message : 'No se pudo cambiar la cola.' });
  }
}
