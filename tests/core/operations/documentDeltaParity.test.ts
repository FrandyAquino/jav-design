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

/* applyDocumentDelta incremental frente al recorrido completo: mismo resultado, misma identidad, mismos rechazos. */
import { applyDocumentDelta, applyDocumentDeltaFull } from "../../../src/core/operations/documentDelta.ts";

const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v));
type Outcome = { ok: true; doc: JavDocument } | { ok: false };
const attempt = (fn: () => JavDocument): Outcome => { try { return { ok: true, doc: fn() }; } catch { return { ok: false }; } };
function sameIdentity(source: JavDocument, a: JavDocument, b: JavDocument, label: string) {
  const kept = (doc: JavDocument) => {
    const before = new Map<string, JavNode>();
    for (const p of source.pages) walk(p.children, (n) => { before.set(n.id, n); });
    const out: string[] = [];
    for (const p of doc.pages) walk(p.children, (n) => { if (before.get(n.id) === n) out.push(n.id); });
    return out.join(",") + "|" + doc.pages.map((p, i) => (source.pages[i] === p ? 1 : 0)).join("");
  };
  assert.equal(kept(a), kept(b), `${label}: identidad conservada distinta`);
}

test("applyDocumentDelta incremental: deltas encadenados idénticos al recorrido completo", () => {
  let doc = starterDocument();
  let client = wire(doc);
  const random = rng(11);
  let applied = 0;
  for (let i = 0; i < 150; i++) {
    const all: { id: string; type: string }[] = [];
    walk(doc.pages[0]!.children, (n) => { all.push({ id: n.id, type: n.type }); });
    if (!all.length) break;
    const pick = all[Math.floor(random() * all.length)]!;
    const frames = all.filter((n) => n.type === "frame");
    const frame = frames[Math.floor(random() * frames.length)];
    const choice = Math.floor(random() * 6);
    const ops: Op[] =
      choice === 0 ? [{ op: "delete", id: pick.id }] :
      choice === 1 && frame ? [{ op: "insert", parent: frame.id, node: { id: `c-${i}`, type: "frame", width: 10, height: 10, children: [{ id: `c-${i}-t`, type: "rect", width: 2, height: 2 }] } }] :
      choice === 2 ? [{ op: "duplicate", id: pick.id }] :
      choice === 3 && frame && frame.id !== pick.id ? [{ op: "move", id: pick.id, parent: frame.id, index: 0 }] :
      choice === 4 ? [{ op: "insert", node: { id: `r-${i}`, type: "rect", x: i, width: 4, height: 4 } }] :
      [{ op: "update", id: pick.id, props: { name: `x${i}` } }];
    let after: JavDocument;
    try { after = applyOps(doc, ops).doc; } catch { continue; }
    const delta = wire(createDocumentDelta(doc, after));
    const full = applyDocumentDeltaFull(client, delta);
    const fast = applyDocumentDelta(client, delta);
    assert.deepEqual(fast, full, `lote ${i}`);
    assert.deepEqual(fast, wire(after), `lote ${i}: igual al servidor`);
    sameIdentity(client, fast, full, `lote ${i}`);
    // El siguiente delta parte del resultado incremental (índice derivado, no recalculado).
    client = fast;
    doc = after;
    applied++;
  }
  assert.ok(applied > 80, `solo ${applied} lotes`);
});

test("applyDocumentDelta incremental: deltas corrompidos se aceptan o rechazan igual que el recorrido completo", () => {
  const random = rng(23);
  let doc = starterDocument();
  const pickOf = <T>(list: T[]) => list[Math.floor(random() * list.length)]!;
  let compared = 0;
  let rejected = 0;
  for (let i = 0; i < 400; i++) {
    const all: JavNode[] = [];
    walk(doc.pages[0]!.children, (n) => { all.push(n); });
    const parents = all.filter((n) => n.children?.length);
    // Tras muchos borrados el documento se vacía: se vuelve a empezar.
    if (all.length < 4 || parents.length < 2) { doc = starterDocument(); continue; }
    const target = pickOf(all);
    const ops: Op[] = random() < 0.5 ? [{ op: "update", id: target.id, props: { name: `n${i}` } }] : [{ op: "delete", id: target.id }];
    let after: JavDocument;
    try { after = applyOps(doc, ops).doc; } catch { continue; }
    const delta = wire(createDocumentDelta(doc, after));
    const kind = Math.floor(random() * 8);
    const p = pickOf(parents);
    const q = pickOf(parents);
    const leaf = pickOf(all);
    if (kind === 0) delta.removed.push(leaf.id);
    else if (kind === 1) delta.nodes.push({ id: p.id, changes: [{ path: ["children"], value: [...p.children!.map((c) => c.id), leaf.id] }] });
    else if (kind === 2) delta.nodes.push({ id: leaf.id, changes: [{ path: ["children"], value: [p.id] }] });
    else if (kind === 3) delta.nodes = delta.nodes.slice(1);
    else if (kind === 4) delta.nodes.push({ id: q.id, changes: [{ path: ["children"], value: [] }] });
    else if (kind === 5) delta.removed.push(p.id);
    else if (kind === 6) delta.nodes.push({ id: `nuevo-${i}`, changes: [{ path: [], value: { id: `nuevo-${i}`, type: "rect" } }] });
    else delta.nodes.push({ id: p.id, changes: [{ path: ["children"], value: [...p.children!.map((c) => c.id)].reverse() }] });
    const full = attempt(() => applyDocumentDeltaFull(doc, wire(delta)));
    const fast = attempt(() => applyDocumentDelta(doc, wire(delta)));
    assert.equal(fast.ok, full.ok, `caso ${i} (tipo ${kind}): ${JSON.stringify(delta).slice(0, 300)}`);
    if (!full.ok) rejected++;
    if (fast.ok && full.ok) {
      assert.deepEqual(fast.doc, full.doc, `caso ${i}`);
      sameIdentity(doc, fast.doc, full.doc, `caso ${i}`);
    }
    compared++;
    doc = after;
  }
  assert.ok(compared > 200, `solo ${compared} casos`);
  assert.ok(rejected > 40 && compared - rejected > 40, `rechazados ${rejected} de ${compared}: la prueba debe cubrir ambos`);
});

