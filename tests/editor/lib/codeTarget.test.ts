import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { codeSelection } from "../../../src/editor/lib/codeTarget.ts";

const doc = {
  version: 2,
  name: "d",
  pages: [
    {
      id: "p",
      name: "P",
      children: [
        { type: "frame", id: "a", children: [{ type: "frame", id: "a1", children: [{ type: "text", id: "a2", text: "x" }] }] },
        { type: "instance", id: "i", ref: "c" },
      ],
    },
  ],
} as unknown as JavDocument;

test("codeSelection: sin descendientes de otra capa seleccionada, sin repetidos ni ids perdidos; hijo de instancia sube", () => {
  assert.deepEqual(codeSelection(doc, ["a2", "a", "a1", "a", "nada"]), { ids: ["a"], widened: false });
  assert.deepEqual(codeSelection(doc, ["i/hijo", "a1"]), { ids: ["i", "a1"], widened: true });
  assert.deepEqual(codeSelection(doc, []), { ids: [], widened: false });
});
