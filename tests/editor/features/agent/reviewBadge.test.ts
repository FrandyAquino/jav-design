import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewBadge } from "../../../../src/editor/features/agent/reviewBadge.ts";

test("#61 cero, una y tres rondas se distinguen por texto, sin color ni puntero", () => {
  const [zero, one, three] = [0, 1, 3].map((n) => reviewBadge(n, null)!);
  assert.deepEqual([zero.short, one.short, three.short], ["×0", "×1", "×3"]);
  assert.deepEqual([zero.long, one.long, three.long], ["Sin crítica", "1 ronda", "3 rondas"]);
  assert.equal(zero.label, "Crítica automática: desactivada");
  assert.equal(one.label, "Crítica automática: 1 ronda");
  assert.equal(three.label, "Crítica automática: 3 rondas");
});

test("#61 sin indicador cuando la crítica no aplica (Crítico o solo lectura)", () => {
  assert.equal(reviewBadge(2, "No aplica al Crítico"), null);
});
