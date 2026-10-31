import assert from "node:assert/strict";
import { test } from "node:test";
import { positionWithin } from "../../../src/editor/lib/doc.ts";

test("positionWithin: relativo al contenedor, dividido por zoom y redondeado", () => {
  assert.deepEqual(positionWithin({ left: 150, top: 80 }, { left: 100, top: 100 }, 0.5), { x: 100, y: -40 });
  assert.deepEqual(positionWithin({ left: 10.4, top: 0 }, { left: 0, top: 0 }, 0), { x: 10, y: 0 });
});
