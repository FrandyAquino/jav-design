import type { Located } from "../../core/model/tree.ts";
import type { JavDocument, JavNode, JavPage } from "../../core/model/types.ts";
import { findResolved } from "../../core/render/resolve.ts";

interface Entry {
  location: Located;
  locked: boolean;
}

const snapshots = new WeakMap<JavDocument, ReadonlyMap<string, Entry>>();
const resolvedSnapshots = new WeakMap<JavDocument, Map<string, JavNode | null>>();

/** Exclusivo de snapshots inmutables del editor: nunca usar sobre el documento mutable de applyOps. */
function lookup(doc: JavDocument): ReadonlyMap<string, Entry> {
  const cached = snapshots.get(doc);
  if (cached) return cached;
  const entries = new Map<string, Entry>();
  const visit = (page: JavPage, siblings: JavNode[], parent: JavNode | null, inherited: boolean) => {
    for (let index = 0; index < siblings.length; index++) {
      const node = siblings[index]!;
      const locked = inherited || node.locked === true;
      // Igual que locate: si un fixture aún sin validar repite un id, gana la primera aparición.
      if (!entries.has(node.id)) entries.set(node.id, { location: { node, parent, siblings, index, page }, locked });
      if (node.children) visit(page, node.children, node, locked);
    }
  };
  for (const page of doc.pages) visit(page, page.children, null, false);
  snapshots.set(doc, entries);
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
