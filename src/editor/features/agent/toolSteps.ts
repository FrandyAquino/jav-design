import type { ChatItem } from "../../../core/agents/chat.ts";

/** Pasos seguidos que se muestran siempre enteros; con más, el grupo se pliega. */
const COLLAPSE_FROM = 4;

export interface ToolSteps {
  collapsible: boolean;
  shown: ChatItem[];
  failed: number;
  unconfirmed: number;
}

/** Qué pasos se ven. Plegado: los que hay que revisar (errores y sin confirmar) nunca se esconden; además, el más reciente. */
export function toolSteps(items: ChatItem[], open: boolean): ToolSteps {
  const count = (status: ChatItem["status"]) => items.filter((i) => i.status === status).length;
  const collapsible = items.length >= COLLAPSE_FROM;
  return {
    collapsible,
    shown: open || !collapsible ? items : items.filter((i, k) => i.status === "error" || i.status === "unconfirmed" || k === items.length - 1),
    failed: count("error"),
    unconfirmed: count("unconfirmed"),
  };
}
