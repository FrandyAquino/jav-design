import assert from "node:assert/strict";
import { test } from "node:test";
import { NUDGE_TRACK_MS, nudgeBase, recordNudge, settleNudge, type NudgeTrack } from "../../../src/editor/lib/nudgeTrack.ts";

test("pulsaciones sin eco: cada una parte de la anterior (4 → 4 px), también con ecos intermedios", () => {
  let track: NudgeTrack | null = null;
  const confirmed = { x: 10, y: 0 };
  for (let i = 0; i < 4; i++) {
    const from = nudgeBase(track, "d1", "a", confirmed, 1000 + i);
    track = recordNudge(track, "d1", { a: { from, to: { x: from.x + 1, y: from.y } } }, 1000 + i);
  }
  assert.deepEqual(track!.expected.a, { x: 14, y: 0 });
  // Llega el eco del primero (x 11): la siguiente sigue partiendo de 14, no del documento a medias.
  assert.deepEqual(nudgeBase(track, "d1", "a", { x: 11, y: 0 }, 1010), { x: 14, y: 0 });
  // Llega el último eco: manda el documento.
  assert.deepEqual(nudgeBase(track, "d1", "a", { x: 14, y: 0 }, 1011), { x: 14, y: 0 });
});

test("otro documento, otra capa o un eco que no llega (lote rechazado): manda el documento", () => {
  const track = recordNudge(null, "d1", { a: { from: { x: 10, y: 0 }, to: { x: 14, y: 0 } } }, 1000);
  assert.deepEqual(nudgeBase(track, "d2", "a", { x: 10, y: 0 }, 1001), { x: 10, y: 0 });
  assert.deepEqual(nudgeBase(track, "d1", "b", { x: 3, y: 3 }, 1001), { x: 3, y: 3 });
  assert.deepEqual(nudgeBase(track, "d1", "a", { x: 10, y: 0 }, 1000 + NUDGE_TRACK_MS), { x: 10, y: 0 });
});

test("si el documento sale de nuestra cadena (⌘Z, otro participante), lo pendiente deja de valer al momento", () => {
  let track: NudgeTrack | null = null;
  for (let i = 0; i < 4; i++) {
    const from = nudgeBase(track, "d1", "a", { x: 10, y: 0 }, 1000 + i);
    track = recordNudge(track, "d1", { a: { from, to: { x: from.x + 1, y: from.y } } }, 1000 + i);
  }
  // Tras los ecos, cuatro ⌘Z devuelven la capa a 10… o un agente la lleva a 50: manda el documento.
  assert.deepEqual(nudgeBase(track, "d1", "a", { x: 3, y: 0 }, 1100), { x: 3, y: 0 });
  assert.deepEqual(nudgeBase(track, "d1", "a", { x: 50, y: 0 }, 1100), { x: 50, y: 0 });
});

test("con el último eco la capa se asienta: un ⌘Z que vuelve a la posición de partida ya no revive lo pendiente", () => {
  let track: NudgeTrack | null = null;
  for (let i = 0; i < 4; i++) {
    const from = nudgeBase(track, "d1", "a", { x: 10, y: 0 }, 1000 + i);
    track = recordNudge(track, "d1", { a: { from, to: { x: from.x + 1, y: from.y } } }, 1000 + i);
  }
  assert.ok(settleNudge(track, "d1", () => ({ x: 12, y: 0 })), "con un eco intermedio sigue pendiente");
  track = settleNudge(track, "d1", () => ({ x: 14, y: 0 }));
  assert.equal(track, null);
  // ⌘Z ×4 dentro del plazo: la capa vuelve a 10 y el siguiente empujón parte de 10.
  assert.deepEqual(nudgeBase(track, "d1", "a", { x: 10, y: 0 }, 1050), { x: 10, y: 0 });
});
