// Grabador de snapshots (spec 066 · F1-T1, F2-T14): el grabador headless nunca graba fixtures `liveOnly`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { FIXTURE_ROOT } from "../../../scripts/web-capture/fixtureServer.ts";
import { chooseRecordFixtures } from "../../../scripts/web-capture/record-snapshots.ts";
import { parseFixtureManifest } from "../../../scripts/web-capture/runner.ts";

const manifest = parseFixtureManifest(JSON.parse(readFileSync(join(FIXTURE_ROOT, "manifest.json"), "utf8")));

test("chooseRecordFixtures: por defecto, todos menos los liveOnly", () => {
  const names = chooseRecordFixtures(manifest).map((f) => f.name);
  assert.equal(names.includes("sesion-imagen"), false);
  assert.deepEqual(names, manifest.filter((f) => !f.liveOnly).map((f) => f.name));
});

test("chooseRecordFixtures: un liveOnly pedido por nombre tampoco se graba", () => {
  assert.deepEqual(chooseRecordFixtures(manifest, ["sesion-imagen", "tabla"]).map((f) => f.name), ["tabla"]);
});
