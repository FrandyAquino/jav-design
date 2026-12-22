import assert from "node:assert/strict";
import { test } from "node:test";
import { importKit, kitById, kitDocument } from "../../../src/core/library/kits.ts";
import { REFERENCE_ENTRIES, REFERENCE_FRAMES, REFERENCES_KIT } from "../../../src/core/library/references/index.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { validateDocument } from "../../../src/core/model/schema.ts";
import { walk } from "../../../src/core/model/tree.ts";
import type { JavNode } from "../../../src/core/model/types.ts";
import { applyVariablesPatch } from "../../../src/core/model/themes.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { SPACING_SCALE, TOUCH_MIN } from "../../../src/core/agents/designScale.ts";
import { LUCIDE_ICONS } from "../../../src/core/render/lucideIcons.gen.ts";

const roots = (): JavNode[] => [REFERENCES_KIT.kit, REFERENCES_KIT.demo, ...(REFERENCES_KIT.screens ?? [])];

test("Referencias: registrado, 8 composiciones como raíces propias y documento válido", () => {
  assert.equal(kitById("referencias"), REFERENCES_KIT);
  assert.equal(REFERENCE_ENTRIES.length, 8);
  assert.deepEqual(REFERENCE_FRAMES.map((n) => n.id), REFERENCE_ENTRIES.map((e) => e.node.id));
  assert.deepEqual(roots().slice(1).map((n) => n.id), REFERENCE_FRAMES.map((n) => n.id));
  const doc = kitDocument("referencias", "Referencias");
  validateDocument(doc);
  assert.deepEqual(doc.pages[0]!.children.map((n) => n.id), ["rf-index", ...REFERENCE_FRAMES.map((n) => n.id)]);
  assert.deepEqual(doc.themes?.[0]?.modes.map((m) => m.id), ["claro", "oscuro"]);
});

test("Referencias: tamaños canónicos (1440, 1280, 390×844) y auto layout en cada frame", () => {
  const size = Object.fromEntries(REFERENCE_FRAMES.map((n) => [n.id, [n.width, n.height]]));
  assert.deepEqual(size["rf-dash"], [1440, "hug"]);
  assert.deepEqual(size["rf-price"], [1440, "hug"]);
  assert.deepEqual(size["rf-set"], [1280, "hug"]);
  assert.deepEqual(size["rf-login"], [390, 844]);
  assert.deepEqual(size["rf-list"], [390, 844]);
  assert.deepEqual(size["rf-table"], [1280, "hug"]);
  assert.deepEqual(size["rf-hero"], [1440, "hug"]);
  walk(roots(), (n) => {
    if (n.type === "frame" && (n.children?.length ?? 0) > 0) assert.ok(n.layout === "horizontal" || n.layout === "vertical", `${n.id} sin auto layout`);
    assert.ok(n.name?.trim(), `${n.id} sin nombre de capa`);
  });
});

test("Referencias: ids rf-, solo tokens del kit, espaciado de la escala e iconos de Lucide", () => {
  const scale = new Set<number>([0, ...SPACING_SCALE]);
  const lucide = new Set(LUCIDE_ICONS);
  const vars = REFERENCES_KIT.variables;
  for (const name of Object.keys(vars)) assert.ok(name.startsWith("jav.") || name.startsWith("ref."), name);
  walk(roots(), (n) => {
    assert.ok(n.id.startsWith("rf-"), n.id);
    for (const value of [n.fill, n.color, n.fontSize, n.fontWeight, n.radius, n.lineHeight, n.letterSpacing]) {
      if (typeof value === "string" && value.startsWith("$")) assert.ok(Object.hasOwn(vars, value.slice(1)), `${n.id}: ${value}`);
    }
    if (typeof n.fill === "string" || typeof n.color === "string") assert.ok(![n.fill, n.color].some((v) => typeof v === "string" && v.startsWith("#")), `${n.id}: color literal`);
    if (n.type === "text") assert.equal(typeof n.fontSize, "string", `${n.id}: tamaño sin token`);
    for (const v of [n.gap, ...(Array.isArray(n.padding) ? n.padding : [n.padding])]) {
      if (typeof v === "number") assert.ok(scale.has(v) || v === 2, `${n.id}: espaciado ${v} fuera de la escala`);
    }
    if (n.type === "icon") assert.ok(lucide.has(n.icon!), `${n.id}: icono ${n.icon}`);
  });
});

test("Referencias: en móvil, todo lo tocable mide ≥ 44 px", () => {
  const touchable = /^(Botón|Enlace|Tab|Chip)\b/;
  for (const id of ["rf-login", "rf-list"]) {
    const root = REFERENCE_FRAMES.find((n) => n.id === id)!;
    let count = 0;
    walk([root], (n) => {
      if (!touchable.test(n.name ?? "")) return;
      count++;
      assert.ok(typeof n.height === "number" && n.height >= TOUCH_MIN, `${n.id}: alto ${String(n.height)}`);
      if (typeof n.width === "number") assert.ok(n.width >= TOUCH_MIN, `${n.id}: ancho ${n.width}`);
    });
    assert.ok(count >= 3, `${id}: ${count} controles`);
  }
});

test("Referencias: se importa en un documento en blanco con todas sus raíces y sin la demo solo trae el índice", () => {
  const doc = blankDocument("x");
  const kit = importKit(doc, "referencias");
  assert.deepEqual(kit.warnings, []);
  assert.deepEqual(kit.components, []);
  assert.equal(kit.batches[0]!.length, 9);
  const next = applyOps(applyVariablesPatch(doc, { variables: kit.variables, themes: kit.themes }).doc, kit.batches[0]!).doc;
  const ids = next.pages[0]!.children.map((n) => n.id);
  for (const n of roots()) assert.ok(ids.includes(n.id), n.id);
  assert.deepEqual(Object.keys(kit.variables).sort(), ["ref.negative", "ref.positive"]);
  assert.equal(importKit(blankDocument("y"), "referencias", false).batches[0]!.length, 1);
  // Las raíces no se solapan: cada una empieza a la derecha de la anterior.
  const placed = next.pages[0]!.children.filter((n) => n.id.startsWith("rf-"));
  for (let i = 1; i < placed.length; i++) assert.ok(placed[i]!.x! >= placed[i - 1]!.x! + (placed[i - 1]!.width as number), placed[i]!.id);
});
