import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatThread } from "../../../../src/core/agents/chat.ts";
import { MAX_BUBBLES, RECENT_MS, bubbleList, noteFinished } from "../../../../src/editor/features/agent/bubblesModel.ts";

const thread = (id: string, over: Partial<ChatThread> = {}): ChatThread =>
  ({ id, provider: "claude", model: "m", title: id, agentName: id, status: "idle", items: [], sessions: {}, createdAt: "", updatedAt: "2026-01-01T10:00:00Z", ...over }) as ChatThread;

test("bubbleList: trabajando primero, luego los que acaban de terminar; tope de seis", () => {
  const threads = Object.fromEntries(
    Array.from({ length: 8 }, (_, i) => [`t${i}`, thread(`t${i}`, { status: i < 7 ? "running" : "error", updatedAt: `2026-01-01T10:00:0${i}Z` })]),
  );
  const list = bubbleList(threads, { t7: 1000 }, 2000);
  assert.equal(list.length, MAX_BUBBLES);
  assert.equal(list[0]!.id, "t6", "el más reciente arriba");
  assert.ok(list.every((b) => b.state === "running"));
  const few = bubbleList({ a: thread("a", { status: "running" }), b: thread("b", { status: "error" }), c: thread("c") }, { b: 1000 }, 2000);
  assert.deepEqual(few.map((b) => [b.id, b.state]), [["a", "running"], ["b", "error"]]);
  assert.equal(few[1]!.label, "b · terminó con un error. Abrir su conversación");
  assert.equal(bubbleList({ c: thread("c") }, { c: 0 }, RECENT_MS).length, 0, "caduca");
});

test("bubbleList: inicial y color del grupo", () => {
  const [b] = bubbleList({ x: thread("x", { agentName: "ñandú", status: "running", group: { id: "g1", mode: "split", index: 0, size: 2, color: 3 } as ChatThread["group"] }) }, {}, 0);
  assert.equal(b!.initial, "Ñ");
  assert.equal(b!.color, 3);
});

test("noteFinished: anota los que dejaron de trabajar y olvida los caducados o borrados", () => {
  const threads = { a: thread("a"), b: thread("b", { status: "running" }) };
  const f = noteFinished({}, new Set(["a", "b"]), threads, 100);
  assert.deepEqual(f, { a: 100 });
  assert.equal(noteFinished(f, new Set(), threads, 200), f, "sin cambios devuelve el mismo objeto");
  assert.deepEqual(noteFinished(f, new Set(), threads, 100 + RECENT_MS), {});
  assert.deepEqual(noteFinished(f, new Set(), { b: threads.b }, 200), {});
});
