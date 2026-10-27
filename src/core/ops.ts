import { newId } from "./id.ts";
import { JavValidationError, parseNodeInput, parseUpdateProps, type NodeInput } from "./schema.ts";
import { collectIds, isDescendant, locate } from "./tree.ts";
import type { JavDocument, JavNode } from "./types.ts";

/**
 * Operaciones de diseño. Un id que empieza por `@` apunta a un alias creado
 * con `as` en una operación anterior del mismo lote.
 */
export type Op =
  | { op: "insert"; parent?: string | null; index?: number; node: unknown; as?: string }
  | { op: "update"; id: string; props: unknown }
  | { op: "replace"; id: string; node: unknown; as?: string }
  | { op: "delete"; id: string }
  | { op: "move"; id: string; parent?: string | null; index?: number }
  | { op: "duplicate"; id: string; parent?: string | null; index?: number; props?: unknown; as?: string };

export interface BatchResult {
  doc: JavDocument;
  bindings: Record<string, string>;
  changed: string[];
  warnings: string[];
}

export const MAX_OPS_PER_BATCH = 40;

export class JavOpError extends Error {
  constructor(
    public opIndex: number,
    message: string,
  ) {
    super(`op[${opIndex}]: ${message}`);
  }
}

export function applyOps(source: JavDocument, ops: Op[]): BatchResult {
  if (!Array.isArray(ops) || ops.length === 0) throw new JavValidationError("ops debe ser un arreglo no vacío");
  if (ops.length > MAX_OPS_PER_BATCH) {
    throw new JavValidationError(`máximo ${MAX_OPS_PER_BATCH} operaciones por lote; divide el trabajo`);
  }
  const doc = structuredClone(source);
  const taken = collectIds(doc);
  const bindings: Record<string, string> = {};
  const changed = new Set<string>();
  const warnings: string[] = [];

  const ctx: Ctx = { taken, bindings, changed, warnings, refs: [], opIndex: 0 };
  ops.forEach((op, i) => {
    ctx.opIndex = i;
    try {
      applyOne(doc, op, ctx);
    } catch (err) {
      if (err instanceof JavOpError) throw err;
      throw new JavOpError(i, err instanceof Error ? err.message : String(err));
    }
  });
  // Las referencias se validan al final: un mismo insert puede traer el componente y sus instancias.
  for (const { ref: id, opIndex } of ctx.refs) {
    const comp = locate(doc, id)?.node;
    if (!comp) throw new JavOpError(opIndex, `componente "${id}" no existe`);
    if (!comp.reusable) throw new JavOpError(opIndex, `"${id}" no es un componente (reusable: true)`);
  }

  doc.meta.updatedAt = new Date().toISOString();
  return { doc, bindings, changed: [...changed], warnings };
}

interface Ctx {
  taken: Set<string>;
  bindings: Record<string, string>;
  changed: Set<string>;
  warnings: string[];
  refs: { ref: string; opIndex: number }[];
  opIndex: number;
}

function ref(ctx: Ctx, id: string): string {
  if (!id.startsWith("@")) return id;
  const bound = ctx.bindings[id.slice(1)];
  if (!bound) throw new Error(`alias "${id}" no definido en este lote`);
  return bound;
}

function containerOf(doc: JavDocument, ctx: Ctx, parent: string | null | undefined): { list: JavNode[]; node: JavNode | null } {
  if (parent === undefined || parent === null || parent === "root") {
    return { list: doc.children, node: null };
  }
  const found = locate(doc, ref(ctx, parent));
  if (!found) throw new Error(`padre "${parent}" no existe`);
  if (found.node.type !== "frame") throw new Error(`"${parent}" es ${found.node.type}; solo los frames contienen hijos`);
  found.node.children ??= [];
  return { list: found.node.children, node: found.node };
}

function materialize(doc: JavDocument, ctx: Ctx, input: NodeInput): JavNode {
  const { as, children, id: wanted, ...props } = input;
  let id: string;
  if (wanted) {
    if (ctx.taken.has(wanted)) throw new Error(`el id "${wanted}" ya existe`);
    ctx.taken.add(wanted);
    id = wanted;
  } else {
    id = newId(ctx.taken);
  }
  if (as) ctx.bindings[as] = id;
  const node: JavNode = { id, ...props };
  if (node.type === "instance") {
    node.ref = ref(ctx, node.ref!);
    ctx.refs.push({ ref: node.ref, opIndex: ctx.opIndex });
  }
  if (children) node.children = children.map((c) => materialize(doc, ctx, c));
  else if (node.type === "frame") node.children = [];
  ctx.changed.add(id);
  return node;
}

