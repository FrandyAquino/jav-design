import assert from "node:assert/strict";
import { test } from "node:test";
import { cloneDocumentData } from "../../../src/core/model/clone.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";

function freeze(value: unknown) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
}

test("document clone preserves data and isolates every mutable container", () => {
  const source = blankDocument("Clone");
  source.variables.tint = { type: "color", value: "#ffffff", description: "Color" };
  source.pages[0]!.children = [{ id: "card", type: "frame", reusable: true, padding: [1, 2, 3, 4], radius: [1, 2, 3, 4],
    stroke: { color: "#ffffff", width: 1, sides: ["top"] }, shadow: { x: 1, y: 2, blur: 3, color: "#000000" },
    children: [{ id: "image", type: "image", src: `data:image/png;base64,${"A".repeat(100_000)}` }],
    overrides: { image: { opacity: 0.5, stroke: { color: "#000000", width: 2 } } },
  }];
  const expected = structuredClone(source);
  freeze(source);
  const copy = cloneDocumentData(source);
  assert.deepEqual(copy, expected);
  const check = (a: unknown, b: unknown) => {
    if (!a || typeof a !== "object") return;
    assert.notEqual(a, b);
    for (const key of Object.keys(a)) check((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]);
  };
  check(source, copy);
  copy.pages[0]!.children[0]!.children![0]!.src = "data:image/png;base64,BBBB";
  copy.pages[0]!.children[0]!.stroke!.sides!.push("bottom");
  copy.variables.tint!.value = "#000000";
  assert.deepEqual(source, expected);
});

test("clone treats prototype-shaped keys as own data, never setters", () => {
  const source = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"a":1},"undefinedValue":null}');
  const copy = cloneDocumentData(source);
  assert.deepEqual(copy, source);
  assert.equal(Object.getPrototypeOf(copy), Object.prototype);
  assert.equal(Object.hasOwn(copy, "__proto__"), true);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.deepEqual(Object.getOwnPropertyDescriptor(copy, "__proto__"), {
    value: { polluted: true }, writable: true, enumerable: true, configurable: true,
  });
});

test("clone copies only own enumerable string keys and keeps sparse arrays", () => {
  const source = Object.create({ inherited: { value: 1 } }) as Record<string | symbol, unknown>;
  source.own = { value: 2 };
  source[Symbol('private')] = 3;
  Object.defineProperty(source, 'hidden', { value: 4 });
  const copy = cloneDocumentData(source);
  assert.deepEqual(copy, { own: { value: 2 } });
  assert.notEqual(copy.own, source.own);
  const sparse = new Array<unknown>(3);
  sparse[2] = { value: 5 };
  const cloned = cloneDocumentData(sparse);
  assert.deepEqual(cloned, sparse);
  assert.equal(0 in cloned, false);
  assert.notEqual(cloned[2], sparse[2]);
});

test("image replacement, duplicate and a failed batch cannot mutate older revisions", () => {
  const source = blankDocument("Images");
  source.pages[0]!.children = [{ id: "image", type: "image", src: "data:image/png;base64,AAAA", width: 100, height: 100 }];
  freeze(source);
  const next = applyOps(source, [
    { op: "duplicate", id: "image", as: "copy" },
    { op: "update", id: "image", props: { src: "data:image/png;base64,BBBB" } },
  ]).doc;
  assert.equal(source.pages[0]!.children[0]!.src, "data:image/png;base64,AAAA");
  assert.equal(next.pages[0]!.children[0]!.src, "data:image/png;base64,BBBB");
  assert.equal(next.pages[0]!.children[1]!.src, "data:image/png;base64,AAAA");
  freeze(next);
  assert.throws(() => applyOps(next, [
    { op: "update", id: "image", props: { x: 42 } },
    { op: "delete", id: "missing" },
  ]));
  assert.equal(next.pages[0]!.children[0]!.x, undefined);
});
