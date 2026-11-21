import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { validateDocument } from "../../../src/core/model/schema.ts";
import { locate } from "../../../src/core/model/tree.ts";
import { prototypeStep, prototypeStart, activePrototypeFrame } from "../../../src/core/model/prototype.ts";
const link = { trigger: "click", action: "navigate", targetId: "b" } as const;
function fixture() {
  const d = starterDocument(); d.pages[0]!.children = [];
  return applyOps(d, [{ op: "insert", node: { id: "a", type: "frame", prototype: [link], children: [{ id: "hot", type: "rect" }] } },
    { op: "insert", node: { id: "b", type: "frame" } }]).doc;
}
test("prototype: final batch validation, broken references survive deletion and roundtrip", () => {
  const d = fixture(); validateDocument(JSON.parse(JSON.stringify(d)));
  const broken = applyOps(d, [{ op: "delete", id: "b" }]).doc;
  validateDocument(broken);
  assert.deepEqual(locate(broken, "a")!.node.prototype, [link]);
  assert.throws(() => applyOps(d, [{ op: "update", id: "hot", props: { prototype: [{ ...link, targetId: "missing" }] } }]), /prototype/);
  assert.equal(locate(d, "hot")!.node.prototype, undefined);
});
test("prototype: strict combinations, limits, concrete sources and overrides", () => {
  const d = fixture();
  for (const prototype of [[{ ...link, code: "alert(1)" }], [link, link], [{ ...link, delayMs: 100 }],
    [{ trigger: "afterDelay", action: "back", delayMs: 99 }], [{ trigger: "click", action: "back", targetId: "b" }]]) {
    assert.throws(() => applyOps(d, [{ op: "update", id: "hot", props: { prototype } }]));
  }
  assert.throws(() => applyOps(d, [{ op: "insert", node: { type: "rect", prototype: [link] } }]), /prototype/);
});
test("prototype: duplicate page remaps internal destinations, duplicate frame prunes external links", () => {
  const d = fixture();
  const copy = applyOps(d, [{ op: "duplicatePage", page: d.pages[0]!.id }]).doc.pages[1]!;
  assert.equal(copy.children[0]!.prototype![0]!.targetId, copy.children[1]!.id);
  const result = applyOps(d, [{ op: "duplicate", id: "a", as: "copy" }]);
  assert.deepEqual(locate(result.doc, result.bindings.copy!)!.node.prototype ?? [], []);
});
test("prototype: navigate, overlay, back, broken targets, bounded stack and restart", () => {
  const d = fixture(), s = prototypeStart(d, "a");
  assert.equal(activePrototypeFrame(s), "a");
  const overlay = prototypeStep(d, s, { ...link, action: "overlay" });
  assert.equal(overlay.base, "a"); assert.equal(activePrototypeFrame(overlay), "b");
  assert.deepEqual(prototypeStep(d, overlay, { trigger: "click", action: "back" }), s);
  assert.equal(prototypeStep(d, s, { ...link, targetId: "missing" }), s);
  assert.equal(prototypeStep(d, s, { trigger: "click", action: "back" }), s);
  assert.equal(prototypeStep(d, s, link).base, "b");
  let many = s; for (let i = 0; i < 100; i++) many = prototypeStep(d, many, { ...link, action: "overlay" });
  assert.ok(many.overlays.length <= 16); assert.ok(many.history.length <= 100);
});

test("prototype: imported origins outside a frame rejected, repair preserves valid links", async () => {
  const { repairDocument } = await import("../../../src/core/model/schema.ts");
  const d = fixture();
  d.pages[0]!.children.push({ id: "outside", type: "rect", prototype: [link] });
  assert.throws(() => validateDocument(d), /prototype/);
  repairDocument(d);
  assert.equal(locate(d, "outside")!.node.prototype, undefined);
  assert.deepEqual(locate(d, "a")!.node.prototype, [link]);
});

test("prototype: copy across documents remaps closed graph and removes external collisions", async () => {
  const { pasteOps, CLIPBOARD_MARK } = await import("../../../src/core/operations/edit.ts");
  const { planPaste } = await import("../../../src/core/operations/pastePlan.ts");
  const d = fixture(), nodes = d.pages[0]!.children;
  const dest = starterDocument(); dest.pages[0]!.children = [{ id: "b", type: "frame", name: "Unrelated collision" }];
  const payload: import("../../../src/core/operations/edit.ts").ClipboardPayload = { kind: CLIPBOARD_MARK, nodes, bounds: {}, source: { docId: "source", name: "Source" } };
  const copied = applyOps(dest, planPaste(dest, "destination", payload, null, 0, "keep").ops).doc.pages[0]!.children;
  assert.equal(copied[1]!.prototype![0]!.targetId, copied[2]!.id);
  assert.notEqual(copied[1]!.prototype![0]!.targetId, "b");
  const one = applyOps(dest, pasteOps(dest, { ...payload, nodes: [nodes[0]!] }, null, 0)).doc.pages[0]!.children[1]!;
  assert.equal(one.prototype, undefined);
});

test("prototype: all concrete node kinds support links; instance overrides cannot inject them", () => {
  let d = fixture();
  d = applyOps(d, [{ op: "insert", parent: "a", node: { id: "g", type: "group", prototype: [link], children: [{ type: "rect", width: 10, height: 10 }] } },
    { op: "insert", parent: "a", node: { id: "path", type: "path", width: 20, height: 20, paths: "M0 0 L20 20", prototype: [link] } },
    { op: "insert", node: { id: "comp", type: "frame", reusable: true, children: [{ id: "c-child", type: "rect" }] } },
    { op: "insert", parent: "a", node: { id: "inst", type: "instance", ref: "comp", prototype: [link] } },
  ]).doc;
  assert.throws(() => applyOps(d, [{ op: "update", id: "inst/c-child", props: { prototype: [link] } }]), /prototype/);
  validateDocument(d);
});

test("prototype: instances do not inherit component links, explicit instance link survives resolution", async () => {
  const { expandInstance } = await import("../../../src/core/render/resolve.ts");
  const d = fixture();
  d.pages[0]!.children.push({ id: "component", type: "frame", reusable: true, prototype: [link], children: [{ id: "comp-hot", type: "rect", prototype: [link] }] });
  const instance = { id: "instance", type: "instance", ref: "component" } as const;
  const resolved = expandInstance(d, instance)!;
  assert.equal(resolved.prototype, undefined); assert.equal(resolved.children![0]!.prototype, undefined);
  assert.deepEqual(expandInstance(d, { ...instance, prototype: [link] })!.prototype, [link]);
});

test('prototype: removing the last link then adding nested links revalidates the current document', () => {
  const cleared = applyOps(fixture(), [{ op: 'update', id: 'a', props: { prototype: null } }]).doc;
  const linked = applyOps(cleared, [{ op: 'update', id: 'hot', props: { prototype: [link] } }]).doc;
  assert.deepEqual(locate(linked, 'hot')!.node.prototype, [link]);
  assert.throws(() => applyOps(cleared, [{ op: 'update', id: 'hot', props: { prototype: [{ ...link, targetId: 'missing' }] } }]), /prototype: destino/);
  assert.throws(() => applyOps(linked, [{ op: 'update', id: 'a', props: { visible: false } }]), /prototype: origen/);
});
