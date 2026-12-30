import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentRole } from "../../../src/core/agents/chat.ts";
import { CAPABILITIES, effectiveEffort,
  leadSettings, groupSettings, modelContextTokens, parseSettings, toolsFor, type PermissionLevel } from "../../../src/core/agents/settings.ts";
import { READ_TOOLS, SPAWN_TOOLS, TEAM_TOOLS, WEB_TOOLS } from "../../../src/core/agents/tools.ts";

test("ajustes: valores por defecto, alias antiguos y validación", () => {
  assert.deepEqual(parseSettings("claude", undefined), {
    model: "claude-opus-5-6",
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
  // jav_export_image escribe a disco (spec 027 · D6): va con el permiso de exportar, nunca en READ_TOOLS.
  assert.ok(all.includes("jav_export_image") && !design.includes("jav_export_image") && !READ_TOOLS.includes("jav_export_image"));
  // Igual el PDF de presentación (spec 029): escribe en el sandbox de exports.
  assert.ok(all.includes("jav_export_presentation") && !design.includes("jav_export_presentation") && !READ_TOOLS.includes("jav_export_presentation"));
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

test("permisos: jav_import_svg solo con permisos de diseño (spec 023 · D5)", () => {
  assert.ok(!READ_TOOLS.includes("jav_import_svg"));
  assert.ok(!(SPAWN_TOOLS as readonly string[]).includes("jav_import_svg"));
  for (const tools of [
    toolsFor({ level: "read", export: true, remoteImages: true }, "designer", false),
    toolsFor({ level: "documents", export: true, remoteImages: false }, "designer", true),
    toolsFor({ level: "documents", export: true, remoteImages: false }, "critic", false),
    toolsFor({ level: "documents", export: true, remoteImages: false }, "critic", false, true),
  ]) {
    assert.ok(!tools.includes("jav_import_svg"));
  }
  for (const level of ["design", "documents"] as const) {
    assert.ok(toolsFor({ level, export: false, remoteImages: false }, "designer", false).includes("jav_import_svg"), level);
  }
  // Un agente de grupo sí: su zona la comprueba el lote.
  assert.ok(toolsFor({ level: "design", export: false, remoteImages: false }, "designer", false, true).includes("jav_import_svg"));
});

test("permisos: agentes en paralelo (spec 021 · D5)", () => {
  const denied = ["jav_undo", "jav_import_kit", "jav_create_document", "jav_open_document", "jav_apply_style"];
  const grouped = toolsFor({ level: "documents", export: true, remoteImages: false }, "designer", false, true);
  for (const name of denied) assert.ok(!grouped.includes(name), name);
  for (const name of ["jav_batch_design", "jav_set_variables", "jav_find_space", "jav_export_html", "jav_list_styles", "jav_get_style", ...READ_TOOLS]) {
    assert.ok(grouped.includes(name), name);
  }
  // Sin grupo, todo como antes.
  assert.ok(toolsFor({ level: "documents", export: true, remoteImages: false }, "designer", false).includes("jav_undo"));
  // El Crítico de un grupo sigue con READ_TOOLS.
  assert.deepEqual(toolsFor({ level: "documents", export: true, remoteImages: false }, "critic", false, true), READ_TOOLS);
});

test("permisos: ninguna combinación concede las herramientas de lanzar agentes", () => {
  const roles: AgentRole[] = ["designer", "critic", "ui", "ux"];
  const levels: PermissionLevel[] = ["read", "design", "documents"];
  for (const role of roles)
    for (const level of levels)
      for (const planning of [false, true])
        for (const exp of [false, true])
          for (const remoteImages of [false, true])
            for (const grouped of [false, true]) {
              const tools = toolsFor({ level, export: exp, remoteImages }, role, planning, grouped);
              for (const spawn of SPAWN_TOOLS) assert.ok(!tools.includes(spawn), `${spawn} en ${role}/${level}`);
            }
  assert.deepEqual([...SPAWN_TOOLS], ["jav_team_launch", "jav_team_status", "jav_team_correct", "jav_team_stop", "jav_team_resume", "jav_team_revert", "jav_team_archive", "jav_spawn_agents", "jav_agents_status", "jav_recover_agents", "jav_stop_agents", "jav_pick_variant"]);
});

test("groupSettings: sin plan, documents → design y read es un error", () => {
  const base = parseSettings("claude", { plan: true, effort: "low", budgetUsd: 1, permissions: { level: "documents", export: true } });
  assert.deepEqual(groupSettings(base), { ...base, plan: false, permissions: { level: "design", export: true, remoteImages: false } });
  assert.equal(base.plan, true, "no muta el original");
  assert.equal(groupSettings(parseSettings("codex", undefined)).permissions.level, "design");
  assert.throws(() => groupSettings(parseSettings("claude", { permissions: { level: "read" } })), /Con Solo lectura los agentes no pueden diseñar; elige Editar\./);
});

test("contextTokens: solo valores conocidos y respaldo por modelo (spec 022 · D1)", () => {
  // Claude manda la ventana en el stream (`modelUsage[…].contextWindow`): sin valor en el catálogo.
  for (const m of CAPABILITIES.claude.models) assert.equal(m.contextTokens, undefined, m.id);
  assert.equal(modelContextTokens("codex", "gpt-6.1-sol"), 475_000);
  assert.equal(modelContextTokens("codex", "gpt-6-astra"), 258_400);
  assert.equal(modelContextTokens("codex", "gpt-6-luna"), 258_400);
  assert.equal(modelContextTokens("codex", ""), undefined, "el modelo por defecto de Codex es el de la persona");
  assert.equal(modelContextTokens("claude", "sonnet"), undefined);
  assert.equal(modelContextTokens("codex", "desconocido"), undefined);
  assert.equal(modelContextTokens("codex", undefined), undefined);
  for (const m of [...CAPABILITIES.claude.models, ...CAPABILITIES.codex.models]) {
    if (m.contextTokens !== undefined) assert.ok(Number.isInteger(m.contextTokens) && m.contextTokens > 0, m.id);
  }
});

test("permisos: ningún turno de chat recibe herramientas de red arbitraria", () => {
  assert.deepEqual([...WEB_TOOLS], ["jav_registry", "jav_import_web"]);
  const roles: AgentRole[] = ["designer", "critic", "ui", "ux"];
  const levels: PermissionLevel[] = ["read", "design", "documents"];
  for (const role of roles)
    for (const level of levels)
      for (const planning of [false, true])
        for (const exp of [false, true])
          for (const remoteImages of [false, true])
            for (const grouped of [false, true]) {
              const tools = toolsFor({ level, export: exp, remoteImages }, role, planning, grouped);
              for (const web of WEB_TOOLS) assert.ok(!tools.includes(web), `${web} en ${role}/${level}/plan:${planning}/remotas:${remoteImages}/grupo:${grouped}`);
            }
  assert.ok(!(READ_TOOLS as readonly string[]).includes("jav_import_web"));
  assert.ok(!(SPAWN_TOOLS as readonly string[]).includes("jav_import_web"), "lista propia, no mezclada con lanzar agentes");
});

test("033 · jav_list_icons es de solo lectura: en READ_TOOLS y lo recibe el Crítico, el plan y los agentes de grupo", () => {
  assert.ok(READ_TOOLS.includes("jav_list_icons"));
  const all = { level: "documents", export: true, remoteImages: false } as const;
  assert.ok(toolsFor(all, "critic", false).includes("jav_list_icons"));
  assert.ok(toolsFor(all, "designer", true).includes("jav_list_icons"));
  assert.ok(toolsFor(all, "designer", false, true).includes("jav_list_icons"));
  assert.ok(toolsFor({ level: "read", export: false, remoteImages: false }, "designer", false).includes("jav_list_icons"));
});

test("esfuerzo efectivo: contenido por defecto solo al diseñar (Opus bajo, el resto medio); lo elegido gana", () => {
  const base = parseSettings("claude", undefined);
  assert.equal(base.effort, null, "el ajuste guardado no cambia");
  assert.equal(effectiveEffort("claude", base, "designer"), "low");
  assert.equal(effectiveEffort("claude", parseSettings("claude", { model: "claude-sonnet-5-6" }), "ui"), "medium");
  assert.equal(effectiveEffort("claude", base, "critic"), null);
  assert.equal(effectiveEffort("claude", base, "designer", true), null);
  assert.equal(effectiveEffort("claude", parseSettings("claude", { effort: "low" }), "designer"), "low");
  assert.equal(effectiveEffort("claude", parseSettings("claude", { effort: "max" }), "critic"), "max");
  assert.equal(effectiveEffort("codex", parseSettings("codex", undefined), "designer"), "medium");
  assert.equal(leadSettings(base).effort, "low", "el coordinador responde pronto");
  assert.equal(leadSettings(parseSettings("claude", { effort: "max" })).effort, "medium");
  assert.equal(effectiveEffort("claude", parseSettings("claude", { model: "claude-haiku-5-5" }), "designer"), null, "Haiku sin esfuerzo");
  // Hilos antiguos con alias siguen migrando.
  assert.equal(parseSettings("claude", undefined, "sonnet").model, "claude-sonnet-5-6");
});

test("herramientas de equipo y registries: fuera de los turnos normales del chat", () => {
  assert.deepEqual(TEAM_TOOLS, ["jav_preview_design", "jav_team_message"]);
  for (const name of ["jav_preview_design", "jav_team_message", "jav_list_registries"]) assert.ok(!READ_TOOLS.includes(name), name);
  for (const role of ["designer", "critic", "ui", "ux"] as AgentRole[]) {
    for (const planning of [false, true]) {
      const tools = toolsFor({ level: "documents", export: true, remoteImages: false, assets: true }, role, planning);
      assert.ok(!tools.includes("jav_team_message") && !tools.includes("jav_list_registries"));
      assert.ok(tools.includes("jav_audit_design") && tools.includes("jav_get_text_fit"));
    }
  }
  // Participante de equipo: recibe su canal, de lectura, también con Solo lectura.
  const team = toolsFor({ level: "read", export: false, remoteImages: false }, "designer", false, false, true);
  assert.deepEqual(team, [...READ_TOOLS, ...TEAM_TOOLS]);
  assert.ok(!team.includes("jav_batch_design"));
});


test("Haiku no recibe esfuerzo explícito heredado al cambiar de modelo", () => {
  for (const role of ["designer", "critic"] as const) {
    for (const grouped of [false, true]) {
      assert.equal(effectiveEffort("claude", parseSettings("claude", { model: "claude-haiku-5-5", effort: "high" }), role), null);
    }
  }
});
