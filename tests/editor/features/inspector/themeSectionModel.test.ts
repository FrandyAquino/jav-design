import assert from "node:assert/strict";
import { test } from "node:test";
import { themeFitsSegmented } from "../../../../src/editor/features/inspector/themeSectionModel.ts";

test("themeFitsSegmented: Heredado/Claro/Oscuro caben (Pen ha4WG · Estado 6)", () => {
  assert.equal(themeFitsSegmented(["Heredado", "Claro", "Oscuro"]), true);
});

test("themeFitsSegmented: nombres largos o demasiadas opciones van al menú, nunca recortadas", () => {
  assert.equal(themeFitsSegmented(["Heredado", "Alto contraste", "Oscuro"]), false);
  assert.equal(themeFitsSegmented(["Heredado", "Claro", "Oscuro", "Sepia"]), false);
  assert.equal(themeFitsSegmented([]), false);
});
