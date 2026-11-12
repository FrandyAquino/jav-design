import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../../src/core/library/starter.ts";
import { PrototypeSession } from "../../../../src/editor/features/prototype/prototypeSession.ts";
import { activePrototypeFrame } from "../../../../src/core/model/prototype.ts";

test("timers: tree order, transition/restart/dispose invalidate already queued callbacks; only active layer", () => {
  const doc = starterDocument();
  doc.pages[0]!.children = [
    { id: "a", type: "frame", prototype: [{ trigger: "afterDelay", action: "overlay", targetId: "b", delayMs: 100 }], children: [
      { id: "child", type: "rect", prototype: [{ trigger: "afterDelay", action: "navigate", targetId: "c", delayMs: 100 }] },
    ] },
    { id: "b", type: "frame" }, { id: "c", type: "frame" },
  ];
  const callbacks: (() => void)[] = [], cancelled: unknown[] = [];
  const schedule = ((fn: () => void) => { callbacks.push(fn); return callbacks.length; }) as unknown as typeof setTimeout;
  const unschedule = ((id: unknown) => cancelled.push(id)) as typeof clearTimeout;
  const original = JSON.stringify(doc), session = new PrototypeSession(doc, "a", () => {}, schedule, unschedule);
  session.enter(); assert.equal(callbacks.length, 2);
  callbacks[0]!(); assert.equal(activePrototypeFrame(session.state), "b");
  callbacks[1]!(); assert.equal(activePrototypeFrame(session.state), "b"); assert.equal(callbacks.length, 2);
  session.restart(); assert.equal(activePrototypeFrame(session.state), "a"); assert.equal(callbacks.length, 4);
  callbacks[1]!(); assert.equal(activePrototypeFrame(session.state), "a");
  session.cancel(); callbacks[2]!(); callbacks[3]!(); assert.equal(activePrototypeFrame(session.state), "a");
  assert.equal(JSON.stringify(doc), original); assert.ok(cancelled.length >= 4);
});
