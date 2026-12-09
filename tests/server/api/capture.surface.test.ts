import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentRole } from "../../../src/core/agents/chat.ts";
import { toolsFor, type AgentPermissions, type PermissionLevel } from "../../../src/core/agents/settings.ts";
import { TOOL_NAMES, TOOLS } from "../../../src/core/agents/tools.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { BROWSER_CAPTURE_MESSAGE_TYPES, CAPTURE_MESSAGE_TYPES, DESKTOP_CAPTURE_MESSAGE_TYPES } from "../../../src/server/editor/captureMessages.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

// «Capturar web» (spec 066 · F2-T9, C8, D12): solo el WS del editor. Ni el objeto `rpc` de `POST /api/rpc`, ni el
// catálogo de herramientas, ni el MCP conocen los nombres nuevos. Se comparan nombres EXACTOS (no la subcadena
// «capture»: ya existen `captureLayoutOf`, `captureLayoutText` y otros nombres legítimos).

const NEW_NAMES = [
  "capture",
  "captureRpc",
  "takeCapture",
  "captureWeb",
  "liveCapture",
  "openCapture",
  "closeCapture",
  "cancelCapture",
  "clearCaptureData",
  "captureSettings",
  "saveCaptureSettings",
  "LIVE_CAPTURE_LIMITS",
  "jav_capture",
  "jav_capture_web",
  "jav_take_capture",
  "jav_live_capture",
  ...CAPTURE_MESSAGE_TYPES,
  // Vista integrada (fase 4) y navegador integrado (C11): tampoco por RPC ni MCP.
  ...DESKTOP_CAPTURE_MESSAGE_TYPES,
  ...BROWSER_CAPTURE_MESSAGE_TYPES,
  "captureSearch",
  "searchCapture",
  "captureHistory",
  "captureHistoryDelete",
  "captureParent",
  "pickParent",
  "jav_capture_search",
  "jav_capture_history",
  "jav_search_web",
  "jav_browse",
] as const;

const MCP_SOURCE = readFileSync(new URL("../../../src/server/mcp.ts", import.meta.url), "utf8");
const MAIN_SOURCE = readFileSync(new URL("../../../src/server/main.ts", import.meta.url), "utf8");

test("los tipos de mensaje de la captura son exactamente los de la tabla de la spec", () => {
  assert.deepEqual([...CAPTURE_MESSAGE_TYPES], [
    "capture:open",
    "capture:close",
    "capture:take",
    "capture:recover",
    "capture:decide",
    "capture:cancel",
    "capture:settings",
    "capture:saveSettings",
    "capture:clearData",
  ]);
  assert.ok(Object.isFrozen(CAPTURE_MESSAGE_TYPES));
});

test("ningún nombre nuevo de la captura está entre las claves del objeto rpc", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-capture-surface-"));
  try {
    const store = new DocStore(dir);
    await store.init();
    const bridge: EditorBridge = { connected: () => true, request: async () => ({ ok: true }) };
    const rpc = createRpc(store, bridge, new AttachmentStore(dir));
    const keys = new Set(Object.keys(rpc));
    assert.ok(keys.size > 10, "el rpc tiene sus métodos de siempre");
    for (const name of NEW_NAMES) assert.equal(keys.has(name), false, `rpc.${name} no debe existir`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ningún nombre nuevo está en el catálogo de herramientas ni en el MCP", () => {
  const registered = [...MCP_SOURCE.matchAll(/registerTool\(\s*"([^"]+)"/g)].map((m) => m[1]!);
  assert.ok(registered.length > 10);
  for (const name of NEW_NAMES) {
    assert.equal(Object.hasOwn(TOOLS, name), false, `${name} no es herramienta`);
    assert.equal((TOOL_NAMES as readonly string[]).includes(name), false);
    assert.equal(registered.includes(name), false, `el MCP no registra ${name}`);
  }
  // El MCP tampoco habla del canal ni de su manejador.
  for (const s of [...CAPTURE_MESSAGE_TYPES, ...DESKTOP_CAPTURE_MESSAGE_TYPES, ...BROWSER_CAPTURE_MESSAGE_TYPES, "captureMessages", "captureHistory", "createCaptureRpc", "createCaptureMessageHandler", "headedSource"]) {
    assert.equal(MCP_SOURCE.includes(s), false, `mcp.ts no menciona ${s}`);
  }
});

test("toolsFor no concede nada de la captura a ningún rol, nivel, plan, grupo ni equipo", () => {
  const roles: AgentRole[] = ["designer", "critic", "ui", "ux"];
  const levels: PermissionLevel[] = ["read", "design", "documents"];
  const catalog = new Set<string>(TOOL_NAMES);
  for (const role of roles)
    for (const level of levels)
      for (const planning of [false, true])
        for (const grouped of [false, true])
          for (const team of [false, true])
            for (const flags of [{ export: false, assets: false }, { export: true, assets: true }]) {
              const permissions: AgentPermissions = { level, remoteImages: true, ...flags };
              const tools = toolsFor(permissions, role, planning, grouped, team);
              for (const t of tools) assert.ok(catalog.has(t), `${t} es del catálogo`);
              for (const name of NEW_NAMES) assert.equal(tools.includes(name), false);
            }
});

test("main.ts: el manejador de la captura solo entra por el WS del editor, nunca en rpc ni baseRpc", () => {
  const uses = [...MAIN_SOURCE.matchAll(/(?<![./])\bcaptureMessages\b(?!\.ts)/g)].length;
  // La definición y el paso a `createEditorMessageHandler({…, capture: captureMessages})`.
  assert.equal(uses, 2);
  assert.match(MAIN_SOURCE, /createEditorMessageHandler\(\{[^}]*\bcapture: captureMessages\b[^}]*\}\)/);
  // El `captureRpc` solo vive dentro del manejador: ni `rpc` ni `baseRpc` lo reciben.
  assert.equal([...MAIN_SOURCE.matchAll(/\bcreateCaptureRpc\(/g)].length, 1);
  assert.doesNotMatch(MAIN_SOURCE, /\b(?:rpc|baseRpc)\.(?:capture|takeCapture|captureRpc)\b/);
});
