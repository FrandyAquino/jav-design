import assert from "node:assert/strict";
import { test } from "node:test";
import { codeToolResult } from "../../../src/server/code/mcpResult.ts";

test("code MCP returns a vision image plus session metadata, without base64 in text", () => {
  const result = codeToolResult({ docId: "doc", id: "frame", kind: "react", width: 100, height: 80, saved: false, sessionId: "session", src: "data:image/png;base64,cGl4ZWxz" });
  assert.deepEqual(result.content[1], { type: "image", data: "cGl4ZWxz", mimeType: "image/png" });
  const text = result.content[0];
  assert.equal(text?.type, "text");
  if (text?.type === "text") {
    assert.equal(JSON.parse(text.text).sessionId, "session");
    assert.doesNotMatch(text.text, /cGl4ZWxz|data:image/);
  }
});
