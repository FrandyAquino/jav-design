import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as Lucide from "lucide-react";
import { OUTPUT_PATH, readInstalledLucide, renderModule } from "../../../scripts/gen-lucide-icons.ts";
import { FALLBACK_ICON, canonicalIcon, iconComponent, iconWarning, suggestIcons } from "../../../src/core/render/icons.ts";
import { LUCIDE_ALIASES, LUCIDE_ICONS, LUCIDE_VERSION } from "../../../src/core/render/lucideIcons.gen.ts";

test("lucideIcons.gen.ts coincide con el lucide-react instalado (regenera con scripts/gen-lucide-icons.ts)", () => {
  const installed = readInstalledLucide();
  assert.equal(LUCIDE_VERSION, installed.version);
  assert.deepEqual([...LUCIDE_ICONS], installed.icons);
  assert.deepEqual({ ...LUCIDE_ALIASES }, installed.aliases);
  assert.equal(readFileSync(OUTPUT_PATH, "utf8"), renderModule(installed));
});

test("LUCIDE_VERSION coincide con la versión del CDN de exportHtml.ts", () => {
  const source = readFileSync(new URL("../../../src/core/export/exportHtml.ts", import.meta.url), "utf8");
  const match = source.match(/unpkg\.com\/lucide@([0-9][^/"']*)\//);
  assert.ok(match, "no se encontró la URL del CDN de Lucide en exportHtml.ts");
  assert.equal(match[1], LUCIDE_VERSION);
});

test("cada icono canónico es un export de lucide-react", () => {
  const exports = Lucide as unknown as Record<string, unknown>;
  const missing = LUCIDE_ICONS.filter((n) => !exports[iconComponent(n)]);
  assert.deepEqual(missing, []);
  assert.ok(exports[iconComponent(FALLBACK_ICON)]);
});

test("canonicalIcon acepta kebab, PascalCase y alias", () => {
  assert.equal(canonicalIcon("arrow-right"), "arrow-right");
  assert.equal(canonicalIcon("ArrowRight"), "arrow-right");
  assert.equal(canonicalIcon("circle-help"), "circle-question-mark");
  assert.equal(canonicalIcon("CircleHelp"), "circle-question-mark");
  assert.equal(canonicalIcon("Grid2x2"), "grid-2x2");
  assert.equal(canonicalIcon("chrome"), null);
  assert.equal(canonicalIcon(""), null);
  assert.equal(canonicalIcon(undefined), null);
});

test("iconComponent devuelve el componente canónico o CircleQuestionMark", () => {
  assert.equal(iconComponent("arrow-right"), "ArrowRight");
  assert.equal(iconComponent("circle-help"), "CircleQuestionMark");
  assert.equal(iconComponent("chrome"), "CircleQuestionMark");
  assert.equal(iconComponent(undefined), "CircleQuestionMark");
});

test("suggestIcons propone parecidos cercanos", () => {
  assert.deepEqual(suggestIcons("arow-right").slice(0, 1), ["arrow-right"]);
  assert.ok(suggestIcons("ArowRight").includes("arrow-right"));
  assert.deepEqual(suggestIcons("github"), []);
  assert.ok(suggestIcons("chrome", 1).length <= 1);
});

test("iconWarning explica el icono inexistente", () => {
  assert.equal(iconWarning("arrow-right"), null);
  assert.equal(iconWarning("circle-help"), null);
  const chrome = iconWarning("chrome");
  assert.ok(chrome);
  assert.match(chrome, /^icono "chrome" no existe en Lucide \d+\.\d+\.\d+; se verá como circle-question-mark\. Parecidos: "[^"]+"/);
  assert.equal(
    iconWarning("github"),
    `icono "github" no existe en Lucide ${LUCIDE_VERSION}; se verá como circle-question-mark. Lucide ya no incluye logotipos de marcas: usa una imagen o un texto.`,
  );
});
