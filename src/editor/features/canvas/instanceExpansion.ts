import type { JavDocument, JavNode, NodeProps } from '../../../core/model/types.ts';
import { expandInstance } from '../../../core/render/resolve.ts';
import { locateInEditor } from '../../lib/documentLookup.ts';

interface Located { node: JavNode; props: JavNode['componentProps'] }
const indices = new WeakMap<JavDocument, ReadonlyMap<string, Located>>();

/** Solo snapshots inmutables del editor; nunca se usa dentro del documento mutable de applyOps. */
function componentIndex(doc: JavDocument): ReadonlyMap<string, Located> {
  const index = indices.get(doc);
  if (index) return index;
  const next = new Map<string, Located>();
  const visit = (nodes: readonly JavNode[], parent?: JavNode) => {
    for (const node of nodes) {
      next.set(node.id, { node, props: (parent?.variantSet ? parent : node).componentProps });
      if (node.children) visit(node.children, node);
    }
  };
  for (const page of doc.pages) visit(page.children);
  indices.set(doc, next);
  return next;
}

function dependencies(node: JavNode, index: ReadonlyMap<string, Located>) {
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
