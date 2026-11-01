import { walk } from "../model/tree.ts";
import type { JavDocument, NodeProps } from "../model/types.ts";
import { MAX_OPS_PER_BATCH } from "./limits.ts";
import type { Op } from "./ops.ts";
import { chunkScaleOps, opsFromPlan } from "./scale.ts";

/**
 * Lotes de ops a partir de patches por nodo (un `null` en un patch borra la clave, también dentro de un `replace`).
 * Hasta `MAX_OPS_PER_BATCH` van como `update` sueltos en un lote; si pasan (un frame con muchos hijos que siguen sus
 * restricciones), cada subárbol afectado va en un `replace` con los mismos ids: un solo lote, un solo ⌘Z. Solo si
 * aun así no caben (más de 40 raíces independientes o demasiados nodos) se reparten con `chunkScaleOps`, y entonces
 * ⌘Z deshace un lote cada vez, no todo en un paso.
 */
export function opsFromPatches(doc: JavDocument, patches: Record<string, Partial<NodeProps>>): Op[][] {
  const ids = Object.keys(patches);
  if (ids.length === 0) return [];
  if (ids.length <= MAX_OPS_PER_BATCH) return [ids.map((id) => ({ op: "update", id, props: patches[id]! }))];
  // Mapa de padres en una pasada (no un `locate` por ancestro).
  const parentOf = new Map<string, string | null>();
  for (const page of doc.pages) walk(page.children, (n, parent) => void parentOf.set(n.id, parent?.id ?? null));
  // Los internos de instancia (`inst/hijo`) no son nodos del documento: siguen como `update` (overrides).
  const internal = ids.filter((id) => id.includes("/"));
  const roots = ids.filter((id) => {
    if (id.includes("/")) return false;
    for (let p = parentOf.get(id); p; p = parentOf.get(p)) if (Object.hasOwn(patches, p)) return false;
    return true;
  });
  const ops = [...opsFromPlan(doc, { patches, roots, detached: 0 }), ...internal.map((id): Op => ({ op: "update", id, props: patches[id]! }))];
  return chunkScaleOps(ops);
}
