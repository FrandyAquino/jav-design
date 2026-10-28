import { countNodes, labelOf, type NodeLabel, type OpEntry } from "./batchReport.ts";
import { cloneDocumentData } from "./clone.ts";
import { FALLBACK_ICON, iconWarning } from "./icons.ts";
import { newId } from "./id.ts";
import { JavValidationError, parseNodeInput, parseUpdateProps, reservedKeyMessage, reservedSegment, type NodeInput } from "./schema.ts";
import { collectIds, isDescendant, locate, walk } from "./tree.ts";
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
  | { op: "duplicate"; id: string; parent?: string | null; index?: number; props?: unknown; overrides?: unknown; as?: string }
  | { op: "repeat"; id: string; parent?: string | null; index?: number; items: unknown };

export interface BatchResult {
  doc: JavDocument;
  bindings: Record<string, string>;
  changed: string[];
  warnings: string[];
  /** Qué hizo cada op, para `describeBatch` (batchReport.ts). */
  entries: OpEntry[];
}

export const MAX_OPS_PER_BATCH = 40;
/** Copias máximas por op `repeat`. */
export const MAX_REPEAT = 20;
/** Nodos máximos que puede crear un lote (insert, replace, duplicate y repeat, descendientes incluidos). */
export const MAX_CREATED_PER_BATCH = 2000;

const OVERRIDE_KEY = /^[\p{L}\p{N}_ ./@-]+$/u;

export class JavOpError extends Error {
  constructor(
    public opIndex: number,
    message: string,
  ) {
    super(`op[${opIndex}]: ${message}`);
  }
}

/** Límite global del lote: no lleva prefijo `op[n]`. */
class BatchLimitError extends JavValidationError {}

