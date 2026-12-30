import assert from "node:assert/strict";
import { test } from "node:test";
import { BASE_COMPOSITIONS, BASE_WORLDS, CONSTRAINTS, createSeedMemory, EXPERIMENT_COMPOSITIONS, EXPERIMENT_WORLDS, pickSeed, seedBlock, seedIds } from "../../../src/core/agents/artDirection.ts";
import { googleFont } from "../../../src/core/render/googleFonts.ts";

test("dirección de arte: familias exactas del catálogo, ids únicos y paletas con hex", () => {
  const missing = [...BASE_WORLDS, ...EXPERIMENT_WORLDS].flatMap((w) => w.types.flatMap((p) => [p.display, p.text])).filter((f) => !googleFont(f));
  assert.deepEqual([...new Set(missing)], []);
  const ids = [BASE_WORLDS, EXPERIMENT_WORLDS, BASE_COMPOSITIONS, EXPERIMENT_COMPOSITIONS, CONSTRAINTS].flatMap((l) => l.map((x) => x.id));
  assert.equal(new Set(ids).size, ids.length);
  for (const w of [...BASE_WORLDS, ...EXPERIMENT_WORLDS]) assert.ok((w.palette.match(/#[0-9A-F]{6}/g) ?? []).length >= 4, w.id);
});

test("dirección de arte: no repite mundo hasta agotar la memoria", () => {
  const memory = createSeedMemory();
  for (const kind of ["base", "experiment"] as const) {
    const worlds = Array.from({ length: 6 }, () => memory.next(kind).world.id);
    assert.equal(new Set(worlds).size, 6);
  }
});

test("dirección de arte: con todo usado vuelve a sortear y admite azar en el borde", () => {
  const all = EXPERIMENT_WORLDS.map((w) => w.id);
  assert.ok(pickSeed("experiment", all, () => 0.9999999).world);
  assert.ok(pickSeed("base", [], () => 1).world);
});

test("dirección de arte: el bloque cede ante el encargo; solo el experimento lleva regla autoimpuesta", () => {
  const base = pickSeed("base", [], () => 0);
  const wild = pickSeed("experiment", [], () => 0);
  assert.equal(seedIds(base).length, 2);
  assert.equal(seedIds(wild).length, 3);
  assert.match(seedBlock(base), /ignora este bloque entero/);
  assert.match(seedBlock(wild), /Modo Experimento/);
  assert.match(seedBlock(wild), /Mandan siempre las indicaciones explícitas/);
});
