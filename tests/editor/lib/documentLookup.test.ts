import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { cloneDocumentData } from "../../../src/core/model/clone.ts";
import { locate, walk } from "../../../src/core/model/tree.ts";
import { applyVariablesPatch } from "../../../src/core/model/themes.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { findResolved, resolveNumber } from "../../../src/core/render/resolve.ts";
import { findResolvedInEditor, isLockedInEditor, locateInEditor } from "../../../src/editor/lib/documentLookup.ts";
import { isLocked, unlockedPath } from "../../../src/editor/lib/doc.ts";

function fixture(): JavDocument {
  const doc = blankDocument("Índice del editor");
  doc.pages.push({ id: "second", name: "Otra página", children: [] });
  return applyOps(doc, [
    { op: "insert", node: { id: "component", type: "frame", reusable: true, children: [
      { id: "label", type: "text", text: "Original", locked: true },
      { id: "slot", type: "frame", slot: {}, layout: "vertical", children: [] },
    ] } },
    { op: "insert", node: { id: "locked", type: "frame", locked: true, children: [
      { id: "nested", type: "frame", locked: false, children: [{ id: "leaf", type: "rect" }] },
      { id: "instance", type: "instance", ref: "component", overrides: { label: { text: "Override" } } },
    ] } },
    { op: "insert", parent: "instance/slot", node: { id: "slot-child", type: "text", text: "Contenido real" } },
    { op: "insert", page: "second", node: { id: "other-root", type: "frame", children: [{ id: "other-leaf", type: "rect" }] } },
    { op: "insert", page: "second", node: { id: "other-instance", type: "instance", ref: "component" } },
  ]).doc;
}

/** Referencia sin índice, con el contrato anterior de bloqueo heredado. */
function lockedReference(doc: JavDocument, id: string): boolean {
  const visit = (nodes: JavNode[], inherited: boolean): boolean | null => {
    for (const node of nodes) {
      const locked = inherited || node.locked === true;
      if (node.id === id) return locked;
      const hit = node.children ? visit(node.children, locked) : null;
      if (hit !== null) return hit;
    }
    return null;
  };
  return doc.pages.map(page => visit(page.children, false)).find(value => value !== null) ?? (id.includes("/") ? lockedReference(doc, id.split("/")[0]!) : false);
}

function assertParity(doc: JavDocument, extraIds: string[] = []) {
  const ids = [...extraIds, "missing", "missing/child", "instance/label", "instance/slot", "instance/missing", "other-instance/label", "other-instance/missing"];
  for (const page of doc.pages) { ids.push(page.id); walk(page.children, node => { ids.push(node.id); }); }
  for (const id of ids) {
    const expected = locate(doc, id), actual = locateInEditor(doc, id);
    assert.deepEqual(actual, expected, `ubicación: ${id}`);
    if (expected) {
      assert.equal(actual!.node, expected.node);
      assert.equal(actual!.parent, expected.parent);
      assert.equal(actual!.siblings, expected.siblings);
      assert.equal(actual!.page, expected.page);
    }
    assert.deepEqual(findResolvedInEditor(doc, id), findResolved(doc, id), `resolución: ${id}`);
    assert.equal(isLockedInEditor(doc, id), lockedReference(doc, id), `bloqueo: ${id}`);
    assert.equal(isLocked(doc, id), lockedReference(doc, id), `fachada: ${id}`);
  }
}

test("ubicación y bloqueo conservan paridad entre páginas, ancestros, slots e internos", () => {
  const doc = fixture();
  assertParity(doc);
  assert.equal(isLockedInEditor(doc, "leaf"), true, "locked:false no desbloquea un ancestro");
  assert.equal(isLockedInEditor(doc, "instance/missing"), true, "el interno ausente hereda de la instancia");
  assert.equal(isLockedInEditor(doc, "other-instance/missing"), false);
  assert.equal(isLockedInEditor(doc, "other-instance/label"), false, "el bloqueo interno conserva la herencia de la instancia raíz, no del template expandido");
  assert.deepEqual(unlockedPath(doc, ["locked", "instance", "instance/label"]), []);
  assert.deepEqual(unlockedPath(doc, ["other-instance", "other-instance/label"]), ["other-instance", "other-instance/label"]);
  const expanded = findResolvedInEditor(doc, "instance");
  assert.equal(expanded?.type, "frame", "también se expande el id directo de la instancia");
  assert.equal(findResolvedInEditor(doc, "instance/label")?.text, "Override");
  assert.equal(findResolvedInEditor(doc, "slot-child"), locate(doc, "slot-child")?.node);
});

