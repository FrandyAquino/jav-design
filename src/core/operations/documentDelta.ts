import { sameGuides } from "../model/canvasGuides.ts";
import type { JavDocument, JavNode, JavPage, NodeType, PageGuide } from "../model/types.ts";
import { deriveTreeIndex, PAGE_OWNER, treeIndex } from "../model/treeIndex.ts";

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

/** Dueño de una lista de hijos: el id del nodo padre o `PAGE + id` de la página. */
const PAGE = PAGE_OWNER;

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

const pageRecords = new WeakMap<JavPage, RecordValue>();
/** Registro de página (hijos por id), cacheado por identidad: una página intacta no se vuelve a convertir. */
const pageRecord = (page: JavPage): RecordValue => {
  let out = pageRecords.get(page);
  if (!out) pageRecords.set(page, (out = { ...page, children: page.children.map((n) => n.id) }));
  return out;
};
const rootOf = (doc: JavDocument): RecordValue => ({ ...doc, pages: doc.pages.map(pageRecord) });
const uniquePages = (doc: JavDocument) => new Set(doc.pages.map((p) => p.id)).size === doc.pages.length;

/**
 * Delta autoritativo entre dos snapshots inmutables. No se fía de qué dice haber cambiado un lote: compara por
 * identidad, que en un snapshot inmutable es exacta. Un nodo que es el mismo objeto que el del mismo id en `before`
 * tiene el mismo contenido y el mismo subárbol, así que no se recorre; el resto pasa por `sameNode`/`diff` como
 * siempre. Así el coste es O(lo que cambió) y no O(documento) (docs/perf/HISTORY.md). Deja derivado el índice de
 * `after` para el próximo delta. Misma salida que `createDocumentDeltaFull` (salvo el orden de `removed`, que es un
 * conjunto para quien lo aplica): `documentDeltaParity.test.ts` lo compara.
 * Quien lo reciba no debe mutarlo: puede ser el mismo objeto para dos llamadas con la misma pareja.
 */
export function createDocumentDelta(before: JavDocument, after: JavDocument): DocumentDelta {
  const memo = lastDelta.get(before);
  if (memo?.after === after) return memo.delta;
  if (!uniquePages(before) || !uniquePages(after)) {
    const delta = createDocumentDeltaFull(before, after);
    lastDelta.set(before, { after, delta });
    return delta;
  }
  const prev = treeIndex(before);
  const delta: DocumentDelta = { root: [], nodes: [], removed: [] };
  diff(rootOf(before), rootOf(after), [], delta.root);
  const nodes = new Map<string, JavNode | null>();
  const owners = new Map<string, string | null>();
  /** Ids presentes en `after` que se han visitado (los intactos que no se visitan no pueden haberse borrado). */
  const seen = new Set<string>();
  /** Versiones antiguas de lo que cambió: sus hijos antiguos son los únicos candidatos a borrado. */
  const changedOld: { children?: JavNode[] }[] = [];
  const visit = (node: JavNode, owner: string) => {
    if (seen.has(node.id)) throw new Error("id de nodo duplicado");
    seen.add(node.id);
    if (prev.owner(node.id) !== owner) owners.set(node.id, owner);
    const old = prev.node(node.id);
    if (old === node) return;
    nodes.set(node.id, node);
    if (!old || !sameNode(old, node)) {
      const changes: ValueChange[] = [];
      diff(old ? recordOf(old) : undefined, recordOf(node), [], changes);
      if (changes.length) delta.nodes.push({ id: node.id, changes });
    }
    if (old) changedOld.push(old);
    const children = node.children;
    if (children) for (let i = 0; i < children.length; i++) visit(children[i]!, node.id);
  };
  const oldPages = new Map(before.pages.map((p) => [p.id, p]));
  for (const page of after.pages) {
    const old = oldPages.get(page.id);
    oldPages.delete(page.id);
    if (old === page) continue;
    if (old) changedOld.push(old);
    for (const node of page.children) visit(node, PAGE + page.id);
  }
  for (const old of oldPages.values()) changedOld.push(old);
  // Un nodo antiguo que no aparece: su dueño antiguo cambió (o también se borró). Lo visitado sigue vivo; lo que
  // cuelga de un nodo visitado lo revisa ese nodo si cambió, y si no cambió está intacto.
  const sweep = (node: JavNode) => {
    if (seen.has(node.id)) return;
    delta.removed.push(node.id);
    nodes.set(node.id, null);
    owners.set(node.id, null);
    if (node.children) for (const child of node.children) sweep(child);
  };
  for (const old of changedOld) if (old.children) for (const child of old.children) sweep(child);
  deriveTreeIndex(after, prev, nodes, owners);
  lastDelta.set(before, { after, delta });
  return delta;
}

