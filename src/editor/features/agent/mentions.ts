import { locateInEditor } from "../../lib/documentLookup.ts";
import { setDraft, useTray } from "../../services/attachments.ts";
import { useEditor } from "../../state/store.ts";
import { expandMentions, type Mention, rebindMentions, shiftMentions } from "./mentionModel.ts";

/**
 * Capas elegidas con `@`, ancladas a su sitio en el borrador de cada bandeja: dos capas con el mismo nombre no se
 * confunden y escribir «@Portada» a mano no hereda nada. Al vaciarse un borrador se recuerdan con su texto, para que
 * un envío rechazado o movido a otra conversación vuelva con sus menciones.
 */
const live = new Map<string, Mention[]>();
const MAX_SENT = 12;
let sent: { tray: string; text: string; mentions: Mention[] }[] = [];

/** Lo que puede volver a esta bandeja: lo recién movido, lo suyo y, de otras, solo un texto que no signifique dos cosas. */
function returnable(tray: string, moved: ReadonlySet<string>) {
  const meaning = (m: Mention[]) => m.map((x) => `${x.docId}/${x.id}@${x.start}`).join();
  const others = sent.filter((s) => s.tray !== tray && !moved.has(s.tray) && sent.every((o) => o.text !== s.text || meaning(o.mentions) === meaning(s.mentions)));
  return [...others, ...sent.filter((s) => s.tray === tray), ...sent.filter((s) => s.tray !== tray && moved.has(s.tray))];
}

/** Cursor tras lo que la persona acaba de escribir o pegar en el campo; sin él, el borrador lo cambió la aplicación. */
let typed: number | undefined;

/** Cambia el borrador con lo escrito en el campo: lo pegado a mano nunca recupera menciones de otro mensaje. */
export function typeDraft(text: string, caret: number): void {
  typed = caret;
  try { setDraft(text); } finally { typed = undefined; }
}

useTray.subscribe((state, previous) => {
  if (state.drafts === previous.drafts) return;
  const changed = [...new Set([...Object.keys(state.drafts), ...Object.keys(previous.drafts)])].filter((tray) => (state.drafts[tray] ?? "") !== (previous.drafts[tray] ?? ""));
  // Primero lo que se vacía: al mover un borrador, su destino ya encuentra las menciones.
  const moved = new Set<string>();
  const lifted = new Map<string, Mention[]>();
  for (const tray of changed) {
    const before = previous.drafts[tray] ?? "";
    const mentions = live.get(tray);
    if (before && !state.drafts[tray]) lifted.set(before, mentions ?? []);
    if (state.drafts[tray] || !mentions) continue;
    live.delete(tray);
    moved.add(tray);
    sent = [...sent.filter((s) => s.tray !== tray || s.text !== before), { tray, text: before, mentions }].slice(-MAX_SENT);
  }
  for (const tray of changed) {
    const now = state.drafts[tray];
    if (!now) continue;
    const before = previous.drafts[tray] ?? "";
    // Movido tal cual de otra bandeja: lleva exactamente las suyas, también ninguna.
    const carried = before ? undefined : lifted.get(now);
    const mentions = carried ?? (typed === undefined ? rebindMentions(before, now, shiftMentions(before, now, live.get(tray) ?? []), returnable(tray, moved)) : shiftMentions(before, now, live.get(tray) ?? [], typed));
    if (mentions.length) live.set(tray, mentions);
    else live.delete(tray);
  }
});

/** Tras escribir la mención elegida en el borrador de la bandeja actual. */
export function rememberMention(mention: Mention): void {
  const { current } = useTray.getState();
  live.set(current, [...(live.get(current) ?? []).filter((m) => m.start !== mention.start), mention]);
}

/** El texto de la bandeja tal como sale: cada «@Capa» elegida lleva su id. Hay que pedirlo antes de vaciarla. */
export function withMentionIds(text: string, tray = useTray.getState().current): string {
  const { doc, docId } = useEditor.getState();
  const mentions = live.get(tray);
  if (!doc || !mentions || (useTray.getState().drafts[tray] ?? "") !== text) return text;
  return expandMentions(text, mentions, docId, (id) => !!locateInEditor(doc, id));
}
