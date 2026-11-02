import assert from "node:assert/strict";
import { test } from "node:test";
import { command } from "../../../scripts/factory/checks.ts";

test("test en modo rápido ejecuta solo las pruebas espejo; sin lista, la suite completa", () => {
  assert.deepEqual(command("test", "/tmp/shots", ["tests/a.test.ts", "tests/b.test.ts"]), ["npx", ["tsx", "--test", "tests/a.test.ts", "tests/b.test.ts"]]);
  assert.deepEqual(command("test", "/tmp/shots"), ["npm", ["test"]]);
  assert.deepEqual(command("test", "/tmp/shots", []), ["npm", ["test"]]);
  assert.deepEqual(command("typecheck", "/tmp/shots", ["tests/a.test.ts"]), ["npm", ["run", "typecheck"]]);
});
