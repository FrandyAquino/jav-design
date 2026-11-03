import assert from "node:assert/strict";
import { test } from "node:test";
import { ICON_PATH_PATTERN } from "../../../src/core/render/iconSets.ts";
import { canvasIconIfLoaded, canvasIconKey, FALLBACK_GLYPH, loadCanvasIcon } from "../../../src/editor/lib/canvasIcons.ts";

test("FALLBACK_GLYPH es circle-question-mark de Lucide y cada trazado casa ICON_PATH_PATTERN", () => {
  assert.equal(FALLBACK_GLYPH.viewBox, "0 0 24 24");
  assert.equal(FALLBACK_GLYPH.mode, "stroke");
  assert.ok(FALLBACK_GLYPH.paths.length > 0);
  for (const d of FALLBACK_GLYPH.paths) assert.match(d, ICON_PATH_PATTERN);
});

test("la clave de caché incluye la familia", () => {
  assert.notEqual(canvasIconKey("lucide", "house"), canvasIconKey("phosphor", "house"));
  assert.equal(canvasIconKey("material", " home "), canvasIconKey("material", "home"));
});

test("carga por familia, reserva de su familia para inexistentes y caché", async () => {
  const lucide = await loadCanvasIcon("lucide", "house");
  const phosphor = await loadCanvasIcon("phosphor", "house");
  assert.equal(lucide.mode, "stroke");
  assert.equal(phosphor.mode, "fill");
  assert.equal(phosphor.viewBox, "0 0 256 256");
  assert.notDeepEqual(lucide.paths, phosphor.paths);
  assert.equal(canvasIconIfLoaded("phosphor", "house"), phosphor);
  assert.equal(canvasIconIfLoaded("material", "house"), null);
  // Inexistente en Material → `help` de Material (no el respaldo de Lucide).
  const missing = await loadCanvasIcon("material", "magnifying-glass");
  const help = await loadCanvasIcon("material", "help");
  assert.equal(missing.viewBox, "0 -960 960 960");
  assert.deepEqual(missing.paths, help.paths);
});
