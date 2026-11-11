import assert from "node:assert/strict";
import { test } from "node:test";
import { parseNodeInput, parseUpdateProps, NOT_OVERRIDABLE, repairDocument, validateDocument } from "../../../src/core/model/schema.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";

test("configuración acotada y cerrada, solo frames, sin overrides", () => {
  const config = { kind: "smart", durationMs: 400 };
  assert.deepEqual(parseNodeInput({ type: "frame", slideTransition: config }).slideTransition, config);
  for (const durationMs of [0, 79, 2001, Infinity, NaN]) assert.throws(() => parseUpdateProps({ slideTransition: { ...config, durationMs } }));
  assert.throws(() => parseUpdateProps({ slideTransition: { ...config, secret: "no" } }));
  assert.throws(() => parseUpdateProps({ slideTransition: { ...config, kind: "morph" } }));
  assert.throws(() => parseNodeInput({ type: "text", slideTransition: config }), /solo un frame/);
  assert.ok(NOT_OVERRIDABLE.includes("slideTransition"));
  assert.deepEqual(parseUpdateProps({ slideTransition: null }), { slideTransition: null });
});

test("ops revalidan el tipo y null elimina la configuración", () => {
  const doc = blankDocument("Transiciones");
  doc.pages[0]!.children.push({ id: "f", type: "frame" }, { id: "t", type: "text" });
  const config = { kind: "slide" as const, durationMs: 200 };
  assert.throws(() => applyOps(doc, [{ op: "update", id: "t", props: { slideTransition: config } }]), /solo un frame/);
  const updated = applyOps(doc, [{ op: "update", id: "f", props: { slideTransition: config } }]).doc;
  const cleared = applyOps(updated, [{ op: "update", id: "f", props: { slideTransition: null } }]).doc;
  assert.equal(cleared.pages[0]!.children[0]!.slideTransition, undefined);
  assert.equal(doc.pages[0]!.children[0]!.slideTransition, undefined);
});

test("importación y reparación conservan solo configuración válida; overrides se rechazan", () => {
  const config = { kind: "smart" as const, durationMs: 400 };
  assert.throws(() => parseNodeInput({ type: "instance", ref: "f", overrides: { f: { slideTransition: config } } }), /slideTransition/);
  assert.throws(() => parseUpdateProps({ overrides: { f: { slideTransition: config } } }), /slideTransition/);
  const doc = blankDocument("Reparar");
  doc.pages[0]!.children.push({ id: "f", type: "frame", slideTransition: config }, { id: "t", type: "text", slideTransition: config });
  assert.throws(() => validateDocument(doc), /solo un frame/);
  repairDocument(doc);
  assert.equal(doc.pages[0]!.children[1]!.slideTransition, undefined);
  assert.deepEqual(validateDocument(doc).pages[0]!.children[0]!.slideTransition, config);
});
