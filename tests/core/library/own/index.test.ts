import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { importKit, KIT_IDS, kitById, kitDocument } from "../../../../src/core/library/kits.ts";
import { OWN_KITS } from "../../../../src/core/library/own/index.ts";
import { col, iconComponent, kitFrame, row, section, txt, variant, variantSet, type KitVars } from "../../../../src/core/library/own/parts.ts";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { checkComponentProps } from "../../../../src/core/model/componentProps.ts";
import { checkVariantSets } from "../../../../src/core/model/componentVariants.ts";
import { walk } from "../../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../../src/core/model/types.ts";

const PREFIX: Record<string, { ids: string; vars: string }> = {
  folio: { ids: "fo-", vars: "fo." },
  pulso: { ids: "pu-", vars: "pu." },
  brote: { ids: "br-", vars: "br." },
};

test("OWN_KITS: Folio, Pulso y Brote en orden, justo después de shadcn", () => {
  assert.deepEqual(OWN_KITS.map((k) => k.id), ["folio", "pulso", "brote"]);
  assert.deepEqual(OWN_KITS.map((k) => k.name), ["Folio", "Pulso", "Brote"]);
  const at = KIT_IDS.indexOf("shadcn");
  assert.deepEqual(KIT_IDS.slice(0, at + 4), ["jav", "shadcn", "folio", "pulso", "brote"]);
  for (const kit of OWN_KITS) assert.equal(kitById(kit.id), kit);
});

test("kits propios: sin requires, prefijos de ids y de variables, Encabezado de sección y demo", () => {
  for (const kit of OWN_KITS) {
    const { ids, vars } = PREFIX[kit.id];
    assert.equal(kit.requires, undefined, kit.id);
    walk([kit.kit, kit.demo], (n) => assert.ok(n.id.startsWith(ids), `${kit.id}: ${n.id}`));
    for (const name of Object.keys(kit.variables)) assert.ok(name.startsWith(vars), `${kit.id}: ${name}`);
    const doc = kitDocument(kit.id, kit.id);
    const found: string[] = [];
    walk(doc.pages[0].children, (n) => {
      if (n.reusable) found.push(n.id);
      for (const v of Object.values(n)) if (typeof v === "string" && v.startsWith("$")) assert.ok(doc.variables[v.slice(1)], `${kit.id}: falta ${v} en ${n.id}`);
    });
    assert.ok(found.includes(`${ids}section-heading`), `${kit.id}: sin Encabezado de sección`);
    assert.equal(kit.demo.id, `${ids}demo`);
    assert.deepEqual(kit.themes[0].modes.map((m) => m.id), ["claro", "oscuro"]);
  }
});

test("kits propios: se importan en un documento en blanco y pasan las reglas de la 031", () => {
  for (const kit of OWN_KITS) {
    const r = importKit(blankDocument("x"), kit.id);
    assert.deepEqual(r.warnings, []);
    const doc = kitDocument(kit.id, kit.id);
    const all = new Map<string, number>();
    walk(doc.pages[0].children, (n) => void all.set(n.id, 0));
    assert.deepEqual([...checkVariantSets(structuredClone(doc), all).errors, ...checkComponentProps(structuredClone(doc), all).errors], [], kit.id);
  }
});

test("doc-to-kit no deja usar los ids de los kits propios", () => {
  const src = readFileSync(fileURLToPath(new URL("../../../../scripts/doc-to-kit.ts", import.meta.url)), "utf8");
  const line = src.split("\n").find((l) => l.startsWith("const BUILT_IN"));
  assert.ok(line);
  for (const id of ["folio", "pulso", "brote"]) assert.ok(line.includes(`"${id}"`), `BUILT_IN sin ${id}`);
});

const VARS: KitVars = { bg: "$x.bg", fg: "$x.fg", muted: "$x.muted", line: "$x.line", radius: "$x.r", space: "$x.s", titleFont: "$x.ft", bodyFont: "$x.fb", titleSize: "$x.ts" };

test("parts: ayudas neutras con la forma del contrato", () => {
  assert.deepEqual(txt("a", "Hola", { fontSize: 14 }), { id: "a", type: "text", name: "Hola", text: "Hola", fontSize: 14 });
  assert.equal(txt("a", "x".repeat(40)).name, "x".repeat(24));
  assert.deepEqual(row("r", [], undefined, { width: "fill" }), { id: "r", type: "frame", layout: "horizontal", align: "center", gap: 8, children: [], width: "fill" });
  assert.deepEqual([col("c", [], 4).layout, col("c", [], 4).gap], ["vertical", 4]);
  const s = section("s", "Botón", [txt("b", "B")], VARS);
  assert.deepEqual([s.width, s.gap, s.children?.[0].id, s.children?.[0].color, s.children?.[0].fontFamily], ["fill", "$x.s", "s-t", "$x.muted", "$x.fb"]);
  const k = kitFrame("k", "Kit", 720, [s], VARS);
  assert.deepEqual([k.x, k.y, k.width, k.fill, k.radius, k.stroke], [0, 0, 720, "$x.bg", "$x.r", { color: "$x.line", width: 1 }]);
  assert.deepEqual([k.children?.[0].id, k.children?.[0].fontFamily, k.children?.[0].fontSize, k.children?.[1]], ["k-title", "$x.ft", "$x.ts", s]);
});

test("parts: iconComponent solo escribe iconSet fuera de Lucide", () => {
  const lucide = iconComponent("i", "Icono", "house", undefined, 20, "$x.fg");
  assert.deepEqual([lucide.reusable, lucide.width, lucide.height], [true, 20, 20]);
  const glyph = lucide.children?.[0] as JavNode & { iconSet?: string };
  assert.deepEqual([glyph.id, glyph.type, glyph.icon, glyph.color, glyph.width, glyph.height], ["i-glyph", "icon", "house", "$x.fg", "fill", "fill"]);
  assert.equal("iconSet" in glyph, false);
  assert.equal("iconSet" in (iconComponent("i", "I", "house", "lucide", 18, "$x.fg").children?.[0] ?? {}), false);
  const ph = iconComponent("p", "I", "house", "phosphor", 18, "$x.fg").children?.[0] as JavNode & { iconSet?: string };
  assert.equal(ph.iconSet, "phosphor");
});

test("parts: variantSet y variant forman un conjunto válido", () => {
  const v = (id: string, size: string) => variant(id, `B ${size}`, { size }, { type: "frame", width: 80, height: 32, children: [txt(`${id}-l`, "B", { bind: { text: "label" } })] });
  const set = variantSet("set", "B", [{ id: "size", name: "Tamaño", values: ["md", "lg"] }], [v("b-md", "md"), v("b-lg", "lg")], [{ id: "label", name: "Etiqueta", type: "text", default: "B" }]);
  assert.equal(set.reusable, undefined);
  assert.deepEqual(set.variantSet, { axes: [{ id: "size", name: "Tamaño", values: ["md", "lg"] }] });
  assert.deepEqual(set.children?.map((c) => [c.id, c.name, c.reusable, c.variant]), [["b-md", "B md", true, { size: "md" }], ["b-lg", "B lg", true, { size: "lg" }]]);
  assert.equal("componentProps" in variantSet("s2", "B", [], []), false);
  const doc: JavDocument = { ...blankDocument("x"), variables: {} };
  doc.pages[0].children = [set];
  const all = new Map([["set", 0], ["b-md", 0], ["b-lg", 0], ["b-md-l", 0], ["b-lg-l", 0]]);
  assert.deepEqual([...checkVariantSets(doc, all).errors, ...checkComponentProps(doc, all).errors], []);
});
