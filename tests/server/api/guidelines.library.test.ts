import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { isExternalOnly } from "../../../src/core/agents/tools.ts";
import { GUIDELINE_TOPICS, guidelines, OPS_REFERENCE } from "../../../src/server/api/guidelines.ts";

// Spec 032 · D11: guía `libraries`, línea de OPS_REFERENCE y las tres herramientas del MCP.

test("tema libraries con el texto de la spec", () => {
  assert.ok(GUIDELINE_TOPICS.includes("libraries"));
  const text = guidelines("libraries");
  assert.ok(text.startsWith("Librerías compartidas\n"));
  for (const part of [
    'jav_library {"action":"publish"}',
    "jav_list_libraries → librerías, vínculos y su estado (ok, outdated, missing…)",
    'jav_library {"action":"use","library":"Kit Marca","components":["Botón"]}',
    '{"op":"insert","node":{"type":"instance","ref":"<id>"}}',
    '"reconnect" con "to"',
    '"variables": "keep" (por defecto) | "replace" | "rename" (las copiadas pasan a $nombre-2)',
    'jav_copy_nodes {"from":"<docId>","ids":["…"],"variables":"rename"}',
    "En paralelo (grupo) no puedes usar jav_library; sí jav_copy_nodes dentro de tu zona (solo variables nuevas).",
  ]) assert.ok(text.includes(part), part);
});

test("OPS_REFERENCE: línea de librerías justo tras la de variantes", () => {
  const line =
    'Librerías: las copias de componentes de una librería están en páginas ocultas (pages[].library) y son de solo lectura; úsalas con instancias (ref) y cámbialas con jav_library. Guía: jav_get_guidelines("libraries").';
  const lines = OPS_REFERENCE.split("\n");
  const at = lines.indexOf(line);
  assert.ok(at > 0);
  assert.ok(lines[at - 1].startsWith("Variantes: "));
});

test("mcp.ts registra las tres herramientas con noRemote en las que escriben", async () => {
  const src = await readFile(new URL("../../../src/server/mcp.ts", import.meta.url), "utf8");
  for (const [tool, method] of [
    ["jav_list_libraries", "listLibraries"],
    ["jav_library", "library"],
    ["jav_copy_nodes", "copyNodes"],
  ] as const) {
    const at = src.indexOf(`"${tool}",`);
    assert.ok(at > 0, tool);
    const block = src.slice(at, src.indexOf("server.registerTool(", at));
    assert.ok(block.includes(`call("${method}"`), method);
    assert.equal(block.includes("...noRemote()"), tool !== "jav_list_libraries", tool);
    assert.ok(block.includes("description:"));
  }
  // También los agentes del chat (con JAV_ALLOWED_TOOLS) las tienen.
  for (const tool of ["jav_list_libraries", "jav_library", "jav_copy_nodes"] as const) assert.ok(!isExternalOnly(tool), tool);
  // Sin red ni procesos nuevos en el MCP: solo `call` al servidor local.
  const block = src.slice(src.indexOf('"jav_list_libraries"'), src.indexOf('"jav_undo"'));
  assert.ok(!/fetch\(|spawn\(/.test(block));
});
