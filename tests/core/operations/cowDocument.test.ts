import assert from "node:assert/strict";
import { test } from "node:test";
import { cowDocument, setCowDocument } from "../../../src/core/operations/cowDocument.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { cloneDocumentData } from "../../../src/core/model/clone.ts";
import { walk } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { richDocument } from "../../helpers/shareFixtures.ts";
import { stateFixture } from "../../fixtures/interactiveStates.ts";

/*
 * Fase 4: `applyOps` con copia en escritura por raíz debe dar exactamente el mismo resultado que con el clon
 * completo (documento, avisos, cambios, entradas, alias), también cuando hay grupos o máscaras de fuera que ya
 * venían sin normalizar. La precarga de `npm test` congela las raíces compartidas: una mutación olvidada lanza.
 */

function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

/** Documento con grupos (uno sin normalizar), una máscara fuera de sitio, componentes, instancias y vectores. */
function mixedDocument(): JavDocument {
  const doc = starterDocument();
  doc.pages[0]!.children.push(
    { id: "g-ok", type: "group", children: [{ id: "g-ok-a", type: "rect", x: 0, y: 0, width: 5, height: 5 }, { id: "g-ok-b", type: "rect", x: 8, y: 3, width: 5, height: 5 }] },
    { id: "g-raw", type: "group", x: 40, y: 40, children: [{ id: "g-raw-a", type: "rect", x: 7, y: 9, width: 5, height: 5 }] },
    { id: "f-mask", type: "frame", width: 50, height: 50, children: [{ id: "bad-mask", type: "rect", width: 4, height: 4, mask: true }] },
    { id: "comp", type: "frame", reusable: true, width: 30, height: 20, children: [{ id: "comp-t", type: "text", text: "Botón" }] },
    { id: "inst", type: "instance", ref: "comp", x: 200 },
    { id: "vec", type: "path", width: 10, height: 10, viewBox: [0, 0, 10, 10], paths: [{ points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }] },
  );
  return doc;
}

function nodesOf(doc: JavDocument): { id: string; type: string; root: boolean }[] {
  const out: { id: string; type: string; root: boolean }[] = [];
  for (const page of doc.pages) walk(page.children, (n, parent) => { out.push({ id: n.id, type: n.type, root: parent === null }); });
  return out;
}

function randomOps(doc: JavDocument, random: () => number, i: number): Op[] {
  const all = nodesOf(doc);
  const pick = () => all[Math.floor(random() * all.length)]!;
  const containers = all.filter((n) => n.type === "frame" || n.type === "group");
  const container = () => containers[Math.floor(random() * containers.length)];
  const one = (): Op => {
    const n = pick();
    const choice = Math.floor(random() * 16);
    if (choice === 15) {
      // Quitar los estados de un conjunto de variantes avisa de cada estado perdido (warnRemovedStates).
      let set: JavNode | undefined;
      for (const page of doc.pages) walk(page.children, (m) => { if (!set && m.variantSet?.states) set = m; });
      if (set) return { op: "update", id: set.id, props: { variantSet: { axes: set.variantSet!.axes } } };
    }
    const target = pick();
    // Características que activan validadores globales (spec 040/041/043/045/047/058): válidas o no, el
    // resultado o el error deben coincidir con el clon completo.
    if (choice === 9) return { op: "update", id: n.id, props: { prototype: [{ trigger: "click", action: "navigate", targetId: target.id }] } };
    if (choice === 10) return { op: "update", id: n.id, props: { responsive: { enabled: true } } };
    if (choice === 11) return { op: "update", id: n.id, props: { chart: { format: "csv", source: "Mes,Total\nEnero,1", label: "Mes", values: ["Total"], kind: "bar" } } };
    if (choice === 12) return { op: "update", id: n.id, props: { code: { kind: "generator", source: "export default () => []" } } };
    if (choice === 13) return { op: "update", id: n.id, props: { breakpoints: { mobile: { width: 100 } } } };
    if (choice === 14) return { op: "update", id: n.id, props: { prototype: null, responsive: null, chart: null, code: null, breakpoints: null } };
    if (choice === 0) return { op: "delete", id: n.id };
    if (choice === 1) { const c = container(); return { op: "insert", ...(c ? { parent: c.id } : {}), node: { id: `n-${i}-${Math.floor(random() * 1e6)}`, type: "rect", x: Math.round(random() * 20), y: 3, width: 4, height: 4 } }; }
    if (choice === 2) return { op: "insert", node: { id: `g-${i}-${Math.floor(random() * 1e6)}`, type: "group", children: [] } };
    if (choice === 3) { const c = container(); return { op: "move", id: n.id, ...(c && c.id !== n.id ? { parent: c.id } : {}), index: 0 }; }
    if (choice === 4) return { op: "update", id: "inst/comp-t", props: { text: `t${i}` } };
    if (choice === 5) return { op: "update", id: n.id, props: { x: Math.round(random() * 30), y: Math.round(random() * 30) } };
    if (choice === 6) return { op: "update", id: n.id, props: { mask: true } };
    if (choice === 7) return { op: "update", id: n.id, props: { visible: random() < 0.5 } };
    return { op: "update", id: n.id, props: { name: `n${i}` } };
  };
  const count = 1 + Math.floor(random() * 3);
  return Array.from({ length: count }, one);
}

