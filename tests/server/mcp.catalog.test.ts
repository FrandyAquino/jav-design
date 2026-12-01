import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { isExternalOnly, isGroupDenied, TOOL_NAMES } from "../../src/core/agents/tools.ts";

const MCP_SOURCE = readFileSync(new URL("../../src/server/mcp.ts", import.meta.url), "utf8");
const registered = [...MCP_SOURCE.matchAll(/registerTool\(\s*"(jav_[a-z_]+)"/g)].map((m) => m[1]!);

test("el MCP registra exactamente las herramientas del catálogo, una vez cada una", () => {
  assert.deepEqual([...registered].sort(), [...TOOL_NAMES].sort());
});

test("lanzar agentes y acceder a webs/registries requiere agente externo", () => {
  assert.deepEqual(
    TOOL_NAMES.filter(isExternalOnly).sort(),
    ["jav_agents_status", "jav_import_web", "jav_pick_variant", "jav_recover_agents", "jav_registry", "jav_spawn_agents", "jav_stop_agents", "jav_team_archive", "jav_team_correct", "jav_team_launch", "jav_team_resume", "jav_team_revert", "jav_team_status", "jav_team_stop"],
  );
});

test("un agente en paralelo no recibe historial, kits, estilos, documentos, librerías ni red", () => {
  assert.deepEqual(TOOL_NAMES.filter(isGroupDenied).sort(), [
    "jav_apply_style",
    "jav_code_session",
    "jav_create_document",
    "jav_export_site",
    "jav_generate_image",
    "jav_import_document",
    "jav_import_kit",
    "jav_library",
    "jav_open_document",
    "jav_redo",
    "jav_registry",
    "jav_run_code",
    "jav_save_brand_style",
    "jav_stock_photo",
    "jav_undo",
  ]);
  assert.equal(isGroupDenied("__proto__"), false);
});