/*
 * Delta podado por identidad e índice derivado por capas (docs/perf/HISTORY.md): cadenas largas (más capas que el
 * tope, así que se aplanan), viajes atrás y adelante como deshacer/rehacer, y el índice de cada snapshot igual al
 * recién construido.
 */
import { createDocumentDeltaFull } from "../../../src/core/operations/documentDelta.ts";
import { treeIndex } from "../../../src/core/model/treeIndex.ts";

/** `removed` es un conjunto para quien aplica el delta; fuera de los lotes consecutivos se compara sin orden. */
const asSet = (d: DocumentDelta) => ({ ...d, removed: [...d.removed].sort() });

function nested(): JavDocument {
  const doc = starterDocument();
  for (let i = 0; i < 6; i++) {
    doc.pages[0]!.children.push({
      id: `g${i}`, type: "frame", x: i * 300, width: 200, height: 200,
      children: [
        { id: `g${i}-a`, type: "frame", width: 50, height: 50, children: [{ id: `g${i}-a-r`, type: "rect", width: 5, height: 5 }] },
        { id: `g${i}-b`, type: "text", text: `b${i}` },
      ],
    } as JavNode);
  }
  return doc;
}

/** Índice de `doc` igual al de un documento recién construido con el mismo contenido; y los ids de `gone`, ausentes. */
function assertIndexMatches(doc: JavDocument, gone: Iterable<string>, label: string) {
  const fresh = treeIndex(structuredClone(doc));
  const idx = treeIndex(doc);
  const live = new Set<string>();
  for (const page of doc.pages) walk(page.children, (n) => {
    live.add(n.id);
    assert.equal(idx.node(n.id), n, `${label}: nodo ${n.id}`);
    assert.equal(idx.owner(n.id), fresh.owner(n.id), `${label}: dueño de ${n.id}`);
  });
  for (const id of gone) if (!live.has(id)) {
    assert.equal(idx.node(id), undefined, `${label}: ${id} borrado sigue en el índice`);
    assert.equal(idx.owner(id), undefined, `${label}: ${id} borrado conserva dueño`);
  }
}

