import assert from "node:assert/strict";
import { test } from "node:test";
import { fileNameFromDisposition } from "../../../src/editor/services/fileDownload.ts";

test("usa filename* (UTF-8) antes que el respaldo ASCII", () => {
  assert.equal(fileNameFromDisposition(`attachment; filename="Diseno.jav"; filename*=UTF-8''Dise%C3%B1o.jav`, "x"), "Diseño.jav");
  assert.equal(fileNameFromDisposition(`attachment; filename="Diseno.jav"`, "x"), "Diseno.jav");
  assert.equal(fileNameFromDisposition(`attachment; filename*=UTF-8''%E0%A4%A`, "x.jav"), "x.jav");
  assert.equal(fileNameFromDisposition(null, "doc.jav"), "doc.jav");
});
