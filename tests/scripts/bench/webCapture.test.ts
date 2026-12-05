// Banco de importar web (spec 066 · F2-T14): los fixtures `liveOnly` no entran en el banco headless.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ArgError, planCases } from "../../../scripts/bench/web-capture.ts";
import { FIXTURE_ROOT } from "../../../scripts/web-capture/fixtureServer.ts";
import { parseFixtureManifest } from "../../../scripts/web-capture/runner.ts";

const manifest = parseFixtureManifest(JSON.parse(readFileSync(join(FIXTURE_ROOT, "manifest.json"), "utf8")));

test("planCases por defecto: sin fixtures liveOnly (sesion-imagen) y con los demás", () => {
  const live = manifest.filter((f) => f.liveOnly).map((f) => f.name);
  assert.ok(live.includes("sesion-imagen"), "el manifiesto ya no tiene sesion-imagen: revisa la prueba");
  const cases = planCases(manifest, { fixtures: null, rows: null });
  assert.equal(cases.some((c) => c.fixture.liveOnly || live.includes(c.fixture.name)), false);
  assert.ok(cases.some((c) => c.fixture.name === "tabla"));
});

test("planCases: pedir un liveOnly por nombre es un error de argumentos", () => {
  assert.throws(() => planCases(manifest, { fixtures: ["sesion-imagen"], rows: null }), (e: unknown) => e instanceof ArgError && /en vivo/.test(e.message));
});
