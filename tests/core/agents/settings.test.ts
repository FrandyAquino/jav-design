import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSettings, READ_TOOLS, toolsFor } from "../../../src/core/agents/settings.ts";

test("ajustes: valores por defecto, alias antiguos y validación", () => {
  assert.deepEqual(parseSettings("claude", undefined), {
    model: "claude-sonnet-5-5",
    effort: null,
    plan: false,
    permissions: { level: "design", export: false, remoteImages: false },
    budgetUsd: null,
  });
  assert.equal(parseSettings("claude", undefined, "haiku").model, "claude-haiku-5-5");
  assert.equal(parseSettings("codex", { model: "" }).model, "");
  assert.equal(parseSettings("claude", { effort: "max", budgetUsd: 1.234 }).budgetUsd, 1.23);
  // Codex no admite presupuesto: se ignora en vez de fallar.
  assert.equal(parseSettings("codex", { budgetUsd: 2 }).budgetUsd, null);
  assert.throws(() => parseSettings("claude", { model: "--dangerously-skip-permissions" }), /modelo desconocido/);
  assert.throws(() => parseSettings("codex", { effort: "max" }), /esfuerzo no válido/);
  assert.throws(() => parseSettings("claude", { budgetUsd: 500 }), /presupuesto/);
  assert.throws(() => parseSettings("claude", { permissions: { level: "root" } }), /nivel de permisos/);
});

test("permisos: cada nivel recibe solo sus herramientas", () => {
  const design = toolsFor({ level: "design", export: false, remoteImages: false }, "ui", false);
  assert.ok(design.includes("jav_batch_design") && !design.includes("jav_create_document") && !design.includes("jav_export_react"));
  const all = toolsFor({ level: "documents", export: true, remoteImages: false }, "ux", false);
  assert.ok(all.includes("jav_open_document") && all.includes("jav_export_html"));
  // Solo lectura, plan y Crítico: nunca editan, aunque los permisos digan otra cosa.
  for (const tools of [
    toolsFor({ level: "read", export: true, remoteImages: true }, "ui", false),
    toolsFor({ level: "documents", export: true, remoteImages: false }, "ui", true),
    toolsFor({ level: "documents", export: true, remoteImages: false }, "critic", false),
  ]) {
    assert.deepEqual(tools, READ_TOOLS);
  }
  // jav_list_fonts es de solo lectura: lo reciben también el Crítico y los turnos de plan.
  assert.ok(READ_TOOLS.includes("jav_list_fonts"));
  assert.ok(toolsFor({ level: "documents", export: true, remoteImages: false }, "critic", false).includes("jav_list_fonts"));
});

test("permisos: estilos predefinidos (spec 018)", () => {
  // Leer estilos es de solo lectura; aplicarlos escribe variables en el documento.
  for (const tools of [
    toolsFor({ level: "read", export: true, remoteImages: true }, "designer", false),
    toolsFor({ level: "documents", export: true, remoteImages: false }, "designer", true),
    toolsFor({ level: "documents", export: true, remoteImages: false }, "critic", false),
  ]) {
    assert.ok(tools.includes("jav_list_styles") && tools.includes("jav_get_style"));
    assert.ok(!tools.includes("jav_apply_style"));
  }
  const design = toolsFor({ level: "design", export: false, remoteImages: false }, "designer", false);
  for (const name of ["jav_list_styles", "jav_get_style", "jav_apply_style"]) assert.ok(design.includes(name), name);
});
