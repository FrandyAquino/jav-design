import { isSafeColor } from "../model/safe.ts";
import type { JavDocument, JavNode, NodeProps } from "../model/types.ts";
import { locate, walk } from "../model/tree.ts";

/** Color que delata una variable inexistente en el canvas. */
export const MISSING_COLOR = "#ff2fd6";

export function resolveValue(doc: JavDocument, value: unknown): unknown {
  if (typeof value !== "string" || !value.startsWith("$")) return value;
  const name = value.slice(1);
  const variable = Object.hasOwn(doc.variables, name) ? doc.variables[name] : undefined;
  return variable ? variable.value : undefined;
}

export function resolveColor(doc: JavDocument, value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const v = resolveValue(doc, value);
  // Un color que no pasa la validación (documento manipulado) se muestra como "falta", nunca se inserta.
  // Una variable que apunta a otra (`$a` → `$b`) no se encadena: se trata como falta.
  return typeof v === "string" && isSafeColor(v) && !v.startsWith("$") ? v : MISSING_COLOR;
}

export function resolveNumber(doc: JavDocument, value: unknown, fallback = 0): number {
  const v = resolveValue(doc, value);
  if (typeof v === "number") return v;
  const n = typeof v === "string" ? Number.parseFloat(v) : Number.NaN;
  return Number.isFinite(n) ? n : fallback;
}

const INSTANCE_PROPS: (keyof NodeProps)[] = [
  "name", "x", "y", "width", "height", "visible", "locked", "opacity", "fill", "stroke", "radius",
  "shadow", "clip", "layout", "gap", "padding", "align", "justify", "wrap",
];

/**
 * Expande una instancia en un árbol concreto. Los ids internos quedan como
 * `instancia/idOriginal`, que es la forma de apuntar a un override.
 */
export function expandInstance(doc: JavDocument, inst: JavNode, depth = 0): JavNode | null {
  if (depth > 8 || !inst.ref) return null;
  const comp = locate(doc, inst.ref)?.node;
  if (!comp || !comp.reusable) return null;

  const prefix = inst.id;
  const cloneTree = (node: JavNode): JavNode => {
    const copy: JavNode = { ...node, id: `${prefix}/${node.id}` };
    if (node.children) copy.children = node.children.map(cloneTree);
    return copy;
  };
  const root = cloneTree(comp);
  root.id = inst.id;
  delete root.reusable;
  for (const key of INSTANCE_PROPS) {
    if (inst[key] !== undefined) (root as unknown as Record<string, unknown>)[key] = inst[key];
  }

  // Las instancias anidadas se expanden ya, para que los overrides alcancen cualquier nivel.
  const expandNested = (nodes: JavNode[] | undefined) => {
    if (!nodes) return;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.type === "instance") {
        const expanded = expandInstance(doc, { ...n }, depth + 1);
        if (expanded) nodes[i] = expanded;
      } else {
        expandNested(n.children);
      }
    }
  };
  expandNested(root.children);

  for (const [key, patch] of Object.entries(inst.overrides ?? {})) {
    const targetId = `${prefix}/${key}`;
    walk([root], (n) => {
      if (n.id === targetId) Object.assign(n, patch);
    });
  }
  return root;
}

/** Busca un nodo, incluidos los internos de instancias (`instancia/hijo`). */
export function findResolved(doc: JavDocument, id: string): JavNode | null {
  const direct = locate(doc, id)?.node;
  if (direct) return direct.type === "instance" ? (expandInstance(doc, direct) ?? direct) : direct;
  const [instId] = id.split("/");
  const inst = locate(doc, instId)?.node;
  if (!inst || inst.type !== "instance") return null;
  const expanded = expandInstance(doc, inst);
  if (!expanded) return null;
  let hit: JavNode | null = null;
  walk([expanded], (n) => {
    if (n.id === id) hit = n;
  });
  return hit;
}
