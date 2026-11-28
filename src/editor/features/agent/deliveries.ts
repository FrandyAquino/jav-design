import { MAX_ATTACHMENTS } from '../../../core/agents/chat.ts';
import { releaseTray, restoreTray, setDraft, useTray, type TrayItem } from '../../services/attachments.ts';
import { onAgentError, onAgentLaunched, onAgentQueued, onAgentStarted } from '../../services/net.ts';
import { useEditor } from '../../state/store.ts';
import { useDeckIntent, type DeckRequest } from './deckIntent.ts';
import { createDeliveryLedger, type Delivery } from './deliveryLedger.ts';
import { setSkillChip, useSkillChips } from './skillChips.ts';

interface SentDraft { text: string; skill?: string; items: TrayItem[]; deck?: DeckRequest }
export type PendingDelivery = Delivery<SentDraft>;

/** Una única suscripción por módulo; desmontar la vista nunca acepta ni pierde el envío. */
export const deliveries = createDeliveryLedger<SentDraft>({
  release(entry) {
    if (entry.payload.deck === useDeckIntent.getState().request) useDeckIntent.setState({ request: null });
    releaseTray(entry.payload.items);
  },
  recover(entry, explicit) {
    const state = useTray.getState();
    const existing = state.trays[entry.tray] ?? [];
    // La recuperación nunca pisa texto/skill nuevos ni descarta adjuntos por el tope de seis.
    const currentSkill = useSkillChips.getState()[entry.tray];
    if ((!explicit && state.drafts[entry.tray]?.trim()) || (entry.payload.skill && currentSkill && currentSkill !== entry.payload.skill) || existing.length + entry.payload.items.length > MAX_ATTACHMENTS) return false;
    setDraft(current => current.trim() ? `${current.trimEnd()}\n\n${entry.payload.text}` : entry.payload.text, entry.tray);
    if (entry.payload.skill) setSkillChip(entry.tray, entry.payload.skill);
    restoreTray(entry.payload.items, entry.tray);
    return true;
  },
});

const timers = new Map<string, ReturnType<typeof setTimeout>>();
export function holdDelivery(entry: PendingDelivery) {
  deliveries.track(entry);
  timers.set(entry.ref, setTimeout(() => { timers.delete(entry.ref); deliveries.expire(entry.ref); }, 20_000));
}
deliveries.subscribe(() => {
  const alive = new Set(deliveries.getSnapshot().filter(entry => entry.status === 'pending').map(entry => entry.ref));
  for (const [ref, timer] of timers) if (!alive.has(ref)) { clearTimeout(timer); timers.delete(ref); }
});
onAgentStarted((ref, threadId) => deliveries.accept(ref, threadId));
onAgentQueued((ref, threadId) => deliveries.accept(ref, threadId));
onAgentLaunched(ref => deliveries.accept(ref, undefined, true));
onAgentError((ref, message) => deliveries.reject(ref, message));
useEditor.subscribe((state, previous) => { if (previous.connected && !state.connected) deliveries.connectionLost(); });