type Outcome = { ok: true; value: unknown } | { ok: false; message: string };
function run(source: JavDocument, ops: Op[], cow: boolean): Outcome {
  setCowDocument(cow);
  try {
    const r = applyOps(source, ops);
    const doc = { ...r.doc, meta: { ...r.doc.meta, updatedAt: "" } };
    // `json` también compara el orden de claves: el `.jav` guardado no depende del camino del lote.
    return { ok: true, value: { ...r, doc, json: JSON.stringify(doc) } };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  } finally {
    setCowDocument(true);
  }
}

for (const [name, make] of [["mixto", mixedDocument], ["rico", () => richDocument("Doc")], ["inicial", starterDocument], ["estados", stateFixture]] as const) {
  test(`copia en escritura: mismos resultados que el clon completo (${name})`, () => {
    const random = rng(name.length * 97 + 5);
    let doc = make();
    let compared = 0;
    let accepted = 0;
    for (let i = 0; i < 400; i++) {
      if (nodesOf(doc).length < 6) doc = make();
      const ops = randomOps(doc, random, i);
      const snapshot = cloneDocumentData(doc);
      const full = run(doc, ops, false);
      const fast = run(doc, ops, true);
      assert.deepEqual(fast, full, `lote ${i}: ${JSON.stringify(ops)}`);
      // El documento de entrada no cambia (sin congelar también: lo comprueba la copia).
      assert.deepEqual(doc, snapshot, `lote ${i}: el documento de entrada cambió`);
      compared++;
      if (fast.ok) {
        accepted++;
        setCowDocument(true);
        doc = applyOps(doc, ops).doc;
      }
    }
    assert.ok(compared === 400 && accepted > 120, `aceptados ${accepted}`);
  });
}

test("copia en escritura: solo se copian las raíces tocadas y las que hay que normalizar", () => {
  const doc = mixedDocument();
  const roots = doc.pages[0]!.children;
  const plan = cowDocument(doc, [{ op: "update", id: "comp-t", props: { text: "x" } }])!;
  const kept = (id: string) => plan.doc.pages[0]!.children.find((n) => n.id === id) === roots.find((n) => n.id === id);
  assert.equal(kept("comp"), false, "la raíz tocada se copia");
  assert.equal(kept("g-raw"), false, "un grupo sin normalizar se copia");
  assert.equal(kept("f-mask"), false, "una máscara fuera de sitio se copia");
  assert.equal(kept("g-ok"), true);
  assert.equal(kept("inst"), true);
  assert.equal(kept("vec"), true);
  // Borrar una raíz entera no la copia.
  const removal = cowDocument(doc, [{ op: "delete", id: "vec" }])!;
  assert.ok(removal.shared.has(roots.find((n) => n.id === "vec") as JavNode));
});

test("copia en escritura: lotes que no se pueden acotar usan el clon completo", () => {
  const doc = mixedDocument();
  assert.equal(cowDocument(doc, [{ op: "duplicate", id: "comp" }]), null);
  assert.equal(cowDocument(doc, [{ op: "insert", as: "x", node: { type: "rect" } }, { op: "update", id: "@x", props: {} }]), null);
  assert.equal(cowDocument(doc, [{ op: "insert", node: { id: "nuevo", type: "frame" } }, { op: "update", id: "nuevo", props: { name: "y" } }]), null);
  assert.equal(cowDocument(doc, [{ op: "update", id: "no-existe", props: {} }]), null);
  assert.equal(cowDocument(doc, [{ op: "renamePage", page: doc.pages[0]!.id, name: "Otra" }]), null);
});

