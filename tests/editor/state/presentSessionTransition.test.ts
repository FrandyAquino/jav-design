import assert from "node:assert/strict";
import { test } from "node:test";
import { createSlideTransition, type SlideTransitionState } from "../../../src/editor/state/presentSessionTransition.ts";
import type { SessionDeps } from "../../../src/editor/state/presentSessionTypes.ts";

test("reduced motion activado durante la transición salta al final; callbacks cancelados no reviven", () => {
  let now = 0, reduced = false;
  let value: SlideTransitionState | null = null;
  const frames: (() => void)[] = [];
  const deps = { now: () => now, reducedMotion: () => reduced, requestFrame: (fn: () => void) => { frames.push(fn); return fn; }, cancelFrame: () => {} } as unknown as SessionDeps;
  const effect = createSlideTransition(deps, (v) => { value = v; });
  const from = { id: "a", type: "frame" as const };
  const to = { id: "b", type: "frame" as const, slideTransition: { kind: "slide" as const, durationMs: 400 } };
  effect.start(from, to);
  now = 200;
  frames.shift()!();
  assert.equal((value as SlideTransitionState | null)?.progress, .5);
  reduced = true;
  frames.shift()!();
  assert.equal(value, null);
  reduced = false;
  effect.start(from, to);
  const stale = frames.shift()!;
  effect.cancel();
  stale();
  assert.equal(value, null);
  assert.equal(frames.length, 0);
});
