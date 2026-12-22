import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseBudgetsJson } from "../../../scripts/web-capture/report.ts";
import { liveBlockBudget } from "../../../scripts/web-capture/liveBudget.ts";

const ROOT = join(import.meta.dirname, "../../..");
const WORKFLOW = join(ROOT, ".github/workflows/performance.yml");

test("los dos márgenes del runner no cambian el objetivo local ni el de otros casos", () => {
  for (const label of ["tabla", "imagen-3mib", "imagen-8mib", "dialogo", "nuevo"]) {
    assert.equal(liveBlockBudget(label, false), 16);
    assert.equal(liveBlockBudget(label, true), label === "tabla" ? 30 : label === "imagen-3mib" ? 120 : 16);
  }
});

/** Bloque YAML del paso cuyo `run` llama a `check-web-capture.ts` (desde su `- name:` hasta el siguiente paso). */
function checkStep(): string {
  const text = readFileSync(WORKFLOW, "utf8");
  const steps = text.split(/\n(?=\s*- (?:name|uses|run):)/);
  const found = steps.filter((s) => /run:.*scripts\/check-web-capture\.ts/.test(s));
  assert.equal(found.length, 1, "un único paso de check-web-capture en performance.yml");
  return found[0]!;
}

test("CI: la integridad y los umbrales de ambas capturas son obligatorios", () => {
  const step = checkStep();
  const workflow = readFileSync(WORKFLOW, "utf8");
  assert.doesNotMatch(workflow, /continue-on-error:\s*true|--informational-budgets/);
  assert.match(workflow, /run: .*check-live-capture\.ts --ci-budgets\b/);
  assert.match(step, /--budgets scripts\/web-capture\/budgets\.ci\.json/);
});

test("CI: corre v1 y auto en la misma invocación para comparar v2 frente a v1 (M6)", () => {
  const step = checkStep();
  // Sin v1 en la misma corrida no hay comparación v2 frente a v1; `auto` conserva el `preferV1` del producto.
  assert.match(step, /--extractor v1,auto\b/);
  const budgets = parseBudgetsJson(readFileSync(join(import.meta.dirname, "../../../scripts/web-capture/budgets.ci.json"), "utf8"));
  assert.equal(budgets.defaults?.requireTargetsImproved, true, "budgets.ci.json activa la comparación de regiones objetivo");
  for (const [name, b] of Object.entries(budgets.fixtures)) assert.notEqual(b.requireTargetsImproved, false, `${name} no la apaga`);
});

test("cada fixture del manifiesto tiene presupuesto propio en local y en CI (los defaults no lo sustituyen)", () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "tests/fixtures/web-capture/manifest.json"), "utf8")) as Record<string, { liveOnly?: unknown }>;
  // `liveOnly` (spec 066 · F2-T14) no pasa por check-web-capture: sin presupuesto de importación headless.
  const names = Object.keys(manifest).filter((k) => !k.startsWith("$") && manifest[k]?.liveOnly !== true).sort();
  for (const file of ["scripts/web-capture/budgets.json", "scripts/web-capture/budgets.ci.json"]) {
    const b = JSON.parse(readFileSync(join(ROOT, file), "utf8")) as { fixtures: Record<string, unknown> };
    assert.deepEqual(Object.keys(b.fixtures).sort(), names, file);
  }
});
