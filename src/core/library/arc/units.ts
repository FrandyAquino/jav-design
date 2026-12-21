import { branchEqual } from "../../branches/merge.ts";
import { walk } from "../../model/tree.ts";
import type { JavNode } from "../../model/types.ts";
import { KITS, kitSections } from "../kits.ts";

const originals = new Map<string, JavNode>();

// Al insertar, applyOps materializa children: [] en los frames vacíos. La plantilla puede omitirlo.
function sameSubtree(node: JavNode, original: JavNode): boolean {
  const { children = [], ...props } = node;
  const { children: expected = [], ...base } = original;
  return children.length === expected.length && branchEqual(props, base)
    && children.every((child, index) => sameSubtree(child, expected[index]!));
}

/** Solo las copias íntegras del catálogo tienen su propio presupuesto. Un id o un nombre no acreditan el contenido. */
export function isOriginalArcUnit(node: JavNode): boolean {
  if (!node.id.startsWith("arc-")) return false;
  if (!originals.size) {
    walk(kitSections(KITS.arc!).map(section => section.kit), root => {
      if (!root.reusable) return;
      originals.set(root.id, root);
      return false;
    });
  }
  const original = originals.get(node.id);
  // Al publicar, cada unidad pasa a ser raíz en las coordenadas de su página.
  return !!original && (node === original || sameSubtree(node, { ...original, x: node.x, y: node.y }));
}
