import assert from "node:assert/strict";
import { test } from "node:test";
import { formatElapsed } from "../../../../src/editor/features/agent/elapsed.ts";

test("formatElapsed: segundos, minutos, horas y días", () => {
  assert.equal(formatElapsed(0), "0s");
  assert.equal(formatElapsed(9), "9s");
  assert.equal(formatElapsed(59), "59s");
  assert.equal(formatElapsed(60), "1m 0s");
  assert.equal(formatElapsed(249), "4m 9s");
  assert.equal(formatElapsed(3599), "59m 59s");
  assert.equal(formatElapsed(3600), "1 h");
  assert.equal(formatElapsed(2 * 3600 + 5 * 60 + 30), "2 h 5 min");
  assert.equal(formatElapsed(24 * 3600 - 1), "23 h 59 min");
  assert.equal(formatElapsed(24 * 3600), "1 d");
  assert.equal(formatElapsed(3 * 86400 + 2 * 3600 + 59 * 60), "3 d 2 h");
  // El caso de las capturas: «13586392m 9s» → días.
  assert.equal(formatElapsed(13586392 * 60 + 9), "9434 d 23 h");
});

test("formatElapsed: valores raros no rompen el texto", () => {
  assert.equal(formatElapsed(-5), "0s");
  assert.equal(formatElapsed(Number.NaN), "0s");
  assert.equal(formatElapsed(Number.POSITIVE_INFINITY), "0s");
  assert.equal(formatElapsed(9.7), "9s");
});
