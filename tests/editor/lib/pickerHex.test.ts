import assert from "node:assert/strict";
import { test } from "node:test";
import { pickerHex } from "../../../src/editor/lib/color.ts";

test("el selector nativo recibe #rrggbb también de formas cortas o con transparencia", () => {
  assert.equal(pickerHex("#f00"), "#ff0000");
  assert.equal(pickerHex("#F00A"), "#FF0000");
  assert.equal(pickerHex("#12345680"), "#123456");
  assert.equal(pickerHex("#abcdef"), "#abcdef");
  assert.equal(pickerHex(12), null);
});
