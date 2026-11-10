import assert from "node:assert/strict";
import { test } from "node:test";
import { toolsFor, type AgentPermissions } from "../../../src/core/agents/settings.ts";
import { READ_TOOLS } from "../../../src/core/agents/tools.ts";

// Spec 032 · D11, S10: herramientas de librerías por rol, nivel, plan y grupo.

const LEVELS: AgentPermissions[] = [
  { level: "read", export: true, remoteImages: true },
  { level: "design", export: false, remoteImages: false },
  { level: "documents", export: true, remoteImages: true },
];

test("jav_list_libraries está en READ_TOOLS; jav_library y jav_copy_nodes nunca", () => {
  assert.ok(READ_TOOLS.includes("jav_list_libraries"));
  assert.ok(!READ_TOOLS.includes("jav_library"));
  assert.ok(!READ_TOOLS.includes("jav_copy_nodes"));
});

test("Crítico, plan y nivel read: solo lectura (jav_list_libraries sí, escribir no)", () => {
  const cases = [
    ...LEVELS.map((p) => toolsFor(p, "critic", false)),
    ...LEVELS.map((p) => toolsFor(p, "critic", false, true)),
    ...LEVELS.map((p) => toolsFor(p, "ui", true)),
    ...LEVELS.map((p) => toolsFor(p, "designer", true, true)),
    toolsFor(LEVELS[0], "ui", false),
    toolsFor(LEVELS[0], "ux", false, true),
  ];
  for (const tools of cases) {
    assert.deepEqual(tools, READ_TOOLS);
    assert.ok(tools.includes("jav_list_libraries"));
    assert.ok(!tools.includes("jav_library") && !tools.includes("jav_copy_nodes"));
  }
});

test("diseño y documentos: jav_library y jav_copy_nodes, una vez cada una", () => {
  for (const p of LEVELS.slice(1)) {
    for (const role of ["ui", "ux", "designer"] as const) {
      const tools = toolsFor(p, role, false);
      assert.equal(tools.filter((t) => t === "jav_library").length, 1);
      assert.equal(tools.filter((t) => t === "jav_copy_nodes").length, 1);
      assert.equal(tools.filter((t) => t === "jav_list_libraries").length, 1);
    }
  }
});

test("grupo: sin jav_library, con jav_copy_nodes y jav_list_libraries", () => {
  for (const p of LEVELS.slice(1)) {
    const tools = toolsFor(p, "designer", false, true);
    assert.ok(!tools.includes("jav_library"));
    assert.ok(tools.includes("jav_copy_nodes"));
    assert.ok(tools.includes("jav_list_libraries"));
    // `grouped` solo quita: todo lo del grupo está también sin grupo.
    const solo = toolsFor(p, "designer", false);
    assert.ok(tools.every((t) => solo.includes(t)));
  }
});
