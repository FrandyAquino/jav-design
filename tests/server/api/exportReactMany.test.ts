import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { MAX_EXPORT_IDS } from "../../../src/core/agents/toolLimits.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

// RPC `exportReact` con `ids` o `page` (spec 028 · D4).

const bridge: EditorBridge = { connected: () => false, async request() { return { ok: true }; } };

let dir = "";
let store: DocStore;
let rpc: ReturnType<typeof createRpc>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-react-many-"));
  store = new DocStore(dir);
  await store.init();
  await store.activate(await store.create("Prueba", "blank"));
  rpc = createRpc(store, bridge, new AttachmentStore(dir));
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

const frame = (id: string, name: string, x = 0) => ({ type: "frame", id, name, x, y: 0, width: 100, height: 80 });

interface Out { name: string; tsx: string; css: string; themeFile: string }

/** «Inicio» (activa) con Hero y Pie; «Otra» con Aparte. */
async function setup() {
  await rpc.batch({
    ops: [
      { op: "renamePage", page: store.activePage(), name: "Inicio" },
      { op: "insert", node: frame("hero", "Hero") },
      { op: "insert", node: frame("pie", "Pie", 200) },
      { op: "addPage", name: "Otra", as: "otra" },
      { op: "insert", page: "@otra", node: frame("aparte", "Aparte") },
    ],
  });
}

test("ids: dos frames en un solo .tsx, una función exportada por raíz", async () => {
  await setup();
  const out = (await rpc.exportReact({ ids: ["hero", "pie"] })) as Out;
  assert.match(out.tsx, /export function Hero\(/);
  assert.match(out.tsx, /export function Pie\(/);
  assert.equal(typeof out.name, "string");
  assert.ok(out.name.length > 0);
  assert.ok(out.css.length > 0);
});

test("page: exporta la página por nombre con sus raíces y no las de otra", async () => {
  await setup();
  const out = (await rpc.exportReact({ page: "Inicio" })) as Out;
  assert.match(out.tsx, /export function Hero\(/);
  assert.match(out.tsx, /export function Pie\(/);
  assert.doesNotMatch(out.tsx, /export function Aparte\(/);
  await assert.rejects(rpc.exportReact({ page: "No existe" }));
});

test("id sigue igual que antes", async () => {
  await setup();
  const out = (await rpc.exportReact({ id: "hero" })) as Out;
  assert.equal(out.name, "Hero");
  assert.doesNotMatch(out.tsx, /export function Pie\(/);
  await assert.rejects(rpc.exportReact({}), /falta el parámetro "id"/);
});

test("combinaciones inválidas: más de uno de id/ids/page", async () => {
  await setup();
  await assert.rejects(rpc.exportReact({ id: "hero", ids: ["pie"] }), /solo uno/);
  await assert.rejects(rpc.exportReact({ id: "hero", page: "Inicio" }), /solo uno/);
  await assert.rejects(rpc.exportReact({ ids: ["hero"], page: "Inicio" }), /solo uno/);
});

test("ids: lista vacía, no lista, ids vacíos o demasiados se rechazan", async () => {
  await setup();
  await assert.rejects(rpc.exportReact({ ids: [] }), /no vacía/);
  await assert.rejects(rpc.exportReact({ ids: "hero" }), /no vacía/);
  await assert.rejects(rpc.exportReact({ ids: ["hero", ""] }), /no vacíos/);
  await assert.rejects(rpc.exportReact({ ids: ["hero", 3] }), /no vacíos/);
  const many = Array.from({ length: MAX_EXPORT_IDS + 1 }, () => "hero");
  await assert.rejects(rpc.exportReact({ ids: many }), /como máximo 50/);
});

test("solo lectura: ids y page se rechazan como id", async () => {
  await setup();
  const message = "El Crítico de variantes solo puede mirar: no cambia el documento.";
  const judged = createRpc(store, bridge, new AttachmentStore(dir), { readOnlyOf: (agent) => agent.startsWith("Iris") });
  await assert.rejects(judged.exportReact({ agent: "Iris · Crítico", ids: ["hero", "pie"] }), { message });
  await assert.rejects(judged.exportReact({ agent: "Iris · Crítico", page: "Inicio" }), { message });
  await assert.rejects(judged.exportReact({ agent: "Iris · Crítico", ids: [] }), { message });
});