test("createDocumentDelta podado: cadenas largas, deshacer y rehacer idénticos al algoritmo completo", () => {
  const random = rng(31);
  const history: JavDocument[] = [nested()];
  const everSeen = new Set<string>();
  let compared = 0;
  for (let i = 0; i < 90; i++) {
    const doc = history.at(-1)!;
    const all: JavNode[] = [];
    for (const page of doc.pages) walk(page.children, (n) => { all.push(n); everSeen.add(n.id); });
    const frames = all.filter((n) => n.type === "frame");
    const pick = all[Math.floor(random() * all.length)]!;
    const frame = frames[Math.floor(random() * frames.length)];
    const choice = Math.floor(random() * 8);
    const ops: Op[] =
      choice === 0 ? [{ op: "delete", id: pick.id }] :
      choice === 1 && frame ? [{ op: "insert", parent: frame.id, node: { id: `k-${i}`, type: "frame", width: 9, height: 9, children: [{ id: `k-${i}-r`, type: "rect", width: 1, height: 1 }] } }] :
      choice === 2 ? [{ op: "duplicate", id: pick.id }] :
      // Mover un subárbol intacto: mismo objeto, otro dueño.
      choice === 3 && frame && frame.id !== pick.id ? [{ op: "move", id: pick.id, parent: frame.id, index: 0 }] :
      choice === 4 ? [{ op: "move", id: pick.id, index: 0 }] :
      choice === 5 ? [{ op: "update", id: pick.id, props: { name: `n${i}` } }, { op: "delete", id: all[Math.floor(random() * all.length)]!.id }] :
      choice === 6 ? [{ op: "addPage", name: `P${i}` }] :
      [{ op: "update", id: pick.id, props: { x: i, opacity: 0.5 } }];
    let after: JavDocument;
    try { after = applyOps(doc, ops).doc; } catch { continue; }
    const fast = createDocumentDelta(doc, after);
    assert.deepEqual(fast, createDocumentDeltaFull(doc, after), `lote ${i}: ${JSON.stringify(ops)}`);
    // Deshacer (al anterior) y viajes más largos por el historial, en los dos sentidos.
    const back = history[Math.max(0, history.length - 1 - Math.floor(random() * 4))]!;
    assert.deepEqual(asSet(createDocumentDelta(after, back)), asSet(createDocumentDeltaFull(after, back)), `deshacer ${i}`);
    assert.deepEqual(asSet(createDocumentDelta(back, after)), asSet(createDocumentDeltaFull(back, after)), `rehacer ${i}`);
    // Y el delta del viaje, aplicado en un cliente, reproduce el destino.
    assert.deepEqual(applyDocumentDelta(wire(after), wire(createDocumentDelta(after, back))), wire(back), `aplicar deshacer ${i}`);
    for (const page of after.pages) walk(page.children, (n) => { everSeen.add(n.id); });
    assertIndexMatches(after, everSeen, `lote ${i}`);
    history.push(after);
    compared++;
  }
  assert.ok(compared > 50, `solo ${compared} lotes válidos`);
  // Los snapshots antiguos conservan su propio índice aunque se hayan derivado otros encima.
  for (const [i, doc] of history.entries()) assertIndexMatches(doc, everSeen, `historial ${i}`);
});

test("applyDocumentDelta: el índice derivado por capas sigue igual al recién construido tras muchos deltas", () => {
  const random = rng(5);
  let server = nested();
  let client = wire(server);
  const everSeen = new Set<string>();
  for (let i = 0; i < 80; i++) {
    const all: JavNode[] = [];
    walk(server.pages[0]!.children, (n) => { all.push(n); everSeen.add(n.id); });
    const pick = all[Math.floor(random() * all.length)]!;
    const frames = all.filter((n) => n.type === "frame");
    const frame = frames[Math.floor(random() * frames.length)];
    const ops: Op[] = random() < 0.3 ? [{ op: "delete", id: pick.id }]
      : random() < 0.5 && frame && frame.id !== pick.id ? [{ op: "move", id: pick.id, parent: frame.id, index: 0 }]
      : random() < 0.5 ? [{ op: "insert", node: { id: `t-${i}`, type: "rect", width: 3, height: 3 } }]
      : [{ op: "update", id: pick.id, props: { name: `m${i}` } }];
    let after: JavDocument;
    try { after = applyOps(server, ops).doc; } catch { continue; }
    client = applyDocumentDelta(client, wire(createDocumentDelta(server, after)));
    walk(client.pages[0]!.children, (n) => { everSeen.add(n.id); });
    assertIndexMatches(client, everSeen, `cliente ${i}`);
    server = after;
  }
});

test("createDocumentDelta podado: un subárbol intacto (mismo objeto) que cambia de padre actualiza el índice", () => {
  const leaf: JavNode = { id: "x", type: "frame", width: 1, height: 1, children: [{ id: "x-r", type: "rect", width: 1, height: 1 }] } as JavNode;
  const base = nested();
  const a = { id: "A", type: "frame", width: 10, height: 10, children: [leaf] } as JavNode;
  const b = { id: "B", type: "frame", width: 10, height: 10, children: [] } as JavNode;
  const before = { ...base, pages: [{ ...base.pages[0]!, children: [...base.pages[0]!.children, a, b] }] } as JavDocument;
  const after = { ...before, pages: [{ ...before.pages[0]!, children: [...base.pages[0]!.children, { ...a, children: [] }, { ...b, children: [leaf] }] }] } as JavDocument;
  const delta = createDocumentDelta(before, after);
  assert.deepEqual(delta, createDocumentDeltaFull(before, after));
  assert.equal(treeIndex(after).owner("x"), "B");
  assert.equal(treeIndex(after).owner("x-r"), "x");
  // El siguiente delta parte del índice derivado: borrar B borra también x y su hijo.
  const later = { ...after, pages: [{ ...after.pages[0]!, children: [...base.pages[0]!.children, { ...a, children: [] }] }] } as JavDocument;
  assert.deepEqual(asSet(createDocumentDelta(after, later)), asSet(createDocumentDeltaFull(after, later)));
  assert.deepEqual([...createDocumentDelta(after, later).removed].sort(), ["B", "x", "x-r"]);
  // Y en el cliente: aplicar el delta reutiliza el objeto movido y deja su dueño nuevo en el índice.
  const client = applyDocumentDelta(before, wire(delta));
  assert.equal(treeIndex(client).owner("x"), "B");
});