function insertAt(list: JavNode[], node: JavNode, index: number | undefined) {
  const at = index === undefined || index < 0 || index > list.length ? list.length : index;
  list.splice(at, 0, node);
}

function cloneWithNewIds(node: JavNode, ctx: Ctx): JavNode {
  const copy: JavNode = { ...node, id: newId(ctx.taken) };
  if (node.children) copy.children = node.children.map((c) => cloneWithNewIds(c, ctx));
  return copy;
}

function applyProps(target: object, props: Record<string, unknown>) {
  const record = target as Record<string, unknown>;
  for (const [k, v] of Object.entries(props)) {
    if (v === null) delete record[k];
    else record[k] = v;
  }
}

function applyOne(doc: JavDocument, op: Op, ctx: Ctx) {
  switch (op.op) {
    case "insert": {
      const input = parseNodeInput(op.node);
      if (op.as) input.as = op.as;
      const { list } = containerOf(doc, ctx, op.parent);
      insertAt(list, materialize(doc, ctx, input), op.index);
      return;
    }
    case "update": {
      const id = ref(ctx, op.id);
      const props = parseUpdateProps(op.props);
      const found = locate(doc, id);
      if (found) {
        applyProps(found.node, props);
        ctx.changed.add(id);
        return;
      }
      // `instancia/hijo` → override dentro de la instancia.
      const slash = id.indexOf("/");
      if (slash > 0) {
        const inst = locate(doc, id.slice(0, slash))?.node;
        if (inst?.type === "instance") {
          const key = id.slice(slash + 1);
          inst.overrides ??= {};
          const current = (inst.overrides[key] ??= {});
          applyProps(current, props);
          if (Object.keys(current).length === 0) delete inst.overrides[key];
          ctx.changed.add(inst.id);
          return;
        }
      }
      throw new Error(`nodo "${op.id}" no existe`);
    }
    case "replace": {
      const id = ref(ctx, op.id);
      const found = locate(doc, id);
      if (!found) throw new Error(`nodo "${op.id}" no existe`);
      const input = parseNodeInput(op.node);
      if (op.as) input.as = op.as;
      ctx.taken.delete(id);
      input.id ??= id;
      found.siblings[found.index] = materialize(doc, ctx, input);
      return;
    }
    case "delete": {
      const id = ref(ctx, op.id);
      const found = locate(doc, id);
      if (!found) throw new Error(`nodo "${op.id}" no existe`);
      if (found.node.reusable) ctx.warnings.push(`se borró el componente "${found.node.name ?? id}"; sus instancias quedan vacías`);
      found.siblings.splice(found.index, 1);
      ctx.changed.add(found.parent?.id ?? id);
      return;
    }
    case "move": {
      const id = ref(ctx, op.id);
      const found = locate(doc, id);
      if (!found) throw new Error(`nodo "${op.id}" no existe`);
      const parentId = op.parent ? ref(ctx, op.parent) : null;
      if (parentId && (parentId === id || isDescendant(found.node, parentId))) {
        throw new Error("no se puede mover un nodo dentro de sí mismo");
      }
      found.siblings.splice(found.index, 1);
      const { list } = containerOf(doc, ctx, parentId);
      insertAt(list, found.node, op.index);
      ctx.changed.add(id);
      return;
    }
    case "duplicate": {
      const id = ref(ctx, op.id);
      const found = locate(doc, id);
      if (!found) throw new Error(`nodo "${op.id}" no existe`);
      const copy = cloneWithNewIds(found.node, ctx);
      delete copy.reusable;
      if (op.props) applyProps(copy, parseUpdateProps(op.props));
      if (op.as) ctx.bindings[op.as] = copy.id;
      if (op.parent === undefined) insertAt(found.siblings, copy, op.index ?? found.index + 1);
      else insertAt(containerOf(doc, ctx, op.parent).list, copy, op.index);
      ctx.changed.add(copy.id);
      return;
    }
    default:
      throw new Error(`operación desconocida "${(op as { op: string }).op}"; usa insert, update, replace, delete, move o duplicate`);
  }
}
