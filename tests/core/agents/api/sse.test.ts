import assert from "node:assert/strict";
import test from "node:test";
import { createSseParser, SseError } from "../../../../src/core/agents/api/sse.ts";

test("SSE: eventos partidos en cualquier byte, comentarios, CRLF y CR", () => {
  const raw = ": OPENROUTER PROCESSING\r\n\r\nevent: message_start\r\ndata: {\"a\":1}\r\n\r\ndata: uno\ndata: dos\n\nevent: x\rdata: y\r\r";
  for (let cut = 1; cut < raw.length; cut++) {
    const p = createSseParser();
    const evs = [...p.push(raw.slice(0, cut)), ...p.push(raw.slice(cut)), ...p.end()];
    assert.deepEqual(evs, [
      { event: "message_start", data: '{"a":1}' },
      { event: "", data: "uno\ndos" },
      { event: "x", data: "y" },
    ], `corte en ${cut}`);
  }
});

test("SSE: carácter a carácter y evento final sin línea en blanco", () => {
  const p = createSseParser();
  const out = [];
  for (const ch of "data: [DONE]") out.push(...p.push(ch));
  out.push(...p.end());
  assert.deepEqual(out, [{ event: "", data: "[DONE]" }]);
});

test("SSE: un evento o una línea gigante se cortan", () => {
  const p = createSseParser(32);
  assert.throws(() => p.push(`data: ${"x".repeat(40)}\n`), SseError);
  const q = createSseParser(32);
  assert.throws(() => q.push("x".repeat(40)), SseError);
});
