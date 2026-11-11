import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { exportCode } from "../../../src/core/export/code.ts";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";

test("configurar transición no altera ninguna exportación de código", () => {
  const doc = blankDocument("Transiciones");
  doc.pages[0]!.children.push({ id: "f", type: "frame", width: 200, height: 100, fill: "#fff" });
  const plain = structuredClone(doc);
  doc.pages[0]!.children[0]!.slideTransition = { kind: "smart", durationMs: 1731 };
  assert.equal(exportHtml(doc, "f"), exportHtml(plain, "f"));
  for (const format of ["html-css", "html-tailwind", "react-tailwind"] as const) {
    assert.deepEqual(exportCode(doc, { ids: ["f"] }, format), exportCode(plain, { ids: ["f"] }, format));
  }
});
