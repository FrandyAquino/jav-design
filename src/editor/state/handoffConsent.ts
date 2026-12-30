import { create } from "zustand";

export interface HandoffConsent {
  type: "handoff:consent";
  reqId: number;
  docId: string;
  frameId: string;
  name: string;
  destination?: string;
  /** Consumidor autenticado del contexto (`cliente:alcance`) o `null` si no es atribuible. */
  owner?: string | null;
  expires: number;
}

interface Pending extends HandoffConsent {
  answer: (accepted: boolean) => void;
}
export const useHandoffConsent = create<{ pending: Pending | null }>(() => ({ pending: null }));

/** Una solicitud nunca reemplaza un diálogo que la persona ya está leyendo. */
export function askHandoffConsent(request: HandoffConsent, reply: (approved: boolean) => void) {
  if (useHandoffConsent.getState().pending || request.expires <= Date.now()) return reply(false);
  const answer = (approved: boolean) => {
    if (useHandoffConsent.getState().pending?.answer !== answer) return;
    clearTimeout(timeout);
    useHandoffConsent.setState({ pending: null });
    reply(approved && Date.now() < request.expires);
  };
  const timeout = setTimeout(() => answer(false), Math.min(40_000, request.expires - Date.now()));
  useHandoffConsent.setState({ pending: { ...request, answer } });
}
