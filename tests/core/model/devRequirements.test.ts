import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { parseNodeInput, repairDocument, validateDocument } from "../../../src/core/model/schema.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { CLIPBOARD_MARK, pasteOps } from "../../../src/core/operations/edit.ts";
import { nextRequirementId, requirementLinks, requirementsKey } from "../../../src/core/model/devRequirements.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";

const base = (): JavDocument => {
  const doc = blankDocument("Req");
  doc.pages[0]!.children = [{ id: "f", type: "frame", children: [{ id: "cta", type: "text", text: "Comprar" }, { id: "img", type: "rect" }] }];
  return doc;
};
const reqs = [{ id: "r1", text: "El botón principal se ve sin desplazar", layer: "cta" }, { id: "r2", text: "Contraste AA" }];

test("valida forma, límites, texto inerte y tipo frame", () => {
  assert.deepEqual(parseNodeInput({ type: "frame", devRequirements: reqs }).devRequirements, reqs);
  assert.throws(() => parseNodeInput({ type: "rect", devRequirements: reqs }), /solo un frame/);
  assert.throws(() => parseNodeInput({ type: "frame", devRequirements: Array.from({ length: 6 }, (_, i) => ({ id: `r${i + 1}`, text: "x" })) }), /máximo 5/);
  assert.throws(() => parseNodeInput({ type: "frame", devRequirements: [{ id: "r1", text: "x".repeat(241) }] }));
  assert.throws(() => parseNodeInput({ type: "frame", devRequirements: [{ id: "r1", text: "a\nb" }] }));
  assert.throws(() => parseNodeInput({ type: "frame", devRequirements: [{ id: "r1", text: "   " }] }));
  assert.throws(() => parseNodeInput({ type: "frame", devRequirements: [{ id: "r1", text: "a" }, { id: "r1", text: "b" }] }), /repetidos/);
  assert.throws(() => parseNodeInput({ type: "frame", devRequirements: [{ id: "Bad", text: "a" }] }));
  // La aceptación nunca es un campo del documento.
  assert.throws(() => parseNodeInput({ type: "frame", devRequirements: [{ id: "r1", text: "a", accepted: true }] }));
});

test("update guarda, deshacer por snapshot y conflicto concurrente con expectedRequirements", () => {
  const doc = base();
  const saved = applyOps(doc, [{ op: "update", id: "f", expectedRequirements: requirementsKey(undefined), props: { devRequirements: reqs } }]).doc;
  assert.deepEqual(saved.pages[0]!.children[0]!.devRequirements, reqs);
  assert.equal(doc.pages[0]!.children[0]!.devRequirements, undefined, "el original (deshacer) no cambia");
  assert.throws(() => applyOps(saved, [{ op: "update", id: "f", expectedRequirements: "null", props: { devRequirements: null } }]), /requisitos cambiaron/);
  const cleared = applyOps(saved, [{ op: "update", id: "f", props: { devRequirements: null } }]).doc;
  assert.equal(cleared.pages[0]!.children[0]!.devRequirements, undefined);
  assert.throws(() => applyOps(base(), [{ op: "update", id: "cta", props: { devRequirements: reqs } }]), /solo un frame/);
});

test("duplicar remapea la capa enlazada y conserva ids de requisito", () => {
  const doc = base();
  doc.pages[0]!.children[0]!.devRequirements = reqs;
  const out = applyOps(doc, [{ op: "duplicate", id: "f" }]).doc;
  const copy = out.pages[0]!.children[1]!;
  const link = copy.devRequirements![0]!.layer!;
  assert.notEqual(link, "cta");
  assert.equal(copy.children!.find((c) => c.id === link)?.type, "text");
  assert.equal(requirementLinks(copy).get("r1")!.state, "linked");
  validateDocument(out);
});

test("pegar remapea y una capa fuera de la copia queda huérfana visible", () => {
  const doc = base();
  doc.pages[0]!.children[0]!.devRequirements = reqs;
  const out = applyOps(doc, pasteOps(doc, { kind: CLIPBOARD_MARK, nodes: [structuredClone(doc.pages[0]!.children[0]!)], bounds: {} } as never, null)).doc;
  const pasted = out.pages[0]!.children.at(-1)!;
  assert.equal(requirementLinks(pasted).get("r1")!.state, "linked");
  const broken = structuredClone(doc);
  broken.pages[0]!.children[0]!.children = broken.pages[0]!.children[0]!.children!.filter((c) => c.id !== "cta");
  assert.equal(requirementLinks(broken.pages[0]!.children[0]!).get("r1")!.state, "orphaned");
  assert.equal(requirementLinks(broken.pages[0]!.children[0]!).get("r2")!.state, "none");
});

test("documentos sin el campo quedan idénticos; repair quita el campo de tipos no frame", () => {
  const doc = base();
  const before = JSON.stringify(doc);
  validateDocument(doc);
  assert.equal(JSON.stringify(doc), before);
  const bad = base();
  (bad.pages[0]!.children[0]!.children![0] as unknown as Record<string, unknown>).devRequirements = reqs;
  repairDocument(bad);
  assert.equal(bad.pages[0]!.children[0]!.children![0]!.devRequirements, undefined);
});

test("ids nuevos libres y estables", () => {
  assert.equal(nextRequirementId([]), "r1");
  assert.equal(nextRequirementId([{ id: "r1", text: "a" }, { id: "r3", text: "b" }]), "r2");
});
