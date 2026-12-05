import assert from "node:assert/strict";
import { test } from "node:test";
import { livePorts } from "../../../src/server/web/livePorts.ts";

test("livePorts: has, size e iteración leen los puertos actuales en cada acceso", () => {
  let current: number[] = [4573];
  let reads = 0;
  const ports = livePorts(() => {
    reads++;
    return current;
  });
  assert.equal(ports.has(4573), true);
  assert.equal(ports.has(5173), false);
  assert.equal(ports.size, 1);
  assert.deepEqual([...ports], [4573]);
  // El puerto real se conoce al escuchar: la misma vista lo ve sin recrearla.
  current = [4573, 5173, 5173];
  assert.equal(ports.has(5173), true);
  assert.equal(ports.size, 2);
  assert.deepEqual([...ports].sort(), [4573, 5173]);
  assert.deepEqual([...ports.values()].sort(), [4573, 5173]);
  const seen: number[] = [];
  ports.forEach((p) => seen.push(p));
  assert.deepEqual(seen.sort(), [4573, 5173]);
  current = [];
  assert.equal(ports.size, 0);
  assert.equal(ports.has(4573), false);
  assert.deepEqual([...ports], []);
  assert.ok(reads >= 10, "cada acceso vuelve a leer");
});
