import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { TOOLS, TOOL_NAMES, toolAnnotations } from "../../src/core/agents/tools.ts";

const MCP_SOURCE = readFileSync(new URL("../../src/server/mcp.ts", import.meta.url), "utf8");
const registered = [...MCP_SOURCE.matchAll(/registerTool\(\s*"(jav_[a-z_]+)"/g)].map((m) => m[1]! as keyof typeof TOOLS);

test("toda herramienta registrada tiene anotaciones completas del catálogo", () => {
  assert.ok(registered.length > 0);
  for (const name of registered) {
    const a = toolAnnotations(name);
    assert.ok(a.title.trim().length > 0 && a.title.length <= 40, name);
    for (const key of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const) assert.equal(typeof a[key], "boolean", `${name}.${key}`);
  }
});

test("las anotaciones son coherentes con el nivel: read ⇔ solo lectura, y solo lectura nunca destruye", () => {
  for (const name of TOOL_NAMES) {
    const a = toolAnnotations(name);
    assert.equal(a.readOnlyHint, TOOLS[name].tier === "read", name);
    if (a.readOnlyHint) {
      assert.equal(a.destructiveHint, false, name);
      assert.equal(a.idempotentHint, true, name);
    }
  }
});

test("solo salen a la red las herramientas de red", () => {
  assert.deepEqual(TOOL_NAMES.filter((n) => toolAnnotations(n).openWorldHint).sort(), ["jav_generate_image", "jav_import_web", "jav_registry", "jav_stock_photo"]);
  for (const n of TOOL_NAMES) if (TOOLS[n].tier === "assets" || TOOLS[n].tier === "web") assert.equal(toolAnnotations(n).openWorldHint, true, n);
});

test("lo que borra o sustituye se marca destructivo", () => {
  for (const n of ["jav_batch_design", "jav_undo", "jav_redo", "jav_stop_agents", "jav_team_stop", "jav_team_revert", "jav_library", "jav_set_variables", "jav_pick_variant"] as const) {
    assert.equal(toolAnnotations(n).destructiveHint, true, n);
  }
  for (const n of ["jav_create_document", "jav_import_svg", "jav_create_comment", "jav_export_image"] as const) assert.equal(toolAnnotations(n).destructiveHint, false, n);
});

test("el MCP toma título y anotaciones del catálogo al registrar", () => {
  assert.match(MCP_SOURCE, /toolAnnotations\(name\)/);
  assert.match(MCP_SOURCE, /annotations: \{ title, \.\.\.annotations \}/);
});
