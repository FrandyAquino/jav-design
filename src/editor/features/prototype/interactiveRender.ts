import { interactiveVariant, type Interaction } from '../../../core/model/interactiveStates.ts';
import { cloneDocumentData } from '../../../core/model/clone.ts';
import { layerPath, setOfVariant } from '../../../core/model/componentVariants.ts';
import { translateInstance } from '../../../core/operations/instanceOps.ts';
import { expandInstance } from '../../../core/render/resolve.ts';
import { locate, walk } from '../../../core/model/tree.ts';
import type { JavDocument, JavNode } from '../../../core/model/types.ts';

/** Proyección local: reutiliza matching, vínculos, overrides, slots y presupuestos de expansión. */
export function interactiveFrame(doc: JavDocument, frame: JavNode, states: ReadonlyMap<string, Interaction>) {
  const interactive = new Set<string>();
  const sourceIds = new Map<string,string>();
  function render(node: JavNode): JavNode {
    if (node.type !== 'instance') return node.children ? { ...node, children: node.children.map(render) } : node;
    const paths = new Map<string,string>();
    const result = expandInstance(doc, node, 0, {
      prepare(inst, path) {
        const set = inst.ref ? setOfVariant(doc, inst.ref) : null;
        if (set?.variantSet?.states && Object.keys(set.variantSet.states).length) interactive.add(path);
        const chosen = inst.ref && interactiveVariant(doc, inst.ref, states.get(path) ?? {});
        if (!chosen || chosen.id === inst.ref) return inst;
        const from = locate(doc, inst.ref!)!.node, to = locate(doc, chosen.id)!.node;
        const t = translateInstance(inst, from, to);
        return { ...inst, ref: to.id, overrides: t.overrides, children: inst.children?.map(c => ({ ...c, slotOf: t.slotOf.get(c.id) ?? c.slotOf })) };
      },
      expanded(_inst, root, path) { paths.set(root.id, path); },
    });
    if (!result) return node;
    const expanded = cloneDocumentData(result);
    // Caminos semánticos: cambiar ids de la variante fuente conserva la raíz enfocada de cada instancia.
    const ids = new Map<string,string>();
    function stable(root: JavNode, path: string) {
      ids.set(root.id, path);
      walk(root.children ?? [], child => {
        const nested = paths.get(child.id);
        if (nested) { stable(child, nested); return false; }
        ids.set(child.id, `${path}/${layerPath(root, child.id) ?? child.id}`);
      });
    }
    stable(expanded,node.id);
    walk([expanded], n=>{
      const next = ids.get(n.id) ?? n.id;
      // El contenido real de slots conserva sus enlaces aunque use un camino efímero al pintar.
      if (next !== n.id && locate(doc,n.id)) sourceIds.set(next,n.id);
      n.id=next;
    });
    // El renderer coloca slots tras expandir. Sus instancias también necesitan la proyección efímera.
    const remaining = (n: JavNode): JavNode => n.children ? { ...n, children: n.children.map(c => c.type === 'instance' ? render(c) : remaining(c)) } : n;
    return remaining(expanded);
  }
  return { node: render(frame), interactive, sourceIds };
}
