import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { cloneDocumentData } from "../../../src/core/model/clone.ts";
import { CODE_LIMITS, CodeLayerSchema, codeLayerExpected, codeLayerRoots, codeViewport } from "../../../src/core/model/codeLayer.ts";
import { parseNodeInput, parseUpdateProps, repairDocument, validateDocument } from "../../../src/core/model/schema.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";

const code = { kind: "react" as const, source: "throw new Error('source must stay inert'); export default () => null", props: { count: 0, enabled: false, nested: [null, "é"] } };
function fixture(): JavDocument {
  const doc = starterDocument();
  doc.pages[0]!.children = [{ id: "root", type: "frame", width: 320, height: 200, code, children: [{ id: "child", type: "frame" }] }, { id: "other", type: "frame" }];
  return cloneDocumentData(doc);
}
function expectedUpdate(expectedCodeLayer: unknown, props: unknown): Op {
  return { op: "update", id: "root", expectedCodeLayer, props } as Op;
}

test("code layers accept inert source and nested JSON without coercion", () => {
  const node = parseNodeInput({ type: "frame", code }, "node");
  assert.deepEqual(node.code, code);
  assert.doesNotThrow(() => validateDocument(fixture()));
  assert.doesNotThrow(() => parseUpdateProps({ code: { kind: "generator", source: "export default () => []" } }));
});

test("a variant-set root is a component definition, not an executable code viewport", () => {
  const doc = fixture(), root = doc.pages[0]!.children[0]!;
  root.variantSet = { axes: [{ id: "size", name: "Size", values: ["sm"] }] };
  root.children = [{ id: "sm", type: "frame", reusable: true, variant: { size: "sm" } }];
  assert.equal(codeLayerRoots(doc).includes(root), false);
  assert.throws(() => validateDocument(doc), /code/);
});

test("code schema rejects malformed source, mode and hostile JSON props", () => {
  const cycle: Record<string, unknown> = {}; cycle.self = cycle;
  let getterInvoked = false;
  const accessor = Object.defineProperty({}, "secret", { enumerable: true, get() { getterInvoked = true; throw new Error("getter invoked"); } });
  const invalidProps = [null, [], "text", { n: Infinity }, { n: NaN }, { n: undefined }, { n: 1n }, { n() {} }, { n: new Date() }, { n: new (class Value {})() }, cycle, accessor,
    JSON.parse('{"nested":[{"__proto__":1}]}'), JSON.parse('{"constructor":1}'), { nested: { prototype: 1 } }];
  for (const props of invalidProps) assert.equal(CodeLayerSchema.safeParse({ ...code, props }).success, false);
  assert.equal(getterInvoked, false);
  for (const value of [{ ...code, kind: "html" }, { ...code, source: "" }, { ...code, source: "x".repeat(65537) }, { ...code, extra: true }])
    assert.throws(() => parseUpdateProps({ code: value }));
});

test("code props enforce serialized UTF8 byte and depth boundaries", () => {
  assert.doesNotThrow(() => parseUpdateProps({ code: { ...code, source: "x".repeat(65536), props: { x: "é".repeat(8188) } } }));
  assert.throws(() => parseUpdateProps({ code: { ...code, props: { x: "é".repeat(8189) } } }));
  assert.throws(() => parseUpdateProps({ code: { ...code, props: { list: Array(6000).fill(null) } } }));
  let nested: unknown = 0;
  for (let i = 0; i < 8; i++) nested = { n: nested };
  assert.doesNotThrow(() => parseUpdateProps({ code: { ...code, props: nested } }));
  assert.throws(() => parseUpdateProps({ code: { ...code, props: { n: { n: nested } } } }));
});

test("code is confined to visible root frames outside library pages and reusable components", () => {
  for (const change of [{ visible: false }, { note: true }, { reusable: true }, { type: "rect" }]) {
    const doc = fixture(); Object.assign(doc.pages[0]!.children[0]!, change);
    assert.throws(() => validateDocument(doc), /code/);
  }
  const nested = fixture(); nested.pages[0]!.children[1]!.children = [nested.pages[0]!.children.shift()!];
  assert.throws(() => validateDocument(nested), /code/);
  const library = fixture(); library.pages[0]!.library = "lib-abcdefgh12";
  assert.throws(() => validateDocument(library), /code/);
  assert.throws(() => parseNodeInput({ type: "group", code, children: [] }, "node"));
  assert.throws(() => parseUpdateProps({ breakpoints: { mobile: { code } } }));
  assert.throws(() => parseUpdateProps({ overrides: { child: { code } } }));
});

