import assert from "node:assert/strict";
import { test } from "node:test";
import { withRequestDeadline, RequestTimeoutError } from "../../../src/editor/services/requestDeadline.ts";

test("pending network requests time out and abort without retrying", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0, observed: AbortSignal | undefined;
  const result = withRequestDeadline(signal => { calls++; observed = signal; return new Promise(() => {}); });
  const rejected = assert.rejects(result, RequestTimeoutError);
  t.mock.timers.tick(30_000);
  await rejected;
  assert.equal(calls, 1);
  assert.equal(observed?.aborted, true);
});

test("deadline releases pending work when the owning panel aborts", async () => {
  const owner = new AbortController();
  let observed: AbortSignal | undefined;
  const result = withRequestDeadline(signal => { observed = signal; return new Promise(() => {}); }, owner.signal);
  const rejected = assert.rejects(result, /panel cerrado/);
  owner.abort(new Error("panel cerrado"));
  await rejected;
  assert.equal(observed?.aborted, true);
});

test("completed work clears its deadline instead of aborting a finished request", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let observed: AbortSignal | undefined;
  assert.equal(await withRequestDeadline(async signal => { observed = signal; return "done"; }), "done");
  t.mock.timers.tick(30_000);
  assert.equal(observed?.aborted, false);
});
