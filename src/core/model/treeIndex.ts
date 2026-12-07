import type { JavDocument, JavNode } from "./types.ts";

/**
 * Índice id → nodo y id → dueño de un snapshot inmutable del documento (docs/perf/HISTORY.md).
 *
 * Un snapshot confirmado no cambia nunca, así que su índice se calcula una vez por objeto. El siguiente snapshot
 * (commit, deshacer, delta aplicado en el editor) comparte casi todos los nodos con el anterior: su índice se deriva
 * como una capa con solo lo que cambió encima del anterior, sin volver a recorrer ni copiar 50 000 entradas. Cada
 * `MAX_DEPTH` capas (o si la capa acumulada crece) se aplana en un índice completo: coste amortizado O(n / MAX_DEPTH).
 *
 * Exclusivo de snapshots inmutables: nunca sobre el documento mutable que construye `applyOps`.
 */

/** Dueño de una lista de hijos: el id del nodo padre o `PAGE_OWNER + id` de la página. */
export const PAGE_OWNER = "\u0000page:";

export interface TreeIndex {
  /** Nodo vivo con ese id en el snapshot. */
  node(id: string): JavNode | undefined;
  /** Dueño de la lista que contiene al nodo (padre o `PAGE_OWNER + página`). */
  owner(id: string): string | undefined;
}

/** Capas antes de aplanar. Una búsqueda recorre como mucho estas capas (solo las de lo que cambió). */
const MAX_DEPTH = 24;
/** Entradas acumuladas en las capas antes de aplanar (cambios masivos: importar, reemplazar). */
const MAX_OVERLAY = 8192;

class Layer implements TreeIndex {
  constructor(
    /** `null` = borrado en esta capa (tapa lo que haya debajo). */
    readonly nodes: Map<string, JavNode | null>,
    readonly owners: Map<string, string | null>,
    readonly base: Layer | null,
    readonly depth: number,
    /** Entradas de todas las capas por encima de la base completa. */
    readonly overlay: number,
  ) {}

  node(id: string): JavNode | undefined {
    for (let layer: Layer | null = this; layer; layer = layer.base) {
      const found = layer.nodes.get(id);
      if (found !== undefined) return found ?? undefined;
    }
    return undefined;
  }

  owner(id: string): string | undefined {
    for (let layer: Layer | null = this; layer; layer = layer.base) {
      const found = layer.owners.get(id);
      if (found !== undefined) return found ?? undefined;
    }
    return undefined;
  }
}

const indexes = new WeakMap<JavDocument, Layer>();

/** Índice completo recorriendo el documento. Un id repetido lanza, como siempre hizo el delta. */
function build(doc: JavDocument): Layer {
  const nodes = new Map<string, JavNode | null>();
  const owners = new Map<string, string | null>();
  const visit = (node: JavNode, owner: string) => {
    if (nodes.has(node.id)) throw new Error("id de nodo duplicado");
    nodes.set(node.id, node);
    owners.set(node.id, owner);
    const children = node.children;
    if (children) for (let i = 0; i < children.length; i++) visit(children[i]!, node.id);
  };
  for (const page of doc.pages) for (const node of page.children) visit(node, PAGE_OWNER + page.id);
  return new Layer(nodes, owners, null, 0, 0);
}

/** Índice del snapshot: el ya derivado o uno completo (cacheado por identidad). */
export function treeIndex(doc: JavDocument): TreeIndex {
  let out = indexes.get(doc);
  if (!out) indexes.set(doc, (out = build(doc)));
  return out;
}

/** ¿Tiene ya índice (derivado o completo)? Para decidir si merece la pena derivar en vez de recorrer. */
export function hasTreeIndex(doc: JavDocument): boolean {
  return indexes.has(doc);
}

/** Aplana capas en una base completa: copia la base y aplica las capas de abajo arriba. */
function flatten(top: Layer): Layer {
  const chain: Layer[] = [];
  let bottom: Layer = top;
  for (; bottom.base; bottom = bottom.base) chain.push(bottom);
  const nodes = new Map(bottom.nodes);
  const owners = new Map(bottom.owners);
  for (let i = chain.length - 1; i >= 0; i--) {
    for (const [id, node] of chain[i]!.nodes) {
      if (node) nodes.set(id, node);
      else nodes.delete(id);
    }
    for (const [id, owner] of chain[i]!.owners) {
      if (owner !== null) owners.set(id, owner);
      else owners.delete(id);
    }
  }
  return new Layer(nodes, owners, null, 0, 0);
}

/**
 * Registra el índice de `next` como `base` + cambios. `nodes`: id → nodo nuevo o `null` si se borró; `owners`: id →
 * dueño nuevo o `null` si se borró. Quien llama garantiza que son TODAS las diferencias entre ambos snapshots. Si
 * `next` ya tenía índice, se conserva (es el mismo contenido).
 */
export function deriveTreeIndex(
  next: JavDocument,
  base: TreeIndex,
  nodes: Map<string, JavNode | null>,
  owners: Map<string, string | null>,
): TreeIndex {
  const known = indexes.get(next);
  if (known) return known;
  const parent = base as Layer;
  const overlay = parent.overlay + nodes.size + owners.size;
  let layer = new Layer(nodes, owners, parent, parent.depth + 1, overlay);
  if (layer.depth > MAX_DEPTH || overlay > MAX_OVERLAY) layer = flatten(layer);
  indexes.set(next, layer);
  return layer;
}
