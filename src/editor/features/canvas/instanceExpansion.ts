import type { JavDocument, JavNode, NodeProps } from '../../../core/model/types.ts';
import { expandInstance } from '../../../core/render/resolve.ts';
import { locateInEditor } from '../../lib/documentLookup.ts';
import { PAGE_OWNER, treeIndex } from '../../../core/model/treeIndex.ts';

interface Located { node: JavNode; props: JavNode['componentProps'] }
interface ComponentLookup { get(id: string): Located | undefined }
const indices = new WeakMap<JavDocument, ComponentLookup>();

/**
 * Solo snapshots inmutables del editor; nunca se usa dentro del documento mutable de applyOps. Por id y bajo demanda
 * sobre el índice compartido del snapshot (docs/perf/HISTORY.md): un delta no obliga a recorrer el documento.
 */
function componentIndex(doc: JavDocument): ComponentLookup {
  const index = indices.get(doc);
  if (index) return index;
  let next: ComponentLookup;
  try {
    const tree = treeIndex(doc);
    const memo = new Map<string, Located | null>();
    next = {
      get: (id) => {
        const hit = memo.get(id);
        if (hit !== undefined) return hit ?? undefined;
        const node = tree.node(id);
        const owner = node && tree.owner(id);
        const parent = owner === undefined || owner.startsWith(PAGE_OWNER) ? undefined : tree.node(owner);
        const found = node ? { node, props: (parent?.variantSet ? parent : node).componentProps } : null;
        memo.set(id, found);
        return found ?? undefined;
      },
    };
  } catch {
    // Ids repetidos (fixtures sin validar): el recorrido de siempre, donde gana la última aparición.
    const map = new Map<string, Located>();
    const visit = (nodes: readonly JavNode[], parent?: JavNode) => {
      for (const node of nodes) {
        map.set(node.id, { node, props: (parent?.variantSet ? parent : node).componentProps });
        if (node.children) visit(node.children, node);
      }
    };
    for (const page of doc.pages) visit(page.children);
    next = map;
  }
  indices.set(doc, next);
  return next;
}

function dependencies(node: JavNode, index: ComponentLookup) {
  const refs = new Map<string, Located | undefined>();
  const stack = [node];
  const visited = new Set<JavNode>();
  const add = (id: unknown) => {
    if (typeof id !== 'string' || refs.has(id)) return;
    const found = index.get(id);
    refs.set(id, found);
    if (found) stack.push(found.node);
  };
  const overrides = (patch: Partial<NodeProps>) => {
    add(patch.ref);
    Object.values(patch.propValues ?? {}).forEach(add);
    Object.values(patch.overrides ?? {}).forEach(overrides);
  };
  while (stack.length) {
    const current = stack.pop()!;
    if (visited.has(current)) continue;
    visited.add(current);
    // Un intercambio puede introducir este componente sin una instancia original cuyo ref lo nombre.
    // Sus propios defaults también pueden intercambiar anidadas (A → B → D).
    if (current.reusable) for (const def of index.get(current.id)?.props ?? []) if (def.type === 'swap') add(def.default);
    if (current.type === 'instance') {
      add(current.ref);
      // Las definiciones efectivas pueden pertenecer al componente sustituido, no al ref original.
      Object.values(current.propValues ?? {}).forEach(add);
      // Overrides pueden introducir referencias anidadas; conservar también referencias hoy inexistentes.
      Object.values(current.overrides ?? {}).forEach(overrides);
    }
    if (current.children) stack.push(...current.children);
  }
  return refs;
}

/** Devuelve un árbol vigente, no un documento viejo con apariencia de snapshot actual. */
export function createInstanceExpansionSelector(node: JavNode): (state: { doc: JavDocument | null }) => JavNode | null {
  let previous: JavDocument | null | undefined;
  let refs: ReturnType<typeof dependencies> | undefined;
  let expanded: JavNode | null = null;
  return ({ doc }) => {
    if (doc === previous) return expanded;
    previous = doc;
    if (!doc) { refs = undefined; expanded = null; return null; }
    const index = componentIndex(doc);
    if (refs && [...refs].every(([id, old]) => {
      const now = index.get(id);
      return now?.node === old?.node && now?.props === old?.props;
    })) return expanded;
    expanded = expandInstance(doc, node, 0, { component: (id) => locateInEditor(doc, id)?.node });
    refs = dependencies(node, index);
    return expanded;
  };
}
