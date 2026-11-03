import assert from "node:assert/strict";
import { test } from "node:test";
import { exportReact } from "../../../src/core/export/exportReact.ts";
import { reactProjectFiles, removeReactProject, typecheckReactProject, variantsFixture, writeReactProject } from "../../../scripts/check-react-export.ts";

/**
 * Spec 031 · D10: el fixture de variantes y propiedades pasa `tsc` estricto de verdad (binario del repo, sin shell,
 * en un `mkdtemp` que se borra siempre), para que una regresión de tipos (unión, `ComponentType`, alias) rompa
 * `npm test` y no solo `scripts/check-react-export.ts`.
 */
test("la exportación React del fixture de variantes pasa tsc estricto", { timeout: 60_000 }, () => {
  const exp = exportReact(variantsFixture(), "screen");
  assert.match(exp.tsx, /export function Boton\(/);
  const dir = writeReactProject(reactProjectFiles(exp));
  try {
    typecheckReactProject(dir);
  } finally {
    removeReactProject(dir);
  }
});

test("tsc detecta un error de tipos en el proyecto (la prueba no pasa en vacío)", { timeout: 60_000 }, () => {
  const exp = exportReact(variantsFixture(), "screen");
  const files = reactProjectFiles(exp);
  files[`src/${exp.name}.tsx`] += `\nexport const roto = <Boton size="xl" />;\n`;
  const dir = writeReactProject(files);
  try {
    assert.throws(() => typecheckReactProject(dir), /tsc falló[\s\S]*"xl"/);
  } finally {
    removeReactProject(dir);
  }
});
