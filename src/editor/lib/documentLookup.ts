import type { Located } from "../../core/model/tree.ts";
import type { JavDocument, JavNode, JavPage } from "../../core/model/types.ts";
import { findResolved } from "../../core/render/resolve.ts";
import { PAGE_OWNER, treeIndex } from "../../core/model/treeIndex.ts";

interface Entry {
  location: Located;
  locked: boolean;
}

interface Lookup {
  get(id: string): Entry | undefined;
}

const snapshots = new WeakMap<JavDocument, Lookup>();
const resolvedSnapshots = new WeakMap<JavDocument, Map<string, JavNode | null>>();

/**
 * Exclusivo de snapshots inmutables del editor: nunca usar sobre el documento mutable de applyOps.
 * Por id y bajo demanda sobre el índice compartido del snapshot (`core/model/treeIndex.ts`), que un delta deja
 * derivado del anterior: tras deshacer o confirmar un texto no se recorre el documento entero (docs/perf/HISTORY.md).
 */
function lookup(doc: JavDocument): Lookup {
  const cached = snapshots.get(doc);
  if (cached) return cached;
  let out: Lookup;
  try {
    out = indexedLookup(doc);
  } catch {
    // Ids repetidos (fixtures sin validar): el recorrido de siempre, donde gana la primera aparición como en locate.
    out = fullLookup(doc);
  }
  snapshots.set(doc, out);
  return out;
}

/**
 * Posición de un id en una lista de hijos, por identidad de la lista (inmutable en un snapshot): consultar muchos
 * hermanos (una selección grande tras deshacer) no recorre la lista una vez por consulta.
 */
const positions = new WeakMap<readonly JavNode[], Map<string, number>>();
function positionIn(siblings: readonly JavNode[], id: string): number {
  let map = positions.get(siblings);
  if (!map) {
    map = new Map();
    for (let i = 0; i < siblings.length; i++) if (!map.has(siblings[i]!.id)) map.set(siblings[i]!.id, i);
    positions.set(siblings, map);
  }
  return map.get(id) ?? -1;
}

function indexedLookup(doc: JavDocument): Lookup {
  const pages = new Map<string, JavPage>();
  for (const page of doc.pages) {
    if (pages.has(page.id)) throw new Error("id de página repetido");
    pages.set(page.id, page);
  }
  const index = treeIndex(doc);
  const memo = new Map<string, Entry | null>();
  const get = (id: string): Entry | undefined => {
    const hit = memo.get(id);
    if (hit !== undefined) return hit ?? undefined;
    const node = index.node(id);
    const owner = node && index.owner(id);
    let entry: Entry | null = null;
    if (node && owner !== undefined) {
      if (owner.startsWith(PAGE_OWNER)) {
        const page = pages.get(owner.slice(PAGE_OWNER.length))!;
        entry = { location: { node, parent: null, siblings: page.children, index: positionIn(page.children, id), page }, locked: node.locked === true };
      } else {
        const up = get(owner)!;
        const parent = up.location.node;
        const siblings = parent.children!;
        entry = { location: { node, parent, siblings, index: positionIn(siblings, id), page: up.location.page }, locked: up.locked || node.locked === true };
      }
    }
    memo.set(id, entry);
    return entry ?? undefined;
  };
  return { get };
}

function fullLookup(doc: JavDocument): Lookup {
  const entries = new Map<string, Entry>();
  const visit = (page: JavPage, siblings: JavNode[], parent: JavNode | null, inherited: boolean) => {
    for (let index = 0; index < siblings.length; index++) {
      const node = siblings[index]!;
      const locked = inherited || node.locked === true;
      if (!entries.has(node.id)) entries.set(node.id, { location: { node, parent, siblings, index, page }, locked });
      if (node.children) visit(page, node.children, node, locked);
    }
  };
  for (const page of doc.pages) visit(page, page.children, null, false);
  return entries;
}

/** Misma ubicación que locate; conserva referencias al nodo, padre, hermanos y página del snapshot. */
export function locateInEditor(doc: JavDocument, id: string): Located | null {
  return lookup(doc).get(id)?.location ?? null;
}

/**
 * Resultados de solo lectura ligados al snapshot completo. No mutar tampoco los árboles expandidos devueltos.
 * La expansión y sus límites siguen siendo canónicos; cambios de componentes, bindings o recursos dan otro doc.
 */
export function findResolvedInEditor(doc: JavDocument, id: string): JavNode | null {
  const direct = locateInEditor(doc, id)?.node;
  if (direct && direct.type !== "instance") return direct;
  if (!direct && !id.includes("/")) return null;
  let resolved = resolvedSnapshots.get(doc);
  if (!resolved) resolvedSnapshots.set(doc, (resolved = new Map()));
  if (resolved.has(id)) return resolved.get(id)!;
  const node = findResolved(doc, id);
  resolved.set(id, node);
  return node;
}

/** Los internos heredan de la instancia raíz, incluso si el id interno ya no existe en su componente. */
export function isLockedInEditor(doc: JavDocument, id: string): boolean {
  const entries = lookup(doc);
  return entries.get(id)?.locked ?? (id.includes("/") ? entries.get(id.split("/")[0]!)?.locked ?? false : false);
}