test("cada snapshot reconstruye topología y bloqueo sin alterar snapshots anteriores ni el dominio mutable", () => {
  const first = fixture();
  assertParity(first);
  const unlocked = applyOps(first, [{ op: "update", id: "locked", props: { locked: false } }]).doc;
  assert.equal(locate(first, "other-root")?.node, locate(unlocked, "other-root")?.node, "COW comparte una raíz intacta");
  assertParity(unlocked);
  assert.equal(isLockedInEditor(unlocked, "leaf"), false);
  assert.equal(isLockedInEditor(first, "leaf"), true);
  const moved = applyOps(unlocked, [{ op: "move", id: "leaf", parent: "other-root" }]).doc;
  assertParity(moved);
  assert.equal(locateInEditor(moved, "leaf")?.page.id, "second");
  assert.equal(locateInEditor(unlocked, "leaf")?.parent?.id, "nested");
  const deleted = applyOps(moved, [{ op: "delete", id: "leaf" }, { op: "insert", page: "second", node: { id: "new", type: "rect" } }]).doc;
  assertParity(deleted, ["leaf"]);
  assert.equal(locateInEditor(deleted, "leaf"), null);
  assert.ok(locateInEditor(moved, "leaf"));
  for (const snapshot of [first, unlocked, moved]) assertParity(snapshot);
  const mutable = cloneDocumentData(deleted);
  assert.equal(locate(mutable, "late"), null);
  mutable.pages[0]!.children.push({ id: "late", type: "rect" });
  assert.equal(locate(mutable, "late")?.node.id, "late", "locate canónico continúa admitiendo mutaciones");
});

test("un cambio de ancestro invalida el bloqueo aunque el hijo conserve identidad", () => {
  const first = fixture();
  assert.equal(isLockedInEditor(first, "leaf"), true);
  const locked = locate(first, "locked")!.node;
  const second = { ...first, pages: first.pages.map(page => ({ ...page, children: page.children.map(node => node === locked ? { ...node, locked: false } : node) })) };
  assert.equal(locateInEditor(second, "leaf")?.node, locateInEditor(first, "leaf")?.node);
  assert.equal(isLockedInEditor(second, "leaf"), false);
  assert.equal(isLockedInEditor(first, "leaf"), true);
  assertParity(second);
});

test("las búsquedas repetidas de nodos reales no vuelven a recorrer el árbol", () => {
  const doc = blankDocument("Lecturas");
  let reads = 0;
  const children: JavNode[] = [{ id: "child", type: "rect" }];
  doc.pages[0]!.children.push({ id: "root", type: "frame", get children() { reads++; return children; } });
  assert.equal(locateInEditor(doc, "child")?.node, children[0]);
  const afterIndex = reads;
  for (let i = 0; i < 100; i++) {
    assert.equal(locateInEditor(doc, "child")?.node, children[0]);
    assert.equal(findResolvedInEditor(doc, "child"), children[0]);
    assert.equal(isLockedInEditor(doc, "child"), false);
    assert.equal(findResolvedInEditor(doc, "missing"), null);
  }
  assert.equal(reads, afterIndex);
});

test("consultar otra vez una instancia o un interno ausente no repite su expansión", () => {
  const doc = blankDocument("Expansiones");
  let reads = 0;
  const children: JavNode[] = [{ id: "label", type: "text", text: "Hola" }];
  doc.pages[0]!.children.push(
    { id: "component", type: "frame", reusable: true, get children() { reads++; return children; } },
    { id: "instance", type: "instance", ref: "component" },
  );
  locateInEditor(doc, "instance");
  for (const id of ["instance", "instance/label", "instance/missing"]) {
    const before = reads;
    const expected = findResolvedInEditor(doc, id);
    assert.ok(reads > before, `la primera consulta expande: ${id}`);
    const afterExpansion = reads;
    for (let i = 0; i < 10; i++) assert.deepEqual(findResolvedInEditor(doc, id), expected);
    assert.equal(reads, afterExpansion, `no se reexpande: ${id}`);
  }
});

