import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatItem } from "../../../../src/core/agents/chat.ts";
import { toolSteps } from "../../../../src/editor/features/agent/toolSteps.ts";

const steps = (...states: ChatItem["status"][]): ChatItem[] => states.map((status, i) => ({ id: i + 1, kind: "tool", tool: "jav_get_state", text: "", status, at: "" }));
const ids = (items: ChatItem[]) => items.map((i) => i.id);

test("plegado: los errores y lo que quedó sin confirmar siguen a la vista, además del último paso", () => {
  const view = toolSteps(steps("done", "unconfirmed", "done", "error", "done", "done"), false);
  assert.equal(view.collapsible, true);
  assert.deepEqual(ids(view.shown), [2, 4, 6]);
  assert.deepEqual([view.failed, view.unconfirmed], [1, 1]);
});

test("abierto o con tres pasos o menos se ven todos", () => {
  assert.equal(toolSteps(steps("done", "done", "done", "done"), true).shown.length, 4);
  const short = toolSteps(steps("done", "done", "unconfirmed"), false);
  assert.deepEqual([short.collapsible, short.shown.length], [false, 3]);
});
