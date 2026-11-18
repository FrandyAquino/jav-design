import assert from "node:assert/strict";
import { test } from "node:test";
import { ShareAnalyticsSessions } from "../../../src/server/share/analytics.ts";

test("pulses count only server elapsed time, ignore duplicates and reject other shares", () => {
  let now = 0;
  const sessions = new ShareAnalyticsSessions(() => now);
  const session = sessions.start("one");
  const initial = { views: 1, frames: [{ name: "Cover", milliseconds: 0 }, { name: "End", milliseconds: 0 }] };
  now = 1000;
  const p = { session, seq: 1, frame: 0, milliseconds: 5000 };
  const counted = sessions.pulse("one", p, initial)!;
  assert.equal(counted.frames[0]!.milliseconds, 1000);
  assert.equal(sessions.pulse("one", p, counted), null);
  now = 20_000;
  const later = sessions.pulse("one", { ...p, seq: 2, frame: 1 }, counted)!;
  assert.equal(later.frames[1]!.milliseconds, 5000);
  assert.throws(() => sessions.pulse("other", { ...p, seq: 3 }, later));
  assert.throws(() => sessions.pulse("one", { ...p, seq: 3, frame: -1 }, later));
  sessions.forget("one");
  assert.throws(() => sessions.pulse("one", { ...p, seq: 3 }, later));
});
