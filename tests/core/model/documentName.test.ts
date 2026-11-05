import assert from "node:assert/strict";
import { test } from "node:test";
import { DOCUMENT_NAME_MAX, copyName, documentNameProblem, isDocumentId } from "../../../src/core/model/documentName.ts";

test("documentNameProblem: vacío, solo espacios, no texto, controles y largo", () => {
  assert.equal(documentNameProblem(""), "Escribe un nombre.");
  assert.equal(documentNameProblem("   "), "Escribe un nombre.");
  assert.equal(documentNameProblem(undefined), "Escribe un nombre.");
  assert.equal(documentNameProblem(42), "Escribe un nombre.");
  assert.equal(documentNameProblem("a\nb"), "El nombre debe ir en una sola línea, sin caracteres de control.");
  assert.equal(documentNameProblem("a b"), "El nombre debe ir en una sola línea, sin caracteres de control.");
  assert.equal(documentNameProblem("a\u0000"), "El nombre debe ir en una sola línea, sin caracteres de control.");
  assert.equal(documentNameProblem("x".repeat(DOCUMENT_NAME_MAX + 1)), `Máximo ${DOCUMENT_NAME_MAX} caracteres.`);
  // El largo cuenta sin los espacios de los extremos.
  assert.equal(documentNameProblem(`  ${"x".repeat(DOCUMENT_NAME_MAX)}  `), null);
  assert.equal(documentNameProblem("Landing · v2 ✨"), null);
});

test("copyName: añade «(copia)» sin pasarse del tope", () => {
  assert.equal(copyName("Landing"), "Landing (copia)");
  const long = copyName("x".repeat(DOCUMENT_NAME_MAX));
  assert.equal(long.length, DOCUMENT_NAME_MAX);
  assert.ok(long.endsWith(" (copia)"));
  assert.equal(copyName("   "), "Documento (copia)");
});

test("isDocumentId: mismo alfabeto que los archivos .jav, sin rutas", () => {
  assert.equal(isDocumentId("jav-starter"), true);
  assert.equal(isDocumentId("a"), true);
  for (const bad of ["", "-a", "A", "../x", "a/b", "a.jav", "a b", "__proto__", "x".repeat(129), 7, null]) {
    assert.equal(isDocumentId(bad), false, String(bad));
  }
});
