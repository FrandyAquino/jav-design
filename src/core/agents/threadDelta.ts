import { cloneDocumentData } from "../model/clone.ts";
import type { ChatItem, ChatThread } from './chat.ts';

/** Estado autoritativo, no instrucciones: una revisión perdida siempre se recupera con snapshot. */
export interface ThreadDelta {
  header: Partial<Omit<ChatThread, 'items'>>;
  removedHeader?: (keyof Omit<ChatThread, 'items'>)[];
  items: ChatItem[];
  /** Solo cambia al insertar, retirar o reordenar mensajes; los cuerpos antiguos no se retransmiten. */
  order?: number[];
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((value, i) => sameValue(value, b[i]));
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) || Array.isArray(b)) return false;
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  for (const key of Object.keys(left)) if (!sameValue(left[key], Object.hasOwn(right, key) ? right[key] : undefined)) return false;
  for (const key of Object.keys(right)) if (!Object.hasOwn(left, key) && right[key] !== undefined) return false;
  return true;
}

function sameItem(a: ChatItem | undefined, b: ChatItem): boolean {
  if (a === b) return true;
  if (!a) return false;
  const before = a as unknown as Record<string, unknown>, after = b as unknown as Record<string, unknown>;
  for (const key of Object.keys(before)) if (!sameValue(before[key], after[key])) return false;
  for (const key of Object.keys(after)) if (!Object.hasOwn(before, key) && after[key] !== undefined) return false;
  return true;
}

/** El runner muta mensajes de herramientas/API: conservar valores, no referencias a esos registros. */
export function snapshotThread(thread: ChatThread): ChatThread {
  return cloneDocumentData(thread);
}

export function createThreadDelta(before: ChatThread, after: ChatThread): ThreadDelta {
  const previous = new Map(before.items.map(item => [item.id, item]));
  const { items, ...nextHeader } = after;
  const { items: _, ...oldHeader } = before;
  const header: ThreadDelta['header'] = {};
  const removedHeader: NonNullable<ThreadDelta['removedHeader']> = [];
  for (const key of Object.keys(nextHeader) as (keyof typeof nextHeader)[]) {
    const value = nextHeader[key];
    if (value !== undefined && !sameValue(oldHeader[key], value)) (header as Record<string, unknown>)[key] = value;
  }
  for (const key of Object.keys(oldHeader) as (keyof typeof oldHeader)[]) if (oldHeader[key] !== undefined && nextHeader[key] === undefined) removedHeader.push(key);
  const orderChanged = before.items.length !== items.length || items.some((item, index) => item.id !== before.items[index]!.id);
  return { header, ...(removedHeader.length ? { removedHeader } : {}), items: items.filter(item => !sameItem(previous.get(item.id), item)), ...(orderChanged ? { order: items.map(item => item.id) } : {}) };
}

/** También conserva identidad con servidores antiguos que solo envían snapshots completos. */
export function reconcileThreadSnapshot(previous: ChatThread | undefined, incoming: ChatThread): ChatThread {
  if (!previous || previous.id !== incoming.id) return incoming;
  const old = new Map(previous.items.map(item => [item.id, item]));
  const items = incoming.items.map(item => sameItem(old.get(item.id), item) ? old.get(item.id)! : item);
  const { items: _, ...header } = incoming;
  const result = { ...header, items };
  const out = result as unknown as Record<string, unknown>, before = previous as unknown as Record<string, unknown>;
  for (const key of Object.keys(header)) if (sameValue(before[key], out[key])) out[key] = before[key];
  if (previous.items.length === items.length && items.every((item, i) => item === previous.items[i])) result.items = previous.items;
  return result;
}

const HEADER_KEYS: Record<keyof Omit<ChatThread, 'items'>, true> = {
  deliveryVerification: true, turnDiagnostics: true,
  team: true, id: true, provider: true, model: true, title: true, renamed: true, agentName: true, status: true, sessions: true,
  reviewLeft: true, costUsd: true, usage: true, queue: true, queuePaused: true, checkpoints: true, settings: true,
  orchestraRecovery: true, queueInFlight: true, queueVersion: true,
  pendingPlan: true, group: true, judge: true, criticProvider: true, createdAt: true, updatedAt: true,
};
const REQUIRED_HEADER = new Set(['id', 'provider', 'model', 'title', 'status', 'sessions', 'createdAt', 'updatedAt']);

export function applyThreadDelta(previous: ChatThread, delta: ThreadDelta): ChatThread {
  if (!delta || !delta.header || typeof delta.header !== 'object' || Array.isArray(delta.header) ||
    (delta.header.id !== undefined && delta.header.id !== previous.id) || !Array.isArray(delta.items) ||
    (delta.order !== undefined && !Array.isArray(delta.order)) ||
    (delta.removedHeader !== undefined && !Array.isArray(delta.removedHeader))) throw new Error('Delta de conversación inválido');
  for (const key of Object.keys(delta.header)) if (!Object.hasOwn(HEADER_KEYS, key)) throw new Error('Campo incremental inválido');
  const { items: _, ...header } = previous;
  for (const key of delta.removedHeader ?? []) {
    if (!Object.hasOwn(HEADER_KEYS, key) || REQUIRED_HEADER.has(key) || Object.hasOwn(delta.header, key)) throw new Error('Campo eliminado inválido');
    delete (header as Partial<typeof header>)[key];
  }
  Object.assign(header, delta.header);
  if (header.id !== previous.id || !['codex', 'claude', 'api'].includes(header.provider) || !['idle', 'running', 'error'].includes(header.status) ||
    ['model', 'title', 'createdAt', 'updatedAt'].some(key => typeof (header as unknown as Record<string, unknown>)[key] !== 'string') ||
    !header.sessions || typeof header.sessions !== 'object' || Array.isArray(header.sessions)) throw new Error('Cabecera incremental inválida');
  const byId = new Map(previous.items.map(item => [item.id, item]));
  const changed = new Set<number>();
  for (const item of delta.items) {
    if (!item || !Number.isSafeInteger(item.id) || item.id < 0 || changed.has(item.id) || typeof item.text !== 'string' ||
      !['user', 'assistant', 'tool', 'error', 'status'].includes(item.kind) || typeof item.at !== 'string') throw new Error('Mensaje incremental inválido');
    changed.add(item.id);
    byId.set(item.id, item);
  }
  const order = delta.order ?? previous.items.map(item => item.id);
  const seen = new Set<number>();
  const items = order.map(id => {
    if (!Number.isSafeInteger(id) || seen.has(id) || !byId.has(id)) throw new Error('Orden incremental inválido');
    seen.add(id);
    return byId.get(id)!;
  });
  if ([...changed].some(id => !seen.has(id))) throw new Error('Mensaje incremental fuera del orden');
  return reconcileThreadSnapshot(previous, { ...header, items });
}
