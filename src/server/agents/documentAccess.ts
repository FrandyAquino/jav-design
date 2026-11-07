import type { ChatThread } from "../../core/agents/chat.ts";
import { nameOf, type TurnOf } from "./groupThreads.ts";

// Sprint 7 · R7: tercera capa (en el RPC) del permiso «Documentos» para `importDocument`, como `assetsAllowedOf`
// para las imágenes: la primera es `toolsFor` (la herramienta no se ofrece) y la segunda el MCP del chat
// (`JAV_ALLOWED_TOOLS` la desactiva). Puro sobre los hilos; el runner lo expone con su `turnOf`.

/**
 * true solo si la firma es de un hilo del chat que está **ahora** en un turno que no es de plan ni de Crítico,
 * sin `group` ni `judge`, con nivel `documents`. Cualquier hilo con ese nombre de grupo o juez → false
 * (conservador, como `assetsAllowedOf`). Una firma que no es de ningún hilo del chat → false: el RPC solo lo
 * pregunta para llamadas del chat (`chat: true` o `isChatAgent`).
 */
export function documentsAllowedOf(threads: Iterable<ChatThread>, turnOf: TurnOf, agent: string): boolean {
  const name = nameOf(agent);
  if (!name) return false;
  let allowed = false;
  for (const t of threads) {
    if (t.agentName !== name) continue;
    if (t.group || t.judge) return false;
    if (t.status !== "running") continue;
    const turn = turnOf(t.id);
    if (turn && !turn.planning && turn.role !== "critic" && t.settings?.permissions.level === "documents") allowed = true;
  }
  return allowed;
}
