import { deckOps } from "../../core/library/decks.ts";
import { isNodeIdParam } from "../../core/model/safe.ts";

/** El deck entero entra por batch: permisos reales, firma, página, ids, historial y un deshacer. */
export function createDeckRpc(batch: (p: Record<string, unknown>) => Promise<unknown>) {
  return {
    async createDeck(p: Record<string, unknown>): Promise<unknown> {
      if (typeof p.docId !== "string" || !p.docId || !isNodeIdParam(p.page)) throw new Error("Indica docId y el id de página de destino");
      if (typeof p.x !== "number" || typeof p.y !== "number") throw new Error("Indica x e y del deck");
      const ops = deckOps(p.deck, { page: p.page, x: p.x, y: p.y });
      return batch({ docId: p.docId, agent: p.agent, ops, intent: "Crear deck" });
    },
  };
}
