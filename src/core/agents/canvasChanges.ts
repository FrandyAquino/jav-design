import type { JavDocument } from "../model/types.ts";
import { PAGE_OWNER, treeIndex, type TreeIndex } from "../model/treeIndex.ts";
import { createDocumentDelta } from "../operations/documentDelta.ts";

export const MAX_DIAGNOSTIC_NODES = 24;
const metadata = new Set(["name", "locked", "reusable", "description", "href"]);

// Son candidatos a un cambio visual. El renderer comprueba si efectivamente cambió algo visible.
export function canvasChanges(before: JavDocument, after: JavDocument, preferredPage: string) {
  const delta = createDocumentDelta(before, after);
  const previous = treeIndex(before), current = treeIndex(after);
  const nodes = new Map<string, Set<string>>();
  const backgrounds = new Set<string>();
  const add = (index: TreeIndex, id: string) => {
    let owner = index.owner(id);
    for (let ancestor = 0; owner && ancestor < 128; ancestor++) {
      if (owner.startsWith(PAGE_OWNER)) {
        const page = owner.slice(PAGE_OWNER.length);
        let ids = nodes.get(page);
        if (!ids) nodes.set(page, ids = new Set());
        if (ids.size < MAX_DIAGNOSTIC_NODES && id.length <= 256) ids.add(id);
        return;
      }
      owner = index.owner(owner);
    }
  };
  for (const { id, changes } of delta.nodes) {
    if (!changes.some(change => !metadata.has(change.path[0] ?? "") && change.path[0] !== "children")) {
      const a = previous.node(id)?.children, b = current.node(id)?.children;
      // El alta o la baja aporta su propio id. Solo la reordenación pura necesita al contenedor como testigo.
      if (!a || !b || a.length !== b.length || !a.some((node, i) => node.id !== b[i]?.id)) continue;
    }
    add(current, id);
    if (previous.owner(id) !== current.owner(id)) add(previous, id);
  }
  for (const id of delta.removed) add(previous, id);

  // Reordenación de raíces, recursos compartidos y fondo pueden modificar el DOM sin cambiar los nodos.
  const resources = delta.root.some(({ path }) => ["variables", "themes", "fonts"].includes(path[0] ?? ""));
  if (resources || delta.root.some(({ path }) => path[0] === "pages")) {
    const oldPages = new Map(before.pages.map(page => [page.id, page]));
    for (const page of after.pages) {
      const oldPage = oldPages.get(page.id);
      if (page.background !== oldPage?.background || resources && page.background?.startsWith("$")) backgrounds.add(page.id);
      if (page.id !== preferredPage) continue;
      const reordered = oldPage?.children.length === page.children.length && oldPage.children.some((node, i) => node.id !== page.children[i]?.id);
      if (resources || reordered) for (const node of page.children.slice(0, MAX_DIAGNOSTIC_NODES)) add(current, node.id);
    }
  }
  const preferred = nodes.has(preferredPage) || backgrounds.has(preferredPage);
  const pageId = preferred ? preferredPage : nodes.keys().next().value ?? backgrounds.values().next().value;
  return pageId && { pageId, nodeIds: [...(nodes.get(pageId) ?? [])], backgroundChanged: backgrounds.has(pageId) };
}
