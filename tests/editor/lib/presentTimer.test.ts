import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatClock, formatElapsed, msToNextSecond, startTimer, timerElapsed, toggleTimer,
} from "../../../src/editor/lib/presentTimer.ts";

test("cuenta, pausa y reanuda", () => {
  let t = startTimer(1000);
  assert.equal(timerElapsed(t, 4500), 3500);
  t = toggleTimer(t, 4500);
  assert.equal(t.startedAt, null);
  assert.equal(timerElapsed(t, 99999), 3500);
  t = toggleTimer(t, 100000);
  assert.equal(timerElapsed(t, 101000), 4500);
});

test("un reloj que retrocede no da negativos", () => {
  assert.equal(timerElapsed(startTimer(5000), 4000), 0);
});

test("msToNextSecond llega al siguiente segundo exacto", () => {
  const t = startTimer(0);
  assert.equal(msToNextSecond(t, 0), 1000);
  assert.equal(msToNextSecond(t, 250), 750);
  assert.equal(msToNextSecond(t, 999), 1);
  assert.equal(msToNextSecond(t, 1000), 1000);
  const paused = toggleTimer(startTimer(0), 1300);
  assert.equal(msToNextSecond(paused, 5000), 1000);
  const resumed = toggleTimer(paused, 9000);
  assert.equal(msToNextSecond(resumed, 9100), 600);
});

test("formatElapsed", () => {
  assert.equal(formatElapsed(0), "0:00");
  assert.equal(formatElapsed(999), "0:00");
  assert.equal(formatElapsed(59_000), "0:59");
  assert.equal(formatElapsed((12 * 60 + 34) * 1000), "12:34");
  assert.equal(formatElapsed((3600 + 2 * 60 + 3) * 1000), "1:02:03");
  assert.equal(formatElapsed(-5), "0:00");
  assert.equal(formatElapsed(NaN), "0:00");
});

test("formatClock", () => {
  assert.equal(formatClock(new Date(2026, 0, 1, 10, 42)), "10:42");
  assert.equal(formatClock(new Date(2026, 0, 1, 7, 5)), "07:05");
});
