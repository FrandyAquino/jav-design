import assert from "node:assert/strict";
import { test } from "node:test";
import { fitsSocket, MAX_IMPORT_MESSAGE_BYTES } from "../../src/core/editorProtocol.ts";

test("fitsSocket cuenta bytes UTF-8, no caracteres", () => {
  assert.ok(fitsSocket("x".repeat(1000)));
  assert.ok(fitsSocket("x".repeat(MAX_IMPORT_MESSAGE_BYTES)));
  assert.ok(!fitsSocket("x".repeat(MAX_IMPORT_MESSAGE_BYTES + 1)));
  assert.ok(!fitsSocket("ñ".repeat(MAX_IMPORT_MESSAGE_BYTES / 2 + 1)));
  assert.ok(fitsSocket("ñ".repeat(MAX_IMPORT_MESSAGE_BYTES / 2)));
});
