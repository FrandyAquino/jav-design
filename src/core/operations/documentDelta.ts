import { sameGuides } from "../model/canvasGuides.ts";
import type { JavDocument, JavNode, JavPage, NodeType, PageGuide } from "../model/types.ts";

/** Transport patches describe authoritative document data, not commands to replay.
 * Child order is an ID list, so moving/inserting nodes never retransmits sibling images.
 */
export type ValueChange = { path: string[]; value: unknown } | { path: string[]; remove: true };
export interface DocumentDelta {
  root: ValueChange[];
  nodes: { id: string; changes: ValueChange[] }[];
  removed: string[];
}
type RecordValue = Record<string, unknown>;
interface IndexedDocument {
  root: RecordValue;
  nodes: Map<string, RecordValue>;
  originals: Map<string, JavNode>;
}
const object = (v: unknown): v is RecordValue => v !== null && typeof v === "object" && !Array.isArray(v);

function index(doc: JavDocument): IndexedDocument {
  const nodes = new Map<string, RecordValue>();
  const originals = new Map<string, JavNode>();
  const visit = (node: JavNode) => {
    if (nodes.has(node.id)) throw new Error("id de nodo duplicado");
    const { children, ...props } = node;
    nodes.set(node.id, { ...props, ...(children ? { children: children.map((c) => c.id) } : {}) });
    originals.set(node.id, node);
    children?.forEach(visit);
  };
  for (const page of doc.pages) page.children.forEach(visit);
  return { root: { ...doc, pages: doc.pages.map((p) => ({ ...p, children: p.children.map((n) => n.id) })) }, nodes, originals };
}

function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => equal(v, b[i]));
  if (!object(a) || !object(b)) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => equal(Object.hasOwn(a, key) ? a[key] : undefined, Object.hasOwn(b, key) ? b[key] : undefined));
}

function diff(a: unknown, b: unknown, path: string[], changes: ValueChange[]) {
  if (a === b) return;
  if (object(a) && object(b)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      diff(Object.hasOwn(a, key) ? a[key] : undefined, Object.hasOwn(b, key) ? b[key] : undefined, [...path, key], changes);
    }
  } else if (!equal(a, b)) {
    changes.push(b === undefined ? { path, remove: true } : { path, value: b });
  }
}

export function createDocumentDelta(before: JavDocument, after: JavDocument): DocumentDelta {
  const prev = index(before);
  const next = index(after);
  const delta: DocumentDelta = { root: [], nodes: [], removed: [] };
  diff(prev.root, next.root, [], delta.root);
  for (const [id, node] of next.nodes) {
    const changes: ValueChange[] = [];
    diff(prev.nodes.get(id), node, [], changes);
    if (changes.length) delta.nodes.push({ id, changes });
  }
  for (const id of prev.nodes.keys()) if (!next.nodes.has(id)) delta.removed.push(id);
  return delta;
}

const forbidden = new Set(["__proto__", "prototype", "constructor"]);
// Un registro por tipo (no una lista): añadir un NodeType sin listarlo aquí no compila.
const NODE_TYPE_KEYS: Record<NodeType, true> = {
  table: true,
  frame: true, group: true, rect: true, ellipse: true, text: true, image: true, icon: true, instance: true,
  path: true, polygon: true, star: true,
};
const nodeTypes: ReadonlySet<string> = new Set(Object.keys(NODE_TYPE_KEYS));
function change(value: unknown, update: ValueChange, depth = 0): unknown {
  if (!Array.isArray(update.path) || update.path.some((key) => typeof key !== "string" || forbidden.has(key))) throw new Error("ruta de cambio inválida");
  if (depth === update.path.length) return "remove" in update ? undefined : update.value;
  if (!object(value)) throw new Error("destino de cambio inválido");
  const key = update.path[depth]!;
  const result = { ...value };
  const child = change(Object.hasOwn(value, key) ? value[key] : undefined, update, depth + 1);
  if (child === undefined) delete result[key];
  else result[key] = child;
  return result;
}

function patch(value: unknown, changes: ValueChange[]): RecordValue {
  for (const update of changes) value = change(value, update);
  if (!object(value)) throw new Error("registro de documento inválido");
  return value;
}

/** Atomic immutable application: untouched subtrees keep their renderer object identity.
 * Invalid paths/graphs throw, allowing the client to request an authoritative snapshot.
 */
export function applyDocumentDelta(source: JavDocument, delta: DocumentDelta): JavDocument {
  const prev = index(source);
  const nodes = new Map(prev.nodes);
  const root = patch(prev.root, delta.root);
  for (const id of delta.removed) {
    if (!nodes.delete(id)) throw new Error("nodo eliminado desconocido");
  }
  for (const entry of delta.nodes) nodes.set(entry.id, patch(nodes.get(entry.id), entry.changes));
  const visited = new Set<string>();
  const childrenOf = (ids: unknown): JavNode[] => {
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) throw new Error("lista de nodos inválida");
    return ids.map(build);
  };
  const build = (id: string): JavNode => {
    const record = nodes.get(id);
    if (!record || record.id !== id || typeof record.type !== "string" || !nodeTypes.has(record.type) || visited.has(id)) throw new Error("árbol de documento inválido");
    visited.add(id);
    const old = prev.originals.get(id);
    const children = record.children === undefined ? undefined : childrenOf(record.children);
    const sameChildren = children === undefined ? old?.children === undefined :
      old?.children?.length === children.length && children.every((n, i) => n === old.children![i]);
    if (old && record === prev.nodes.get(id) && sameChildren) return old;
    const { children: _, ...props } = record;
    return { ...props, ...(children ? { children: sameChildren ? old!.children : children } : {}) } as unknown as JavNode;
  };
  if (!Array.isArray(root.pages) || root.pages.length === 0) throw new Error("documento incremental inválido");
  // Las páginas sin cambios conservan su identidad (el lienzo no se vuelve a pintar).
  const pages = root.pages.map((record: unknown): JavPage => {
    if (!object(record) || typeof record.id !== "string" || typeof record.name !== "string") throw new Error("página inválida");
    const children = childrenOf(record.children);
    const old = source.pages.find((p) => p.id === record.id);
    const sameChildren = old?.children.length === children.length && children.every((n, i) => n === old.children[i]);
    if (old && old.name === record.name && old.background === record.background && sameGuides(old.guides, record.guides as PageGuide[] | undefined) && sameChildren) return old;
    return { ...record, children: sameChildren ? old!.children : children } as unknown as JavPage;
  });
  if (visited.size !== nodes.size || root.format !== "jav" || root.version !== 2 || typeof root.name !== "string" ||
    !object(root.variables) || !object(root.meta) || (root.themes !== undefined && !Array.isArray(root.themes)) ||
    (root.fonts !== undefined && !object(root.fonts))) throw new Error("documento incremental inválido");
  return { ...root, pages } as unknown as JavDocument;
}
