import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const source = readFileSync(join(import.meta.dirname, "../../../.github/workflows/ci.yml"), "utf8");

test("cada trabajo de CI participa en el resultado obligatorio de main", () => {
  const jobs = source.split(/^jobs:\s*$/m)[1]!;
  const ids = Array.from(jobs.matchAll(/^ {2}([\w-]+):/gm), match => match[1]);
  const gate = jobs.split(/^ {2}required:\s*$/m)[1]!.split(/^ {2}[\w-]+:/m)[0];
  const needs = gate.match(/^ {4}needs: \[([^\]]+)\]/m)![1].split(/,\s*/);
  assert.deepEqual(needs.sort(), ids.filter(id => id !== "required").sort());
  assert.match(gate, /^ {4}name: CI obligatoria$/m);
  assert.match(gate, /^ {4}if: always\(\)$/m);
  assert.doesNotMatch(jobs, /continue-on-error:\s*true/);
});
