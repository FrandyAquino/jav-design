import assert from "node:assert/strict";
import { test } from "node:test";
import { webpFidelity, webpWithinBudget } from "../../../scripts/benchmark/webpFidelity.ts";

const direct = { wa: 10, ha: 10, wb: 10, hb: 10, diff: 3, maxDelta: 20 };
const pixels = (...channels: number[]) => Uint8ClampedArray.from(channels);

test("WebP distingue una mejora, un cambio con el mismo error y un canal peor aunque los demás mejoren", () => {
  const ref = pixels(10,10,10,255, 10,10,10,255, 10,10,10,255);
  const single = pixels(20,10,10,255, 12,10,10,255, 10,20,10,255);
  const tiled = pixels(10,10,10,255, 8,10,10,255, 11,10,11,254);
  const result = webpFidelity(ref, single, tiled);
  assert.equal(result.worse, 1);
  assert.equal(result.improvedOnly, 1);
  assert.equal(result.worseFraction, 1/3);
  assert.equal(result.singleMeanError, 22/12);
  assert.equal(result.tiledMeanError, 5/12);
  assert.equal(webpWithinBudget({ ...direct, wa: 3, wb: 3, ha: 1, hb: 1 }, result), false);
});

test("WebP conserva el límite del 2 % para degradación y rechaza un aumento del error medio bajo ese límite", () => {
  const ref = new Uint8ClampedArray(400);
  const single = ref.slice();
  const tiled = ref.slice();
  single[0] = 20;
  tiled[4] = tiled[8] = 10;
  assert.ok(webpWithinBudget(direct, webpFidelity(ref, single, tiled)));
  tiled[8] = 11;
  assert.equal(webpWithinBudget(direct, webpFidelity(ref, single, tiled)), false);
  tiled[4] = tiled[8] = tiled[12] = 1;
  assert.equal(webpWithinBudget({ ...direct, diff: 4 }, webpFidelity(ref, single, tiled)), false);
});

test("WebP cuenta los cruces del valor original aunque todos reduzcan el error", () => {
  const ref = new Uint8ClampedArray(400).fill(50);
  const single = ref.slice(), tiled = ref.slice();
  for (const i of [0, 4, 8]) {
    single[i] = 55;
    tiled[i] = 49;
  }
  const result = webpFidelity(ref, single, tiled);
  assert.equal(result.worse, 0);
  assert.equal(result.improvedOnly, 0);
  assert.equal(webpWithinBudget(direct, result), false);
  tiled[8] = 52;
  assert.ok(webpWithinBudget(direct, webpFidelity(ref, single, tiled)));
});

test("WebP rechaza datos vacíos, dimensiones distintas y un pico excesivo incluso si solo hay mejoras", () => {
  const rgba = pixels(10,10,10,255);
  for (const bad of [pixels(), pixels(1,2,3), new Uint8ClampedArray(8)]) {
    assert.throws(() => webpFidelity(rgba, rgba, bad));
    if (bad.length < 4) assert.throws(() => webpFidelity(bad, bad, bad));
  }
  const fidelity = webpFidelity(rgba, pixels(42,10,10,255), rgba);
  const one = { wa: 1, ha: 1, wb: 1, hb: 1, diff: 1, maxDelta: 32 };
  assert.ok(webpWithinBudget(one, fidelity));
  for (const invalid of [{ wb: 2 }, { wa: 0, wb: 0 }, { diff: -1 }, { maxDelta: 33 }])
    assert.equal(webpWithinBudget({ ...one, ...invalid }, fidelity), false);
});
