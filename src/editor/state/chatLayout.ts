import { create } from "zustand";
import { useEditor } from "./store.ts";

/** Chat ampliado: la pestaña Agente ocupa el sitio del lienzo y de las capas. No se recuerda entre sesiones. */
export const useChatLayout = create<{ wide: boolean }>(() => ({ wide: false }));

/** ⌘⇧\: amplía el chat (abriéndolo si hace falta) o lo devuelve a su panel. */
export function toggleChatWide(): void {
  const s = useEditor.getState();
  const showing = s.tab === "agent" && s.panels && s.rightPanel;
  const wide = !(showing && useChatLayout.getState().wide);
  if (wide && !showing) {
    s.setPanel("right", true);
    s.setTab("agent");
  }
  useChatLayout.setState({ wide });
}
