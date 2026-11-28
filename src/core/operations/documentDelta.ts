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

/** Nodos por id en orden de recorrido. Un documento confirmado es inmutable: se indexa una vez por objeto. */
const nodeMaps = new WeakMap<JavDocument, Map<string, JavNode>>();
function nodeMap(doc: JavDocument): Map<string, JavNode> {
  let out = nodeMaps.get(doc);
  if (out) return out;
  const map = new Map<string, JavNode>();
  const visit = (node: JavNode) => {
    if (map.has(node.id)) throw new Error("id de nodo duplicado");
    map.set(node.id, node);
    node.children?.forEach(visit);
  };
  for (const page of doc.pages) page.children.forEach(visit);
  nodeMaps.set(doc, (out = map));
  return out;
}

const recordOf = (node: JavNode): RecordValue => {
  const { children, ...props } = node;
  return { ...props, ...(children ? { children: children.map((c) => c.id) } : {}) };
};

/**
 * Igualdad estricta y barata de dos nodos (hijos por id). Solo afirma «igual» cuando `diff` tampoco vería cambios;
 * ante cualquier duda dice «distinto» y el nodo pasa por `diff`, que decide. Así la salida no cambia.
 */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false;
    return true;
  }
  if (!object(a) || !object(b) || Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) if (!Object.hasOwn(b, key) || !sameValue(a[key], b[key])) return false;
  return true;
}
function sameNode(a: JavNode, b: JavNode): boolean {
  const ra = a as unknown as RecordValue;
  const rb = b as unknown as RecordValue;
  const keys = Object.keys(ra);
  if (keys.length !== Object.keys(rb).length) return false;
  for (const key of keys) {
    if (!Object.hasOwn(rb, key)) return false;
    if (key === "children") {
      const ca = a.children!;
      const cb = b.children;
      if (!cb || ca.length !== cb.length) return false;
      for (let i = 0; i < ca.length; i++) if (ca[i]!.id !== cb[i]!.id) return false;
    } else if (!sameValue(ra[key], rb[key])) return false;
  }
  return true;
}

/** El servidor pide el mismo delta para publicar y para el punto de control de un encargo: se calcula una vez. */
const lastDelta = new WeakMap<JavDocument, { after: JavDocument; delta: DocumentDelta }>();

/**
 * Delta autoritativo entre dos documentos. Compara todos los nodos (no se fía de qué dice haber cambiado un lote),
 * pero solo construye registros y recorre en profundidad los que difieren (plan de rendimiento 2026-11-28 · C4).
 * Quien lo reciba no debe mutarlo: puede ser el mismo objeto para dos llamadas con la misma pareja.
 */
export function createDocumentDelta(before: JavDocument, after: JavDocument): DocumentDelta {
  const memo = lastDelta.get(before);
  if (memo?.after === after) return memo.delta;
  const prev = nodeMap(before);
  const next = nodeMap(after);
  const delta: DocumentDelta = { root: [], nodes: [], removed: [] };
  const rootOf = (doc: JavDocument) => ({ ...doc, pages: doc.pages.map((p) => ({ ...p, children: p.children.map((n) => n.id) })) });
  diff(rootOf(before), rootOf(after), [], delta.root);
  for (const [id, node] of next) {
    const old = prev.get(id);
    if (old && (old === node || sameNode(old, node))) continue;
    const changes: ValueChange[] = [];
    diff(old ? recordOf(old) : undefined, recordOf(node), [], changes);
    if (changes.length) delta.nodes.push({ id, changes });
  }
  for (const id of prev.keys()) if (!next.has(id)) delta.removed.push(id);
  lastDelta.set(before, { after, delta });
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
