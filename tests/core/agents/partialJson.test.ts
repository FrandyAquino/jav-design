import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePartialJson } from "../../../src/core/agents/partialJson.ts";

const TEXT = new Set(["text"]);

test("partialJson: completo da lo mismo que JSON.parse", () => {
  const value = { a: [1, -2.5, 1e3, true, false, null, "ñ \"x\" \\ \n é"], b: { c: {} }, d: [] };
  assert.deepEqual(parsePartialJson(JSON.stringify(value)), { value, complete: true });
  assert.deepEqual(parsePartialJson(JSON.stringify(value, null, 2)), { value, complete: true });
});

test("partialJson: cualquier corte se puede leer y nunca inventa valores", () => {
  const full = { intent: "Hero", ops: [{ op: "insert", node: { type: "frame", width: 1440, fill: "#F4EFE6", clip: true, children: [{ type: "text", text: "Hola «ñ» \\ \"x\"", fontSize: 88 }] } }] };
  const source = JSON.stringify(full);
  const subset = (part: unknown, whole: unknown, path = ""): void => {
    if (Array.isArray(part)) return part.forEach((v, i) => subset(v, (whole as unknown[])[i], `${path}[${i}]`));
    if (part && typeof part === "object") {
      for (const [k, v] of Object.entries(part)) subset(v, (whole as Record<string, unknown>)[k], `${path}.${k}`);
      return;
    }
    if (path.endsWith(".text")) assert.ok(String(whole).startsWith(String(part)), path);
    else assert.equal(part, whole, path);
  };
  for (let i = 1; i < source.length; i++) {
    const { value, complete } = parsePartialJson(source.slice(0, i), TEXT);
    assert.equal(complete, false, `corte ${i}`);
    if (value !== undefined) subset(value, full);
  }
});

test("partialJson: número y cadena a medias se descartan, el texto abierto se conserva", () => {
  assert.deepEqual(parsePartialJson('{"width":14').value, {});
  assert.deepEqual(parsePartialJson('{"width":14,').value, { width: 14 });
  assert.deepEqual(parsePartialJson('{"fill":"#F4').value, {});
  assert.deepEqual(parsePartialJson('{"text":"Hola mu', TEXT).value, { text: "Hola mu" });
  assert.deepEqual(parsePartialJson('{"text":"a\\u00', TEXT).value, { text: "a" });
});

test("partialJson: basura y anidado sin fin lanzan; __proto__ es una clave más", () => {
  assert.throws(() => parsePartialJson("{x"));
  assert.throws(() => parsePartialJson("[".repeat(200)));
  const value = parsePartialJson('{"__proto__":{"x":1}}').value as object;
  assert.equal(Object.getPrototypeOf(value), Object.prototype);
  assert.ok(Object.hasOwn(value, "__proto__"));
});
