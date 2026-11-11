import { create } from "zustand";

export interface DeckRequest { docId: string; page: string; prompt: string; prepared?: boolean }
/** Petición pendiente mientras se monta el chat; también fija el destino hasta que se envía o se cancela. */
export const useDeckIntent = create<{ request: DeckRequest | null }>(() => ({ request: null }));
export function deckSendProblem(request: DeckRequest, context: { docId: string; page: string; provider: string; grouped: boolean }): string | null {
  if (context.docId !== request.docId || context.page !== request.page) return "Cambió el destino. Vuelve a Diapositivas y prepara el brief otra vez.";
  if (context.grouped) return "Envía el deck en una conversación normal, sin grupo.";
  return null;
}