test("las expansiones quedan ligadas al snapshot completo de overrides, propiedades, componentes, slots y variables", () => {
  const base = applyVariablesPatch(fixture(), { variables: { "test.size": { type: "number", value: 16 } } }).doc;
  let current = applyOps(base, [
    { op: "update", id: "component", props: { componentProps: [{ id: "caption", name: "Texto", type: "text", default: "Defecto" }] } },
    { op: "update", id: "label", props: { bind: { text: "caption" }, fontSize: "$test.size" } },
    { op: "update", id: "other-instance", props: { propValues: { caption: "Propiedad inicial" } } },
  ]).doc;
  const snapshots: JavDocument[] = [];
  const record = () => { assertParity(current, ["instance/label", "other-instance/label", "instance/slot"]); snapshots.push(current); };
  record();
  assert.equal(findResolvedInEditor(current, "instance/label")?.text, "Override");
  current = applyOps(current, [{ op: "update", id: "instance", props: { overrides: { label: { text: "Override nuevo" } } } }]).doc;
  record();
  assert.equal(findResolvedInEditor(current, "instance/label")?.text, "Override nuevo");
  current = applyOps(current, [{ op: "update", id: "other-instance", props: { propValues: { caption: "Propiedad nueva" } } }]).doc;
  record();
  assert.equal(findResolvedInEditor(current, "other-instance/label")?.text, "Propiedad nueva");
  current = applyOps(current, [{ op: "update", id: "component", props: { width: 500 } }]).doc;
  record();
  assert.equal(findResolvedInEditor(current, "instance")?.width, 500);
  current = applyOps(current, [{ op: "insert", parent: "instance/slot", node: { id: "new-slot-child", type: "rect", width: 20, height: 20 } }]).doc;
  record();
  assert.deepEqual(findResolvedInEditor(current, "instance/slot")?.children?.map(node => node.id), ["slot-child", "new-slot-child"]);
  current = applyVariablesPatch(current, { variables: { "test.size": { type: "number", value: 32 } } }).doc;
  record();
  assert.equal(resolveNumber(current, findResolvedInEditor(current, "other-instance/label")?.fontSize), 32);
  for (const snapshot of snapshots) assertParity(snapshot, ["instance/label", "other-instance/label", "instance/slot"]);
  assert.equal(resolveNumber(snapshots[0]!, findResolvedInEditor(snapshots[0]!, "other-instance/label")?.fontSize), 16);
  assert.equal(findResolvedInEditor(snapshots[0]!, "instance/label")?.text, "Override");
  assert.equal(findResolvedInEditor(snapshots[0]!, "other-instance/label")?.text, "Propiedad inicial");
});

test("muchos hermanos: la posición sale de una tabla por lista, no de recorrer los hermanos en cada consulta", () => {
  // Hallazgo de la revisión cruzada (docs/perf/HISTORY.md): `indexOf` por consulta hacía O(N²) al ubicar una
  // selección grande de raíces tras cada snapshot.
  const doc = blankDocument("Hermanos");
  const roots: JavNode[] = Array.from({ length: 3000 }, (_, i) => ({ id: `r${i}`, type: "rect", width: 1, height: 1 }));
  let scans = 0;
  Object.defineProperty(roots, "indexOf", { value: (...args: Parameters<JavNode[]["indexOf"]>) => { scans++; return Array.prototype.indexOf.apply(roots, args); } });
  doc.pages[0]!.children = roots;
  for (let i = 0; i < roots.length; i++) {
    const at = locateInEditor(doc, `r${i}`)!;
    assert.equal(at.index, i);
    assert.equal(at.siblings, roots);
    assert.equal(at.node, roots[i]);
  }
  assert.equal(scans, 0);
});
