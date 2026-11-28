import assert from "node:assert/strict";
import { test } from "node:test";
import { createDocumentDelta, type DocumentDelta, type ValueChange } from "../../../src/core/operations/documentDelta.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { walk } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

/*
 * Referencia: el algoritmo anterior a la optimización del 2026-11-28 (índice completo de ambos documentos y `diff`
 * de todos los registros). La versión rápida debe producir exactamente el mismo delta.
 */
type R = Record<string, unknown>;
const object = (v: unknown): v is R => v !== null && typeof v === "object" && !Array.isArray(v);
function index(doc: JavDocument) {
  const nodes = new Map<string, R>();
  const visit = (node: JavNode) => {
    const { children, ...props } = node;
    nodes.set(node.id, { ...props, ...(children ? { children: children.map((c) => c.id) } : {}) });
    children?.forEach(visit);
  };
  for (const page of doc.pages) page.children.forEach(visit);
  return { root: { ...doc, pages: doc.pages.map((p) => ({ ...p, children: p.children.map((n) => n.id) })) }, nodes };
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
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) diff(Object.hasOwn(a, key) ? a[key] : undefined, Object.hasOwn(b, key) ? b[key] : undefined, [...path, key], changes);
  } else if (!equal(a, b)) changes.push(b === undefined ? { path, remove: true } : { path, value: b });
}
function reference(before: JavDocument, after: JavDocument): DocumentDelta {
  const prev = index(before), next = index(after);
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

function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

test("createDocumentDelta: idéntico al algoritmo completo en lotes variados", () => {
  let doc = starterDocument();
  const random = rng(7);
  const ids = () => {
    const out: { id: string; type: string; parent: boolean }[] = [];
    walk(doc.pages[0]!.children, (n) => { out.push({ id: n.id, type: n.type, parent: !!n.children }); });
    return out;
  };
  let compared = 0;
  for (let i = 0; i < 120; i++) {
    const all = ids();
    const pick = all[Math.floor(random() * all.length)]!;
    const frame = all.filter((n) => n.type === "frame")[Math.floor(random() * 3)];
    const choice = Math.floor(random() * 7);
    const ops: Op[] =
      choice === 0 ? [{ op: "update", id: pick.id, props: { name: `n${i}` } }] :
      choice === 1 ? [{ op: "update", id: pick.id, props: { opacity: Math.round(random() * 100) / 100 } }] :
      choice === 2 ? [{ op: "delete", id: pick.id }] :
      choice === 3 && frame ? [{ op: "insert", parent: frame.id, node: { id: `new-${i}`, type: "rect", width: 10, height: 10, fill: "#123456" } }] :
      choice === 4 ? [{ op: "duplicate", id: pick.id }] :
      choice === 5 && frame && frame.id !== pick.id ? [{ op: "move", id: pick.id, parent: frame.id, index: 0 }] :
      [{ op: "update", id: pick.id, props: { fill: "#abcdef", x: i } }];
    let after: JavDocument;
    try {
      after = applyOps(doc, ops).doc;
    } catch {
      continue;
    }
    assert.deepEqual(createDocumentDelta(doc, after), reference(doc, after), `lote ${i}: ${JSON.stringify(ops)}`);
    // La segunda llamada con la misma pareja devuelve el mismo delta (punto de control de un encargo).
    assert.equal(createDocumentDelta(doc, after), createDocumentDelta(doc, after));
    compared++;
    doc = after;
  }
  assert.ok(compared > 60, `solo ${compared} lotes válidos`);
});

test("createDocumentDelta: claves con undefined y nodos con los mismos valores en otro orden", () => {
  const before = starterDocument();
  const after = structuredClone(before);
  const node = after.pages[0]!.children[0]! as unknown as R;
  node.extra = undefined;
  const reordered = Object.fromEntries(Object.entries(node).reverse());
  after.pages[0]!.children[0] = reordered as unknown as JavNode;
  assert.deepEqual(createDocumentDelta(before, after), reference(before, after));
});