export function applyOps(source: JavDocument, ops: Op[]): BatchResult {
  if (!Array.isArray(ops) || ops.length === 0) throw new JavValidationError("ops debe ser un arreglo no vacío");
  if (ops.length > MAX_OPS_PER_BATCH) {
    throw new JavValidationError(`máximo ${MAX_OPS_PER_BATCH} operaciones por lote; divide el trabajo`);
  }
  const doc = cloneDocumentData(source);
  const ctx: Ctx = {
    taken: collectIds(doc),
    bindings: {},
    changed: new Set(),
    warnings: [],
    warnedIcons: new Set(),
    refs: [],
    entries: [],
    created: 0,
    opIndex: 0,
  };
  ops.forEach((op, i) => {
    ctx.opIndex = i;
    try {
      applyOne(doc, op, ctx);
    } catch (err) {
      if (err instanceof JavOpError || err instanceof BatchLimitError) throw err;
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
  return { doc, bindings: ctx.bindings, changed: [...ctx.changed], warnings: ctx.warnings, entries: ctx.entries };
}

interface Ctx {
  taken: Set<string>;
  bindings: Record<string, string>;
  changed: Set<string>;
  warnings: string[];
  /** Iconos ya avisados en este lote (un aviso por nombre). */
  warnedIcons: Set<string>;
  refs: { ref: string; opIndex: number }[];
  entries: OpEntry[];
  /** Nodos creados en el lote, para MAX_CREATED_PER_BATCH. */
  created: number;
  opIndex: number;
}

/** Rechaza `__proto__`, `constructor` y `prototype` como id, alias o clave (también como segmento). */
function assertSafeKey(key: string) {
  if (reservedSegment(key) !== undefined) throw new Error(reservedKeyMessage(key));
}

function bind(ctx: Ctx, alias: string, id: string) {
  assertSafeKey(alias);
  ctx.bindings[alias] = id;
}

function ref(ctx: Ctx, id: string): string {
  if (!id.startsWith("@")) {
    assertSafeKey(id);
    return id;
  }
  const alias = id.slice(1);
  assertSafeKey(alias);
  const bound = Object.hasOwn(ctx.bindings, alias) ? ctx.bindings[alias] : undefined;
  if (!bound) throw new Error(`alias "${id}" no definido en este lote`);
  return bound;
}

function countCreated(ctx: Ctx) {
  ctx.created++;
  if (ctx.created > MAX_CREATED_PER_BATCH) {
    throw new BatchLimitError(`el lote crea más de ${MAX_CREATED_PER_BATCH} nodos; divídelo en varios`);
  }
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

// ---------- Avisos de iconos ----------

function warnIcon(ctx: Ctx, name: unknown) {
  // `$variable`: se resuelve al renderizar; no se puede comprobar aquí.
  if (typeof name !== "string" || name.startsWith("$") || ctx.warnedIcons.has(name)) return;
  const text = name.trim()
    ? iconWarning(name)
    : `icono vacío; se verá como ${FALLBACK_ICON}. Usa un nombre de Lucide como "arrow-right".`;
  if (!text) return;
  ctx.warnedIcons.add(name);
  ctx.warnings.push(`op[${ctx.opIndex}] · ${text}`);
}

/** Revisa `icon` de un parche de props y de sus `overrides` de instancia. */
function checkPatchIcons(ctx: Ctx, patch: Record<string, unknown> | undefined) {
  if (!patch) return;
  warnIcon(ctx, patch.icon);
  const overrides = patch.overrides;
  if (overrides && typeof overrides === "object") {
    for (const sub of Object.values(overrides as Record<string, Record<string, unknown> | null>)) {
      if (sub && typeof sub === "object") warnIcon(ctx, sub.icon);
    }
  }
}

function checkInputIcons(ctx: Ctx, input: NodeInput) {
  checkPatchIcons(ctx, input as unknown as Record<string, unknown>);
  for (const c of input.children ?? []) checkInputIcons(ctx, c);
}

// ---------- Creación y clonación ----------

function materialize(doc: JavDocument, ctx: Ctx, input: NodeInput): JavNode {
  countCreated(ctx);
  const { as, children, id: wanted, ...props } = input;
  let id: string;
  if (wanted) {
    if (ctx.taken.has(wanted)) throw new Error(`el id "${wanted}" ya existe`);
    ctx.taken.add(wanted);
    id = wanted;
  } else {
    id = newId(ctx.taken);
  }
  if (as) bind(ctx, as, id);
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

/** Copia profunda con ids nuevos; `map` recibe id original → id de la copia. */
function cloneWithNewIds(node: JavNode, ctx: Ctx, map: Map<string, string>): JavNode {
  const copy = cloneDocumentData(node);
  const renew = (n: JavNode) => {
    countCreated(ctx);
    const fresh = newId(ctx.taken);
    map.set(n.id, fresh);
    n.id = fresh;
    for (const c of n.children ?? []) renew(c);
  };
  renew(copy);
  return copy;
}

function applyProps(target: object, props: Record<string, unknown>) {
  const record = target as Record<string, unknown>;
  for (const [k, v] of Object.entries(props)) {
    assertSafeKey(k);
    if (v === null) delete record[k];
    else record[k] = v;
  }
}

/**
 * Aplica `patch` al override de `child` dentro de una instancia. Lee y crea la entrada como propiedad
 * propia (nunca la heredada de Object.prototype) y borra lo que quede vacío.
 */
function patchOverride(inst: JavNode, child: string, patch: Record<string, unknown>) {
  assertSafeKey(child);
  const overrides = (inst.overrides ??= {});
  let current = Object.hasOwn(overrides, child) ? overrides[child] : undefined;
  if (!current || typeof current !== "object") {
    current = {};
    Object.defineProperty(overrides, child, { value: current, enumerable: true, writable: true, configurable: true });
  }
  applyProps(current, patch);
  if (Object.keys(current).length === 0) delete overrides[child];
  if (Object.keys(overrides).length === 0) delete inst.overrides;
}

function countSubtree(node: JavNode): number {
  let n = 1;
  for (const c of node.children ?? []) n += countSubtree(c);
  return n;
}

// ---------- Overrides de duplicate / repeat ----------

/** Destino de una clave de overrides dentro del original: un descendiente o `instancia/hijo`. */
type OverrideTarget = { kind: "node"; id: string } | { kind: "instance"; inst: string; child: string };

function resolveOverrideKey(ctx: Ctx, original: JavNode, key: string): OverrideTarget {
  const rootError = () => new Error("overrides cambia descendientes; para la raíz usa props");
  const notFound = () =>
    new Error(`${JSON.stringify(key)} no es un descendiente de ${JSON.stringify(original.id)}; usa el id, el nombre o un @alias de un hijo`);
  if (key.length < 1 || key.length > 80 || !OVERRIDE_KEY.test(key)) {
    throw new Error(`clave de overrides ${JSON.stringify(key)} inválida: usa el id, el nombre o un @alias de un hijo (1 a 80 caracteres)`);
  }
  assertSafeKey(key);
  // 1 · @alias del lote
  if (key.startsWith("@")) {
    const id = ref(ctx, key);
    if (id === original.id) throw rootError();
    if (isDescendant(original, id)) return { kind: "node", id };
    throw notFound();
  }
  // 2 · id de un descendiente
  if (key === original.id) throw rootError();
  if (isDescendant(original, key)) return { kind: "node", id: key };
  // 3 · name único dentro del original
  const named: JavNode[] = [];
  walk(original.children ?? [], (n) => {
    if (n.name === key) named.push(n);
  });
  if (named.length === 1) return { kind: "node", id: named[0].id };
  if (named.length > 1) {
    throw new Error(`${JSON.stringify(key)} aparece ${named.length} veces dentro de ${JSON.stringify(original.id)}; usa el id del hijo`);
  }
  // 4 · `instancia/hijo` sobre una instancia descendiente
  const slash = key.indexOf("/");
  if (slash > 0) {
    const head = key.slice(0, slash);
    const child = key.slice(slash + 1);
    const instId = head.startsWith("@") ? ref(ctx, head) : head;
    if (instId === original.id) throw rootError();
    let inst: JavNode | undefined;
    walk(original.children ?? [], (n) => {
      if (n.id === instId || (!head.startsWith("@") && n.name === head)) inst ??= n;
    });
    if (inst?.type === "instance" && child) return { kind: "instance", inst: inst.id, child };
  }
  if (original.name === key) throw rootError();
  throw notFound();
}

interface CopySpec {
  as?: string;
  props?: unknown;
  overrides?: unknown;
}

/**
 * Clona `original`, aplica props a la raíz y overrides a sus descendientes y registra los alias
 * `as` y `as.clave`. `where` prefija los errores de validación (p. ej. `items[1].`).
 */
function makeCopy(doc: JavDocument, ctx: Ctx, original: JavNode, spec: CopySpec, where: string): { copy: JavNode; keys: string[] } {
  const props = spec.props === undefined ? undefined : parseUpdateProps(spec.props, `${where}props`);
  if (spec.overrides !== undefined && (spec.overrides === null || typeof spec.overrides !== "object" || Array.isArray(spec.overrides))) {
    throw new Error(`${where}overrides debe ser un objeto { clave: { props } }`);
  }
  const overrides = (spec.overrides ?? {}) as Record<string, unknown>;
  // Validar y resolver antes de clonar: los errores no consumen ids ni cuentan nodos.
  const patches = Object.entries(overrides).map(([key, raw]) => {
    const target = resolveOverrideKey(ctx, original, key);
    const patch = parseUpdateProps(raw, `${where}overrides.${key}`);
    if (target.kind === "instance" && "overrides" in patch) {
      throw new Error(`${where}overrides.${key}: un hijo de instancia no admite overrides anidados`);
    }
    return { key, target, patch };
  });

  const map = new Map<string, string>();
  const copy = cloneWithNewIds(original, ctx, map);
  delete copy.reusable;
  if (props) {
    checkPatchIcons(ctx, props);
    applyProps(copy, props);
  }
  if (spec.as) bind(ctx, spec.as, copy.id);
  for (const { key, target, patch } of patches) {
    checkPatchIcons(ctx, patch);
    let bound: string;
    if (target.kind === "node") {
      const copyId = map.get(target.id)!;
      const node = findIn(copy, copyId)!;
      applyProps(node, patch);
      bound = copyId;
    } else {
      const instId = map.get(target.inst)!;
      patchOverride(findIn(copy, instId)!, target.child, patch);
      bound = `${instId}/${target.child}`;
    }
    if (spec.as) bind(ctx, `${spec.as}.${key.startsWith("@") ? key.slice(1) : key}`, bound);
  }
  walk([copy], (n) => {
    ctx.changed.add(n.id);
  });
  return { copy, keys: patches.map((p) => p.key) };
}

function findIn(root: JavNode, id: string): JavNode | undefined {
  let hit: JavNode | undefined;
  walk([root], (n) => {
    if (n.id === id) hit = n;
    return hit ? false : undefined;
  });
  return hit;
}

const REPEAT_ITEM_KEYS = new Set(["as", "props", "overrides"]);

function parseRepeatItems(raw: unknown): CopySpec[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_REPEAT) {
    throw new Error(`repeat necesita "items" con entre 1 y ${MAX_REPEAT} copias`);
  }
  return raw.map((item, i) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`items[${i}] debe ser un objeto { as?, props?, overrides? }`);
    }
    const extra = Object.keys(item).filter((k) => !REPEAT_ITEM_KEYS.has(k));
    if (extra.length) throw new Error(`items[${i}]: claves no permitidas ${extra.map((k) => JSON.stringify(k)).join(", ")}; usa as, props u overrides`);
    const spec = item as CopySpec;
    if (spec.as !== undefined && (typeof spec.as !== "string" || !spec.as)) throw new Error(`items[${i}].as debe ser un texto`);
    return spec;
  });
}

// ---------- Ops ----------

function label(doc: JavDocument, node: JavNode | null): NodeLabel | null {
  return node ? labelOf(node, doc) : null;
}

function applyOne(doc: JavDocument, op: Op, ctx: Ctx) {
  const index = ctx.opIndex;
  switch (op.op) {
    case "insert": {
      const input = parseNodeInput(op.node);
      if (op.as) input.as = op.as;
      checkInputIcons(ctx, input);
      const { list, node: parent } = containerOf(doc, ctx, op.parent);
      const node = materialize(doc, ctx, input);
      insertAt(list, node, op.index);
      ctx.entries.push({ index, op: "insert", parent: label(doc, parent), created: [node.id], nodes: countNodes(node) });
      return;
    }
    case "update": {
      const id = ref(ctx, op.id);
      const props = parseUpdateProps(op.props);
      checkPatchIcons(ctx, props);
      const keys = Object.keys(props);
      const found = locate(doc, id);
      if (found) {
        applyProps(found.node, props);
        ctx.changed.add(id);
        ctx.entries.push({ index, op: "update", target: labelOf(found.node, doc), keys });
        return;
      }
      // `instancia/hijo` → override dentro de la instancia.
      const slash = id.indexOf("/");
      if (slash > 0) {
        const inst = locate(doc, id.slice(0, slash))?.node;
        if (inst?.type === "instance") {
          const key = id.slice(slash + 1);
          patchOverride(inst, key, props);
          ctx.changed.add(inst.id);
          ctx.entries.push({ index, op: "update", target: labelOf(inst, doc), keys, child: key });
          return;
        }
      }
      throw new Error(`nodo "${op.id}" no existe`);
    }
    case "replace": {
      const id = ref(ctx, op.id);
      const found = locate(doc, id);
      if (!found) throw new Error(`nodo "${op.id}" no existe`);
      const previous = labelOf(found.node, doc);
      const input = parseNodeInput(op.node);
      if (op.as) input.as = op.as;
      checkInputIcons(ctx, input);
      // Los ids del subárbol anterior quedan libres para el nuevo.
      walk([found.node], (n) => {
        ctx.taken.delete(n.id);
      });
      input.id ??= id;
      const node = materialize(doc, ctx, input);
      found.siblings[found.index] = node;
      ctx.entries.push({ index, op: "replace", target: previous, parent: label(doc, found.parent), created: [node.id], nodes: countNodes(node) });
      return;
    }
    case "delete": {
      const id = ref(ctx, op.id);
      const found = locate(doc, id);
      if (!found) throw new Error(`nodo "${op.id}" no existe`);
      if (found.node.reusable) ctx.warnings.push(`se borró el componente "${found.node.name ?? id}"; sus instancias quedan vacías`);
      const target = labelOf(found.node, doc);
      const removed = countSubtree(found.node);
      found.siblings.splice(found.index, 1);
      ctx.changed.add(found.parent?.id ?? id);
      ctx.entries.push({ index, op: "delete", target, parent: label(doc, found.parent), removed });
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
      const { list, node: parent } = containerOf(doc, ctx, parentId);
      insertAt(list, found.node, op.index);
      ctx.changed.add(id);
      ctx.entries.push({ index, op: "move", target: labelOf(found.node, doc), parent: label(doc, parent) });
      return;
    }
    case "duplicate": {
      const id = ref(ctx, op.id);
      const found = locate(doc, id);
      if (!found) throw new Error(`nodo "${op.id}" no existe`);
      const { copy, keys } = makeCopy(doc, ctx, found.node, { as: op.as, props: op.props ?? undefined, overrides: op.overrides }, "");
      let parent: JavNode | null;
      if (op.parent === undefined) {
        insertAt(found.siblings, copy, op.index ?? found.index + 1);
        parent = found.parent;
      } else {
        const container = containerOf(doc, ctx, op.parent);
        insertAt(container.list, copy, op.index);
        parent = container.node;
      }
      ctx.entries.push({ index, op: "duplicate", target: labelOf(found.node, doc), parent: label(doc, parent), created: [copy.id], nodes: countNodes(copy), ...(keys.length ? { keys } : {}) });
      return;
    }
    case "repeat": {
      const id = ref(ctx, op.id);
      const found = locate(doc, id);
      if (!found) throw new Error(`nodo "${op.id}" no existe`);
      const items = parseRepeatItems(op.items);
      // Se clona desde una instantánea: si el destino está dentro del original, las copias ya
      // insertadas no deben aparecer en las siguientes (quedarían anidadas). Igual que duplicate.
      const snapshot = cloneDocumentData(found.node);
      // Contenedor y posición inicial; las copias quedan consecutivas en el orden de items.
      let list: JavNode[];
      let parent: JavNode | null;
      let at: number;
      if (op.parent === undefined) {
        list = found.siblings;
        parent = found.parent;
        at = op.index ?? found.index + 1;
      } else {
        const container = containerOf(doc, ctx, op.parent);
        list = container.list;
        parent = container.node;
        at = op.index ?? list.length;
      }
      if (at < 0 || at > list.length) at = list.length;
      const created: string[] = [];
      const allKeys: string[] = [];
      let nodes = 0;
      items.forEach((item, i) => {
        const { copy, keys } = makeCopy(doc, ctx, snapshot, item, `items[${i}].`);
        list.splice(at + i, 0, copy);
        created.push(copy.id);
        nodes += countNodes(copy);
        for (const k of keys) if (!allKeys.includes(k)) allKeys.push(k);
      });
      ctx.entries.push({ index, op: "repeat", target: labelOf(found.node, doc), parent: label(doc, parent), created, nodes, ...(allKeys.length ? { keys: allKeys } : {}) });
      return;
    }
    default:
      throw new Error(
        `operación desconocida "${(op as { op: string }).op}"; usa insert, update, replace, delete, move, duplicate o repeat`,
      );
  }
}
