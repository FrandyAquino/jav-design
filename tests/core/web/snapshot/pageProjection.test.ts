import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_STICKY_ANCHORS, readPageProjection } from "../../../../src/core/web/snapshot/pageProjection.ts";

test("valida identidad, anclas, límites y geometría que cruza al worker", () => {
  const p = { extent: 2190, viewportScroll: { x: 0, y: 0 }, owner: {
    id: 22, scroll: 760.25, growth: 1400, scrollRect: { x: 40, y: 760.25, w: 850, h: 2190 },
  }, sticky: [{ id: 23, dx: 0, dy: -760.25 }] };
  assert.deepEqual(readPageProjection(p), p);
  assert.equal(readPageProjection({ ...p, owner: { ...p.owner, id: 0 } }), null);
  assert.equal(readPageProjection({ ...p, owner: { ...p.owner, growth: 16001 } }), null);
  assert.equal(readPageProjection({ ...p, viewportScroll: { x: 0, y: Infinity } }), null);
  assert.equal(readPageProjection({ ...p, owner: { ...p.owner, scrollRect: { ...p.owner.scrollRect, y: 400 } } }), null);
  assert.equal(readPageProjection({ ...p, sticky: [{ id: 3, dx: Infinity, dy: 0 }] }), null);
  assert.equal(readPageProjection({ ...p, sticky: [...p.sticky, ...p.sticky] }), null);
  assert.equal(readPageProjection({ ...p, sticky: Array.from({ length: MAX_STICKY_ANCHORS + 1 }, (_, i) => ({ id: i + 1, dx: 0, dy: 0 })) }), null);
});