test("censo: documentos con cada característica dan los mismos errores que todos los validadores", () => {
  const random = rng(4242);
  let withFeatures = 0;
  let doc = mixedDocument();
  for (let i = 0; i < 300; i++) {
    const ops = randomOps(doc, random, i);
    const full = run(doc, ops, false);
    const fast = run(doc, ops, true);
    assert.deepEqual(fast, full, `lote ${i}: ${JSON.stringify(ops)}`);
    if (fast.ok) {
      setCowDocument(true);
      doc = applyOps(doc, ops).doc;
      const text = JSON.stringify(doc);
      if (/"(prototype|responsive|chart|code|breakpoints)":/.test(text)) withFeatures++;
    }
    if (nodesOf(doc).length < 6) doc = mixedDocument();
  }
  assert.ok(withFeatures > 20, `solo ${withFeatures} documentos con características`);
});

test("copia en escritura: borrar una raíz con estados avisa igual que el clon completo", () => {
  const doc = stateFixture();
  const set = doc.pages[0]!.children.find((n) => n.variantSet?.states)!;
  for (const ops of [[{ op: "delete", id: set.id }], [{ op: "update", id: set.id, props: { variantSet: { axes: set.variantSet!.axes } } }]] as Op[][]) {
    const full = run(doc, ops, false);
    assert.ok(full.ok && (full.value as { warnings: string[] }).warnings.some((w) => w.includes("eliminado o invalidado")), JSON.stringify(full));
    assert.deepEqual(run(doc, ops, true), full);
  }
});

test("copia en escritura: ids duplicados entre raíces usan el clon completo y no tocan el documento de entrada", () => {
  const doc = starterDocument();
  doc.pages[0]!.children.push(
    { id: "root-a", type: "frame", children: [{ id: "dup", type: "rect", width: 4, height: 4 }] },
    { id: "root-b", type: "frame", children: [{ id: "dup", type: "rect", width: 4, height: 4, variant: { size: "sm" } } as JavNode] },
  );
  const ops: Op[] = [{ op: "update", id: "dup", props: { name: "x" } }];
  assert.equal(cowDocument(doc, ops), null);
  const snapshot = cloneDocumentData(doc);
  assert.deepEqual(run(doc, ops, true), run(doc, ops, false));
  assert.deepEqual(doc, snapshot);
});

test("copia en escritura: varias páginas, insertar con page y mover entre páginas", () => {
  const random = rng(77);
  let doc = richDocument("Doc");
  assert.ok(doc.pages.length >= 2);
  for (let i = 0; i < 200; i++) {
    const all = nodesOf(doc);
    const n = all[Math.floor(random() * all.length)]!;
    const page = doc.pages[Math.floor(random() * doc.pages.length)]!.id;
    const ops: Op[] = random() < 0.5
      ? [{ op: "move", id: n.id, page, index: 0 }]
      : [{ op: "insert", page, node: { id: `p-${i}`, type: "group", x: 3, y: 4, children: [{ id: `p-${i}-r`, type: "rect", x: 5, y: 6, width: 2, height: 2 }] } }];
    const full = run(doc, ops, false);
    assert.deepEqual(run(doc, ops, true), full, `lote ${i}: ${JSON.stringify(ops)}`);
    if (full.ok) doc = applyOps(doc, ops).doc;
    if (nodesOf(doc).length < 6) doc = richDocument("Doc");
  }
});

test("copia en escritura: una raíz sin normalizar sigue bien tras varios lotes encadenados", () => {
  let doc = mixedDocument();
  const ids = ["comp-t", "vec", "inst", "g-ok-a", "comp-t"];
  for (const [i, id] of ids.entries()) {
    const ops: Op[] = [{ op: "update", id, props: { name: `paso ${i}` } }];
    const full = run(doc, ops, false);
    assert.deepEqual(run(doc, ops, true), full, `paso ${i}`);
    doc = applyOps(doc, ops).doc;
  }
  // El primer lote ya normalizó g-raw y quitó la máscara mal puesta; después ninguna raíz necesita copiarse.
  const plan = cowDocument(doc, [{ op: "update", id: "vec", props: { name: "z" } }])!;
  assert.equal(plan.shared.size, doc.pages[0]!.children.length - 1);
});
