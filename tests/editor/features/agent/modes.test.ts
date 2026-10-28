// Vive en src/editor/ (no en lib/) para que lo recoja el glob de `npm test` (src/**/*.test.ts sin globstar).
import assert from "node:assert/strict";
import { test } from "node:test";
import { CAPABILITIES, defaultSettings, parseSettings, toolsFor, type AgentSettings } from "../../../../src/core/agents/settings.ts";
import { ROLES, type AgentProvider } from "../../../../src/core/agents/chat.ts";
import { canPlan, normalizeSettings, permissionMode, planAllowed, settingsToSend, togglePlan, withMode, type PermissionMode } from "../../../../src/editor/features/agent/modes.ts";

const perms = (level: "read" | "design" | "documents", exp = false, remoteImages = false) => ({ level, export: exp, remoteImages });

test("modos: sin ajustes guardados, los de por defecto (Editar)", () => {
  assert.deepEqual(normalizeSettings("claude", undefined), defaultSettings("claude"));
  assert.deepEqual(normalizeSettings("codex", { model: "no-existe" }), defaultSettings("codex"));
  assert.equal(permissionMode(normalizeSettings("claude", undefined).permissions), "edit");
});

test("modos: el modelo antiguo se migra", () => {
  assert.equal(normalizeSettings("claude", undefined, "opus").model, "claude-opus-5-5");
});

test("modos: combinaciones antiguas nunca amplían permisos", () => {
  const a = normalizeSettings("claude", { permissions: perms("design", true) });
  assert.deepEqual([a.permissions.level, a.permissions.export], ["design", false]);
  const b = normalizeSettings("claude", { permissions: perms("documents", false) });
  assert.deepEqual([b.permissions.level, b.permissions.export], ["design", false]);
  const c = normalizeSettings("claude", { permissions: perms("documents", true) });
  assert.equal(permissionMode(c.permissions), "full");
});

test("modos: las imágenes remotas nunca salen activadas desde el compositor", () => {
  for (const level of ["read", "design", "documents"] as const) {
    assert.equal(normalizeSettings("claude", { permissions: perms(level, true, true) }).permissions.remoteImages, false);
  }
  for (const mode of ["read", "edit", "full"] as const) {
    assert.equal(withMode({ ...defaultSettings("codex"), permissions: perms("design", false, true) }, mode).permissions.remoteImages, false);
  }
});

test("modos: cada modo da las herramientas esperadas", () => {
  const tools = (mode: "read" | "edit" | "full") => toolsFor(withMode(defaultSettings("claude"), mode).permissions, "ui", false);
  assert.ok(!tools("read").includes("jav_batch_design"));
  assert.ok(tools("edit").includes("jav_batch_design"));
  assert.ok(!tools("edit").includes("jav_create_document"));
  assert.ok(!tools("edit").includes("jav_export_react"));
  assert.ok(tools("full").includes("jav_create_document"));
  assert.ok(tools("full").includes("jav_export_react"));
});

test("modos: Solo lectura apaga y bloquea el plan; el resto lo conserva", () => {
  const s = normalizeSettings("claude", { plan: true, permissions: perms("read") });
  assert.equal(s.plan, false);
  assert.equal(canPlan(s), false);
  assert.equal(togglePlan(s).plan, false);
  const planned = { ...defaultSettings("claude"), plan: true };
  assert.equal(withMode(planned, "read").plan, false);
  assert.equal(withMode(planned, "full").plan, true);
  assert.equal(togglePlan(defaultSettings("claude")).plan, true);
});

test("envío: el Crítico y Solo lectura nunca envían plan; las imágenes remotas siempre apagadas", () => {
  const planned: AgentSettings = { ...defaultSettings("claude"), plan: true, permissions: perms("design", false, true) };
  assert.equal(settingsToSend(planned, "ui").plan, true);
  assert.equal(settingsToSend(planned, "ux").plan, true);
  assert.equal(settingsToSend(planned, "critic").plan, false);
  assert.equal(settingsToSend({ ...planned, permissions: perms("read") }, "ui").plan, false);
  assert.equal(settingsToSend(planned, "ui").permissions.remoteImages, false);
  assert.equal(planAllowed(planned, "critic"), false);
  // No muta las preferencias: el plan guardado vuelve al cambiar de rol.
  assert.equal(planned.plan, true);
});

test("envío: toda combinación del compositor pasa la validación del servidor", () => {
  const modes: PermissionMode[] = ["read", "edit", "full"];
  let checked = 0;
  for (const provider of ["claude", "codex"] as AgentProvider[]) {
    const caps = CAPABILITIES[provider];
    for (const model of caps.models)
      for (const effort of [null, ...caps.efforts.map((e) => e.id)])
        for (const mode of modes)
          for (const plan of [false, true])
            for (const budgetUsd of [null, 0.05, 2.5, 100])
              for (const role of ROLES.map((r) => r.id)) {
                const raw = { model: model.id, effort, plan, budgetUsd, permissions: perms("documents", true, true) };
                const fromMode = withMode(parseSettings(provider, raw), mode);
                const normalized = normalizeSettings(provider, { ...raw, permissions: fromMode.permissions });
                for (const s of [fromMode, normalized, settingsToSend(fromMode, role), settingsToSend(normalized, role)]) {
                  const parsed = parseSettings(provider, s);
                  assert.equal(parsed.permissions.remoteImages, false);
                  assert.equal(parsed.model, model.id);
                  assert.equal(parsed.effort, effort);
                  assert.equal(parsed.budgetUsd, caps.supportsBudget ? budgetUsd : null);
                  assert.equal(permissionMode(parsed.permissions), mode);
                  if (mode === "read") assert.equal(parsed.plan, false);
                }
                const sent = parseSettings(provider, settingsToSend(normalized, role));
                if (role === "critic" || mode === "read") assert.equal(sent.plan, false);
                else assert.equal(sent.plan, plan);
                checked++;
              }
  }
  assert.ok(checked > 500);
});
