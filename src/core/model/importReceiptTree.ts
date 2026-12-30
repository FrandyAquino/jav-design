import type { JavDocument, JavNode } from "./types.ts";

/**
 * Lecturas del recibo de importación (U10) sin el esquema: las usa el inspector en cada selección y no deben
 * arrastrar zod al arranque. Todo se revalida contra el documento vigente.
 */

/** Frame con recibo que contiene `id` (él mismo o el ancestro más cercano). */
export function receiptRootOf(doc: JavDocument, id: string): { page: string; root: JavNode } | null {
  for (const page of doc.pages) {
    const found = findWithAncestor(page.children, id, null);
    if (found !== undefined) return found ? { page: page.id, root: found } : null;
  }
  return null;
}

/** `undefined`: no está en esta lista; `null`: está pero sin recibo encima. */
function findWithAncestor(list: readonly JavNode[], id: string, owner: JavNode | null): JavNode | null | undefined {
  for (const node of list) {
    const here = node.importReceipt ? node : owner;
    if (node.id === id) return here;
    if (node.children) {
      const found = findWithAncestor(node.children, id, here);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

export type ReceiptTargetState = { id: string; state: "missing" | "replaced" | "gone"; node?: JavNode };

/**
 * Estado actual de cada capa afectada, revalidado contra el documento: solo cuenta lo que hay dentro del frame del
 * recibo. «Reemplazada» se deduce de la capa (lleva una imagen), nunca se guarda.
 */
export function receiptTargets(root: JavNode): ReceiptTargetState[] {
  const ids = root.importReceipt?.missing.ids ?? [];
  const inside = new Map<string, JavNode>();
  const want = new Set(ids);
  const stack = [...(root.children ?? [])];
  while (stack.length && inside.size < want.size) {
    const node = stack.pop()!;
    if (want.has(node.id)) inside.set(node.id, node);
    if (node.children) stack.push(...node.children);
  }
  return ids.map((id) => {
    const node = inside.get(id);
    if (!node) return { id, state: "gone" };
    return { id, state: hasImage(node) ? "replaced" : "missing", node };
  });
}

function hasImage(node: JavNode): boolean {
  if (node.type === "image" && typeof node.src === "string" && node.src) return true;
  const fills = Array.isArray(node.fill) ? node.fill : node.fill ? [node.fill] : [];
  return fills.some((f) => typeof f === "object" && f !== null && (f as { type?: unknown }).type === "image");
}
