import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const script = readFileSync(new URL("../../../scripts/factory-improve.sh", import.meta.url), "utf8");
const denied = script.slice(script.indexOf("--disallowedTools"), script.indexOf("< /dev/null"));

test("factory-improve: el agente no puede editar lo que `npm test` ejecuta ni sus propios permisos", () => {
  // Con Bash(npm test:*) permitido, editar package.json, los helpers de pruebas o .claude/** sería ejecutar código propio.
  for (const path of ["package.json", "package-lock.json", ".claude/**", "tests/helpers/**", "tests/scripts/factory/**", "scripts/factory/**", "scripts/factory.ts", ".factory/jobs/**"]) {
    for (const tool of ["Edit", "Write"]) assert.ok(denied.includes(`"${tool}(/$WT/${path})"`), `${tool}(/$WT/${path})`);
  }
  for (const cmd of ["approve", "grant", "trust"]) assert.ok(denied.includes(`"Bash(npx tsx scripts/factory.ts ${cmd}:*)"`), cmd);
});

test("factory-improve: commit sin hooks y `git add` masivos se niegan también con la bandera al final", () => {
  for (const rule of ["Bash(git commit *--no-v*)", "Bash(git commit * -n*)", "Bash(git commit * -a*)", "Bash(git add * -A*)", "Bash(git add *--all*)", "Bash(git add * .)", "Bash(git add *:/*)", "Bash(git add * -f*)"]) {
    assert.ok(denied.includes(`"${rule}"`), rule);
  }
  // Un patrón como *-A* negaría `git add -- src/My-App.tsx`: las banderas cortas se buscan tras un espacio.
  assert.ok(!denied.includes('"Bash(git add *-A*)"'));
});

test("factory-improve: tras la sesión, la rama se audita y avisa de archivos prohibidos", () => {
  const audit = script.slice(script.indexOf("FORBIDDEN_RE="), script.indexOf("# El informe vuelve"));
  const re = new RegExp(/FORBIDDEN_RE='([^']+)'/.exec(audit)![1]!);
  for (const file of [".claude/settings.json", "package.json", "scripts/factory/policy.ts", "tests/helpers/x.ts", "tests/scripts/factory/a.test.ts", ".env.local", "certs/k.pem", ".factory/jobs/x"]) assert.ok(re.test(file), file);
  for (const file of ["src/editor/App.tsx", "tests/core/x.test.ts", "scripts/ui-shots.ts", "docs/env.md"]) assert.ok(!re.test(file), file);
  assert.match(audit, /diff --name-only --no-renames "\$BASE\.\.\.HEAD"/);
  assert.match(audit, /rc=3/);
});
