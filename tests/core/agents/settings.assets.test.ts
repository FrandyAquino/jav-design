import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentRole } from "../../../src/core/agents/chat.ts";
import { groupSettings, parseSettings, toolsFor, type PermissionLevel } from "../../../src/core/agents/settings.ts";
import { ASSET_NET_TOOLS, READ_TOOLS } from "../../../src/core/agents/tools.ts";
import { judgeSettings } from "../../../src/server/agents/groupThreads.ts";

// Spec 034 · D12, S1, S14: las herramientas de red solo con `assets`, nivel ≠ read, no Crítico, no plan, no grupo.

const LOCAL = ["jav_remove_background", "jav_vectorize"];

test("toolsFor: matriz rol × nivel × plan × grupo × assets", () => {
  for (const role of ["designer", "critic", "ui", "ux"] as AgentRole[])
    for (const level of ["read", "design", "documents"] as PermissionLevel[])
      for (const planning of [false, true])
        for (const grouped of [false, true])
          for (const assets of [false, true]) {
            const tools = toolsFor({ level, export: true, remoteImages: true, assets }, role, planning, grouped);
            const where = `${role}/${level}/plan:${planning}/grupo:${grouped}/assets:${assets}`;
            const net = assets && level !== "read" && role !== "critic" && !planning && !grouped;
            for (const t of ASSET_NET_TOOLS) assert.equal(tools.includes(t), net, `${t} en ${where}`);
            const design = level !== "read" && role !== "critic" && !planning;
            for (const t of LOCAL) assert.equal(tools.includes(t), design, `${t} en ${where}`);
            if (!design) assert.deepEqual(tools, READ_TOOLS, where);
          }
  assert.deepEqual([...ASSET_NET_TOOLS], ["jav_generate_image", "jav_stock_photo"]);
  for (const t of [...ASSET_NET_TOOLS, ...LOCAL]) assert.ok(!READ_TOOLS.includes(t), `${t} nunca en READ_TOOLS`);
});

test("toolsFor: sin assets (ausente) no hay red aunque esté remoteImages", () => {
  const tools = toolsFor({ level: "documents", export: true, remoteImages: true }, "designer", false);
  for (const t of ASSET_NET_TOOLS) assert.ok(!tools.includes(t));
  assert.ok(tools.includes("jav_vectorize") && tools.includes("jav_remove_background"));
});

test("parseSettings: assets solo con true estricto; ausente si no", () => {
  assert.equal(parseSettings("claude", { permissions: { assets: true } }).permissions.assets, true);
  for (const v of [undefined, false, "true", 1, {}, null]) {
    const p = parseSettings("claude", { permissions: { assets: v } }).permissions;
    assert.ok(!("assets" in p), String(v));
  }
  // Con Solo lectura se guarda, pero toolsFor no da nada de red.
  const read = parseSettings("codex", { permissions: { level: "read", assets: true } });
  assert.equal(read.permissions.assets, true);
  for (const t of ASSET_NET_TOOLS) assert.ok(!toolsFor(read.permissions, "designer", false).includes(t));
});

test("groupSettings y judgeSettings quitan assets", () => {
  const base = parseSettings("claude", { permissions: { level: "documents", export: true, assets: true } });
  const g = groupSettings(base);
  assert.ok(!g.permissions.assets);
  assert.equal(base.permissions.assets, true, "no muta el original");
  for (const t of ASSET_NET_TOOLS) assert.ok(!toolsFor(g.permissions, "designer", false, true).includes(t));
  // Aunque se pasen sus ajustes sin grupo, sin assets no hay red.
  for (const t of ASSET_NET_TOOLS) assert.ok(!toolsFor(g.permissions, "designer", false, false).includes(t));
  const j = judgeSettings(base);
  assert.ok(!j.permissions.assets);
  assert.equal(j.permissions.level, "read");
});
