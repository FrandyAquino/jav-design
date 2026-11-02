import assert from "node:assert/strict";
import { test } from "node:test";
import { groupPropProblem } from "../../../src/core/model/group.ts";
import { exportFileName, safeBaseName } from "../../../src/core/model/safe.ts";
import { UpdatePropsSchema } from "../../../src/core/model/schema.ts";
import { vectorPropProblem } from "../../../src/core/model/vector.ts";

test("export: formato y escala válidos; nada más, y nunca en overrides", () => {
  assert.ok(UpdatePropsSchema.safeParse({ export: { format: "webp", scale: 3 } }).success);
  assert.ok(UpdatePropsSchema.safeParse({ export: null }).success);
  assert.equal(UpdatePropsSchema.safeParse({ export: { format: "gif", scale: 1 } }).success, false);
  assert.equal(UpdatePropsSchema.safeParse({ export: { format: "png", scale: 4 } }).success, false);
  assert.equal(UpdatePropsSchema.safeParse({ export: { format: "png", scale: 1, path: "/etc" } }).success, false);
  assert.equal(UpdatePropsSchema.safeParse({ overrides: { hijo: { export: { format: "png", scale: 1 } } } }).success, false);
});

test("export: el ajuste guardado vale también en grupos y vectores (spec 027 · D5)", () => {
  const props = { export: { format: "png", scale: 2 } };
  assert.equal(groupPropProblem(props), null);
  for (const type of ["path", "polygon", "star"]) assert.equal(vectorPropProblem(type, props), null);
});

test("exportFileName: sin rutas ni archivos ocultos, con sufijo de escala y extensión", () => {
  assert.equal(exportFileName("Tarjeta de pago", { format: "png", scale: 1 }), "Tarjeta de pago.png");
  assert.equal(exportFileName("Hero", { format: "jpeg", scale: 2 }), "Hero@2x.jpg");
  assert.equal(exportFileName("../../.ssh/id_rsa", { format: "webp", scale: 3 }), "ssh-id_rsa@3x.webp");
  assert.equal(exportFileName("a/b\\c\u0000d", { format: "pdf", scale: 1 }), "a-b-c-d.pdf");
  assert.equal(exportFileName("...", { format: "png", scale: 1 }), "capa.png");
  assert.equal(exportFileName("Ñandú 🎨", { format: "png", scale: 1 }), "Ñandú.png");
  assert.ok(exportFileName("x".repeat(200), { format: "png", scale: 2 }).length <= 80 + "@2x.png".length);
});

test("safeBaseName: mismo saneado para descargas de imagen y de código", () => {
  assert.equal(safeBaseName("../Mi  página/.env", "jav", "-"), "Mi-página-.env");
  assert.equal(safeBaseName("Mi  página", "capa"), "Mi página");
  assert.equal(safeBaseName("...", "jav", "-"), "jav");
});
