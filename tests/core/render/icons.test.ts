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

// ---------- Spec 033 · D7: avisos por familia ----------

import { applyOps } from "../../../src/core/operations/ops.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { ensureIconCatalogs, iconCatalogIfLoaded } from "../../../src/core/render/iconSets.ts";
import { emptyIconWarning } from "../../../src/core/render/icons.ts";

test("canonicalIcon e iconComponent por familia", async () => {
  await ensureIconCatalogs();
  assert.equal(canonicalIcon("ArrowForward", "material"), "arrow_forward");
  assert.equal(canonicalIcon("ArrowRightIcon", "phosphor"), "arrow-right");
  assert.equal(iconComponent("arrow-right", "phosphor"), "ArrowRightIcon");
  assert.equal(iconComponent("nada-de-nada", "phosphor"), "QuestionIcon");
  assert.equal(iconComponent("arrow_forward", "material"), "MaterialArrowForward");
  assert.equal(iconComponent("10k", "material"), "Material10k");
  assert.equal(iconComponent("no_existe", "material"), "MaterialHelp");
  assert.equal(iconComponent("arrow-right"), "ArrowRight", "Lucide igual que hoy");
});

test("iconWarning por familia: textos exactos de D7", async () => {
  await ensureIconCatalogs();
  assert.equal(iconWarning("arrow_forward", "material"), null);
  const parecidos = iconWarning("arow_forward", "material");
  assert.match(parecidos!, /^icono "arow_forward" no existe en Material Symbols 0\.48\.0; se verá como help\. Parecidos: "arrow_forward"/);
  // magnifying-glass no está en Material ni en Lucide, sí en Phosphor.
  assert.equal(iconCatalogIfLoaded("lucide")!.canonical("magnifying-glass"), null);
  assert.equal(
    iconWarning("magnifying-glass", "lucide"),
    `icono "magnifying-glass" no existe en Lucide ${LUCIDE_VERSION}; se verá como circle-question-mark. Existe en Phosphor: añade "iconSet": "phosphor".`,
  );
  // Separadores mezclados (D2): arrow-right vale en Material como arrow_right.
  assert.equal(iconWarning("arrow-right", "material"), null);
  assert.match(iconWarning("chevrons-up-down", "material")!, / Existe en Lucide: añade "iconSet": "lucide"\.$/);
  // Lucide sin parecidos ni otra familia: el final de siempre.
  assert.match(iconWarning("github")!, /Lucide ya no incluye logotipos de marcas: usa una imagen o un texto\.$/);
  assert.equal(emptyIconWarning("material"), 'icono vacío; se verá como help. Usa un nombre de Material Symbols como "arrow_forward".');
  assert.equal(emptyIconWarning("phosphor"), 'icono vacío; se verá como question. Usa un nombre de Phosphor como "arrow-right".');
  assert.equal(emptyIconWarning(), 'icono vacío; se verá como circle-question-mark. Usa un nombre de Lucide como "arrow-right".');
});

test("applyOps avisa con la familia efectiva: parche, nodo resultante y capa del componente", async () => {
  await ensureIconCatalogs();
  const doc = blankDocument("Iconos");
  const r1 = applyOps(doc, [
    { op: "insert", node: { id: "i1", type: "icon", icon: "arrow_forward", iconSet: "material" } },
    { op: "insert", node: { id: "i2", type: "icon", icon: "magnifying-glass", iconSet: "material" } },
    { op: "insert", node: { id: "i3", type: "icon", icon: " ", iconSet: "phosphor" } },
  ]);
  assert.deepEqual(r1.warnings.filter((w) => w.includes("icono")), [
    `op[1] · ${iconWarning("magnifying-glass", "material")}`,
    'op[2] · icono vacío; se verá como question. Usa un nombre de Phosphor como "arrow-right".',
  ]);
  // Solo cambia la familia: el nombre sale del nodo resultante.
  const r2 = applyOps(r1.doc, [{ op: "update", id: "i1", props: { iconSet: "phosphor" } }]);
  assert.deepEqual(r2.warnings, [`op[0] · ${iconWarning("arrow_forward", "phosphor")}`]);
  // Sin iconSet en el parche: la del nodo resultante, también si un op posterior la cambia.
  const r3 = applyOps(r1.doc, [
    { op: "update", id: "i1", props: { icon: "house" } },
    { op: "update", id: "i1", props: { iconSet: "phosphor" } },
  ]);
  assert.deepEqual(r3.warnings, []);
  // Override de instancia: la capa del componente es Material.
  const r4 = applyOps(r1.doc, [
    { op: "insert", node: { id: "c", type: "frame", reusable: true, children: [{ id: "g", type: "icon", icon: "home", iconSet: "material" }] } },
    { op: "insert", node: { id: "inst", type: "instance", ref: "c", overrides: { g: { icon: "magnifying-glass" } } } },
  ]);
  assert.deepEqual(r4.warnings, [`op[1] · ${iconWarning("magnifying-glass", "material")}`]);
  assert.match(r4.warnings[0], /Existe en Phosphor: añade "iconSet": "phosphor"\.$/);
  // …y si después el override cambia a Phosphor, el documento resultante ya no avisa.
  const r6 = applyOps(r4.doc, [
    { op: "update", id: "inst/g", props: { icon: "magnifying-glass" } },
    { op: "update", id: "inst/g", props: { iconSet: "phosphor" } },
  ]);
  assert.deepEqual(r6.warnings, []);
  // Lucide sigue igual.
  const r5 = applyOps(doc, [{ op: "insert", node: { type: "icon", icon: "github" } }]);
  assert.deepEqual(r5.warnings, [`op[0] · ${iconWarning("github")}`]);
});