/** Algoritmo completo (compara todos los nodos de ambos documentos): respaldo con ids de página repetidos y
 * referencia de las pruebas de paridad. */
export function createDocumentDeltaFull(before: JavDocument, after: JavDocument): DocumentDelta {
  const prev = index(before).originals;
  const next = index(after).originals;
  const delta: DocumentDelta = { root: [], nodes: [], removed: [] };
  diff(rootOf(before), rootOf(after), [], delta.root);
  for (const [id, node] of next) {
    const old = prev.get(id);
    if (old && (old === node || sameNode(old, node))) continue;
    const changes: ValueChange[] = [];
    diff(old ? recordOf(old) : undefined, recordOf(node), [], changes);
    if (changes.length) delta.nodes.push({ id, changes });
  }
  for (const id of prev.keys()) if (!next.has(id)) delta.removed.push(id);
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

const invalidTree = () => new Error("árbol de documento inválido");

/**
 * Aplicación atómica e inmutable: los subárboles intactos conservan su identidad (el lienzo no los vuelve a pintar).
 * Un delta inválido lanza y el cliente pide un snapshot autoritativo.
 *
 * Incremental (plan de rendimiento 2026-11-28 · C5): el documento de partida ya se validó, así que solo se comprueba
 * y reconstruye lo que el delta afecta: listas de hijos que cambian, nodos nuevos, borrados y sus antepasados. Las
 * mismas reglas que `applyDocumentDeltaFull` (que recorre el documento entero): cada nodo vivo en exactamente una lista, sin
 * ciclos, ids y tipos válidos. `documentDeltaParity.test.ts` compara ambas con deltas válidos e inválidos.
 */
export function applyDocumentDelta(source: JavDocument, delta: DocumentDelta): JavDocument {
  if (new Set(source.pages.map((p) => p.id)).size !== source.pages.length) return applyDocumentDeltaFull(source, delta);
  const src = treeIndex(source);
  const root = patch(rootOf(source), delta.root);
  const removed = new Set<string>();
  for (const id of delta.removed) {
    if (src.node(id) === undefined || removed.has(id)) throw new Error("nodo eliminado desconocido");
    removed.add(id);
  }
  const records = new Map<string, RecordValue>();
  for (const entry of delta.nodes) {
    const known = records.get(entry.id) ?? (removed.has(entry.id) ? undefined : src.node(entry.id));
    const base = records.has(entry.id) || !known ? known : recordOf(known as JavNode);
    records.set(entry.id, patch(base, entry.changes));
  }
  const alive = (id: string) => records.has(id) || (src.node(id) !== undefined && !removed.has(id));
  const idList = (ids: unknown): string[] => {
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) throw new Error("lista de nodos inválida");
    return ids as string[];
  };
  if (!Array.isArray(root.pages) || root.pages.length === 0) throw new Error("documento incremental inválido");
  const pageRecords = root.pages.map((record: unknown) => {
    if (!object(record) || typeof record.id !== "string" || typeof record.name !== "string") throw new Error("página inválida");
    return record;
  });
  if (new Set(pageRecords.map((r) => r.id)).size !== pageRecords.length) throw invalidTree();

  // Listas que cambian: nodos con registro nuevo, nodos borrados y páginas cuya lista difiere o desaparece.
  const changed = new Set<string>([...records.keys(), ...removed]);
  const lists = new Map<string, string[]>();
  for (const [id, record] of records) {
    if (record.id !== id || typeof record.type !== "string" || !nodeTypes.has(record.type)) throw invalidTree();
    if (record.children !== undefined) lists.set(id, idList(record.children));
  }
  const oldPages = new Map(source.pages.map((p) => [p.id, p]));
  for (const record of pageRecords) {
    const ids = idList(record.children);
    const old = oldPages.get(record.id as string);
    if (!old || old.children.length !== ids.length || old.children.some((n, i) => n.id !== ids[i])) {
      changed.add(PAGE + record.id);
      lists.set(PAGE + record.id, ids);
    }
  }
  const newPages = new Set(pageRecords.map((r) => r.id as string));
  for (const page of source.pages) if (!newPages.has(page.id)) changed.add(PAGE + page.id);

  // Un borrado (sin volver a crearse) tiene que salir de su lista: si esa lista no cambia, seguiría apuntándolo.
  for (const id of removed) if (!records.has(id) && !changed.has(src.owner(id)!)) throw invalidTree();
  // Cada hijo de una lista que cambia: vivo y en una sola lista.
  const listedBy = new Map<string, string>();
  for (const [owner, ids] of lists) {
    for (const id of ids) {
      if (!alive(id) || listedBy.has(id)) throw invalidTree();
      listedBy.set(id, owner);
    }
  }
  // Afectados: listados en una lista que cambia, con registro nuevo, o antiguos hijos de una lista que cambia.
  const affected = new Set<string>([...listedBy.keys(), ...records.keys()]);
  for (const owner of changed) {
    if (owner.startsWith(PAGE)) oldPages.get(owner.slice(PAGE.length))?.children.forEach((n) => affected.add(n.id));
    else src.node(owner)?.children?.forEach((n) => affected.add(n.id));
  }
  // Padre nuevo de un nodo vivo: su lista nueva, o la de siempre si esa lista no cambia.
  const parentOf = (id: string): string | undefined => {
    const listed = listedBy.get(id);
    if (listed !== undefined) return listed;
    const old = src.owner(id);
    return old !== undefined && !changed.has(old) ? old : undefined;
  };
  for (const id of affected) {
    if (!alive(id)) continue;
    const listed = listedBy.get(id);
    const old = src.owner(id);
    const stays = old !== undefined && !changed.has(old);
    // En dos listas (la nueva y la de siempre) o en ninguna: inválido.
    if (listed !== undefined && stays && old !== listed) throw invalidTree();
    if (listed === undefined && !stays) throw invalidTree();
  }
  // Sin ciclos: desde cada lista de nodo que cambia se llega a una página. Lo ya comprobado no se repite.
  const rooted = new Set<string>();
  const dirty = new Set<string>();
  for (const id of records.keys()) {
    if (!alive(id)) continue;
    const seen = new Set<string>();
    let at: string | undefined = id;
    while (at !== undefined && !at.startsWith(PAGE) && !rooted.has(at)) {
      if (seen.has(at)) throw invalidTree();
      seen.add(at);
      at = parentOf(at);
    }
    if (at === undefined) throw invalidTree();
    for (const s of seen) {
      rooted.add(s);
      dirty.add(s);
    }
  }
  // Antepasados de lo reconstruido ya estaban en `seen` hasta el primer nodo comprobado; completar la cadena.
  for (const id of [...dirty]) {
    for (let at = parentOf(id); at !== undefined && !at.startsWith(PAGE) && !dirty.has(at); at = parentOf(at)) dirty.add(at);
  }

  const built = new Map<string, JavNode>();
  const build = (id: string): JavNode => {
    const old = src.node(id);
    if (!dirty.has(id)) {
      if (!old || removed.has(id)) throw invalidTree();
      return old;
    }
    const record = records.get(id) ?? recordOf(old!);
    const children = record.children === undefined ? undefined : idList(record.children).map(build);
    const sameChildren = children === undefined ? old?.children === undefined :
      old?.children?.length === children.length && children.every((n, i) => n === old.children![i]);
    const { children: _, ...props } = record;
    const node = { ...props, ...(children ? { children: sameChildren ? old!.children : children } : {}) } as unknown as JavNode;
    built.set(id, node);
    return node;
  };
  const pages = pageRecords.map((record): JavPage => {
    const children = idList(record.children).map(build);
    const old = oldPages.get(record.id as string);
    const sameChildren = old?.children.length === children.length && children.every((n, i) => n === old.children[i]);
    if (old && old.name === record.name && old.background === record.background && sameGuides(old.guides, record.guides as PageGuide[] | undefined) && sameChildren) return old;
    return { ...record, children: sameChildren ? old!.children : children } as unknown as JavPage;
  });
  if (root.format !== "jav" || root.version !== 2 || typeof root.name !== "string" ||
    !object(root.variables) || !object(root.meta) || (root.themes !== undefined && !Array.isArray(root.themes)) ||
    (root.fonts !== undefined && !object(root.fonts))) throw new Error("documento incremental inválido");
  const result = { ...root, pages } as unknown as JavDocument;

  // Índice del resultado derivado del de partida (una capa con lo que cambió): el próximo delta y los índices del
  // editor no vuelven a recorrer ni a copiar el documento.
  const nodes = new Map<string, JavNode | null>();
  const owners = new Map<string, string | null>();
  for (const id of removed) if (!records.has(id)) {
    nodes.set(id, null);
    owners.set(id, null);
  }
  for (const [id, node] of built) nodes.set(id, node);
  for (const [id, owner] of listedBy) if (src.owner(id) !== owner) owners.set(id, owner);
  deriveTreeIndex(result, src, nodes, owners);
  return result;
}

/** Algoritmo completo (recorre todo el documento): respaldo para documentos con ids de página repetidos y referencia
 * de las pruebas de paridad. */
/** Atomic immutable application: untouched subtrees keep their renderer object identity.
 * Invalid paths/graphs throw, allowing the client to request an authoritative snapshot.
 */
export function applyDocumentDeltaFull(source: JavDocument, delta: DocumentDelta): JavDocument {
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