test("final batch rejects hiding, nesting or changing code roots atomically and permits explicit removal", () => {
  const doc = fixture(), before = JSON.stringify(doc);
  for (const ops of [
    [{ op: "update", id: "root", props: { visible: false } }],
    [{ op: "update", id: "root", props: { note: true } }],
    [{ op: "update", id: "root", props: { reusable: true } }],
    [{ op: "move", id: "root", parent: "other" }],
    [{ op: "update", id: "child", props: { code } }],
  ] as Op[][]) {
    assert.throws(() => applyOps(doc, ops), /code/);
    assert.equal(JSON.stringify(doc), before);
  }
  const moved = applyOps(doc, [{ op: "move", id: "root", parent: "other" }, { op: "update", id: "root", props: { code: null } }]).doc;
  assert.doesNotThrow(() => validateDocument(moved));
});

test("expectedCodeLayer checks original source, preserves concurrent drafts and all-or-nothing writes", () => {
  const doc = fixture(), expected = codeLayerExpected(locate(fixture(), "root")!.node);
  const concurrent = applyOps(doc, [{ op: "update", id: "root", props: { code: { ...code, source: "export default () => 1" } } }]).doc;
  assert.throws(() => applyOps(concurrent, [{ op: "update", id: "other", props: { name: "must not persist" } }, expectedUpdate(expected, { code })]), /cambi/);
  assert.equal(locate(concurrent, "other")!.node.name, undefined);
  assert.throws(() => applyOps(doc, [expectedUpdate(1, { code })]), /cambi/);
  const saved = applyOps(doc, [expectedUpdate(expected, { code: { ...code, source: "export default () => 2" } }), expectedUpdate(expected, { name: "same original" })]).doc;
  assert.equal(locate(saved, "root")!.node.name, "same original");
  const empty = fixture(); delete empty.pages[0]!.children[0]!.code;
  assert.doesNotThrow(() => applyOps(empty, [expectedUpdate("null", { code })]));
});

test("repair retains valid code and drops malformed, misplaced and forbidden overrides", () => {
  const doc = fixture();
  doc.pages[0]!.children.push({ id: "bad", type: "frame", code: { ...code, props: { nope: Infinity } } } as JavNode);
  doc.pages[0]!.children[0]!.children = [{ id: "nested", type: "frame", code }];
  doc.pages[0]!.children.push({ id: "hidden", type: "frame", visible: false, code }, { id: "component", type: "frame", reusable: true, code, children: [{ id: "label", type: "text", text: "Label" }] });
  doc.pages[0]!.children.push({ id: "instance", type: "instance", ref: "component", overrides: { label: { code } } });
  doc.pages.push({ id: "library", name: "Library", library: "lib-abcdefgh12", children: [{ id: "library-root", type: "frame", code }] });
  const dropped = repairDocument(doc);
  for (const id of ["bad", "nested", "hidden", "component", "library-root"]) {
    assert.equal(locate(doc, id)!.node.code, undefined);
    assert.ok(dropped.includes(`${id}.code`), id);
  }
  assert.deepEqual(locate(doc, "root")!.node.code, code);
  assert.equal(locate(doc, "instance")!.node.overrides, undefined);
  assert.doesNotThrow(() => validateDocument(doc));
});

test("duplicate and JSON save/reopen preserve independent inert source and props", () => {
  const doc = fixture(), before = JSON.stringify(doc);
  const result = applyOps(doc, [{ op: "duplicate", id: "root" }]).doc;
  const copy = result.pages[0]!.children[1]! as JavNode & { code: typeof code };
  assert.deepEqual(copy.code, code);
  copy.code.props.count = 9;
  assert.equal(JSON.stringify(doc), before);
  assert.notEqual(copy.id, "root");
  const reopened = validateDocument(JSON.parse(JSON.stringify(result)));
  assert.deepEqual((reopened.pages[0]!.children[1]! as typeof copy).code, copy.code);
});

test("eligible roots and fixed execution viewport have no side effects", () => {
  const doc = fixture();
  doc.pages[0]!.children.push({ id: "hidden", type: "frame", visible: false }, { id: "note", type: "frame", note: true }, { id: "component", type: "frame", reusable: true });
  doc.pages.push({ id: "library", name: "Library", library: "lib-abcdefgh12", children: [{ id: "library-root", type: "frame" }] });
  const configured = JSON.stringify(doc);
  assert.deepEqual(codeLayerRoots(doc).map(node => node.id), ["root", "other"]);
  assert.deepEqual(codeViewport(locate(doc, "root")!.node), { width: 320, height: 200 });
  assert.deepEqual(codeViewport({ id: "edge", type: "frame", width: 1, height: CODE_LIMITS.maxSide }), { width: 1, height: 1920 });
  for (const width of [undefined, "hug", "fill", 0, 1921, 1.5, NaN, Infinity])
    assert.throws(() => codeViewport({ id: "viewport", type: "frame", width, height: 100 } as JavNode), /enteros fijos/);
  for (const height of [undefined, "hug", "fill", 0, 1921, 1.5, NaN, Infinity])
    assert.throws(() => codeViewport({ id: "viewport", type: "frame", width: 100, height } as JavNode), /enteros fijos/);
  assert.equal(JSON.stringify(doc), configured);
});
