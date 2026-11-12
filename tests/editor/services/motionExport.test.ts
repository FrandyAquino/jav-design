import assert from "node:assert/strict";
import { test } from "node:test";
import { abortable } from "../../../src/editor/services/motionExport.tsx";
test("Motion abortable: pending API, abort-first, rejection and next work without stale continuation", async () => {
  const c = new AbortController();
  const never = new Promise<void>(() => {});
  const work = abortable(never, c.signal);
  c.abort(new Error("cancelled fixture"));
  await assert.rejects(work, /cancelled fixture/);
  assert.throws(
    () => abortable(Promise.resolve(1), c.signal),
    /cancelled fixture/,
  );
  await assert.rejects(
    abortable(
      Promise.reject(Error("encoder fixture")),
      new AbortController().signal,
    ),
    /encoder fixture/,
  );
  assert.equal(
    await abortable(Promise.resolve(42), new AbortController().signal),
    42,
  );
  let done!: (v: number) => void;
  const delayed = new Promise<number>((r) => {
    done = r;
  });
  const late = new AbortController();
  const result = abortable(delayed, late.signal);
  late.abort(Error("revision"));
  done(99);
  await assert.rejects(result, /revision/);
});
