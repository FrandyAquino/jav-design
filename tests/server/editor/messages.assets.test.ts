import assert from "node:assert/strict";
import { test } from "node:test";
import type { WebSocket } from "ws";
import { AssetError, type AssetJobView } from "../../../src/core/assets/assets.ts";
import type { AgentRunner } from "../../../src/server/agents/runner.ts";
import type { Rpc } from "../../../src/server/api/rpc.ts";
import type { EditorHub } from "../../../src/server/editor/hub.ts";
import {
  announceAssetJob,
  assetJobsMessage,
  assetParams,
  createEditorMessageHandler,
  type AssetsWs,
  type EditorMessage,
} from "../../../src/server/editor/messages.ts";
import type { DocStore } from "../../../src/server/storage/documents.ts";

// Spec 034 · S13: los siete `assets:*` campo a campo y firmados «Tú», respuestas solo a ese socket, `assets:jobs`
// sin dueño, hilo ni prompt.

type Sent = Record<string, unknown>;
const socket = () => {
  const sent: Sent[] = [];
  return { ws: { send: (s: string) => sent.push(JSON.parse(s) as Sent) } as unknown as WebSocket, sent };
};

const HOSTILE = { agent: "Claude", chat: true, docId: "otro", group: { id: "g1" }, x: 999, y: -5, thumbs: false, owner: "x", noRemote: false, __proto__: { agent: "p" } };
const RESULT = { id: "n1", name: "Imagen generada", width: 480, height: 320, jobId: "a000000000001", warnings: ["Se simplificó el vector para no pasar de 40 000 puntos."], provider: "local" as const };

function make(over: Partial<AssetsWs> = {}) {
  const calls: [string, Record<string, unknown>][] = [];
  const rec = (name: string) => async (p: unknown) => {
    calls.push([name, p as Record<string, unknown>]);
    announceAssetJob("a000000000001");
    return RESULT;
  };
  const assets: AssetsWs = {
    status: async () => ({ enabled: true, local: { available: true, label: "Local" }, openai: { available: false, label: "OpenAI" }, unsplash: { available: false, label: "Unsplash" }, backgroundModel: { available: false, label: "m" } }),
    generateImage: rec("generateImage") as AssetsWs["generateImage"],
    stockInsert: rec("stockInsert") as AssetsWs["stockInsert"],
    removeBackground: rec("removeBackground") as AssetsWs["removeBackground"],
    vectorize: rec("vectorize") as AssetsWs["vectorize"],
    async stockSearch(p) {
      calls.push(["stockSearch", p as unknown as Record<string, unknown>]);
      return { results: [{ photoId: "p1", description: "d", photographer: "Ana", username: "ana", profileUrl: "https://unsplash.com/@ana", width: 10, height: 10, color: null, thumb: "data:image/png;base64,AA==", extra: "fuera" } as never], total: 1, page: 1, pages: 1 };
    },
    async icon(p) {
      calls.push(["icon", p as unknown as Record<string, unknown>]);
      return { jobId: "a00000000000c", threadId: "t9" };
    },
    settled: () => Promise.resolve({ ok: true, id: "icon1" }),
    cancel: (jobId) => {
      calls.push(["cancel", { jobId }]);
      return true;
    },
    ...over,
  };
  const handle = createEditorMessageHandler({
    hub: {} as EditorHub,
    rpc: {} as Rpc,
    store: {} as DocStore,
    agents: {} as AgentRunner,
    launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"],
    assets,
  });
  return { handle, calls };
}

const m = (o: Record<string, unknown>) => ({ ...HOSTILE, ...o }) as unknown as EditorMessage;

test("campo a campo: agent, chat, docId, group, x, y del cliente nunca llegan; firma «Tú»", async () => {
  const { handle, calls } = make();
  const { ws } = socket();
  await handle(ws, m({ type: "assets:generate", ref: "r", prompt: "café", provider: "local", size: "landscape", parentId: "f1", replaceId: 7 }));
  await handle(ws, m({ type: "assets:stockSearch", ref: "r", query: "mar", orientation: "squarish", page: 2 }));
  await handle(ws, m({ type: "assets:stockInsert", ref: "r", photoId: "p1", parentId: "f1" }));
  await handle(ws, m({ type: "assets:icon", ref: "r", prompt: "cohete", style: "filled", threadId: "t9", provider: "claude" }));
  await handle(ws, m({ type: "assets:process", ref: "r", kind: "vectorize", targetId: "img", colors: 4, detail: "high", smooth: false }));
  await handle(ws, m({ type: "assets:process", ref: "r", kind: "removeBackground", targetId: "img", colors: 4 }));
  assert.deepEqual(calls, [
    ["generateImage", { agent: "Tú", prompt: "café", provider: "local", size: "landscape", parentId: "f1" }],
    ["stockSearch", { agent: "Tú", query: "mar", orientation: "squarish", page: 2, thumbs: true }],
    ["stockInsert", { agent: "Tú", photoId: "p1", parentId: "f1" }],
    ["icon", { agent: "Tú", prompt: "cohete", style: "filled", threadId: "t9", provider: "claude" }],
    ["vectorize", { agent: "Tú", id: "img", colors: 4, detail: "high", smooth: false }],
    ["removeBackground", { agent: "Tú", id: "img" }],
  ]);
  for (const [, p] of calls) for (const k of ["chat", "docId", "group", "x", "y", "owner", "noRemote"]) assert.ok(!Object.hasOwn(p, k), k);
  assert.equal(assetParams({ type: "assets:process", kind: "__proto__", targetId: "x" }), null);
  assert.equal(assetParams({ type: "assets:generate", prompt: "x".repeat(5000) })!.prompt, "", "texto enorme no llega");
});

test("respuestas solo al socket: started con jobId y un único done con id y avisos", async () => {
  const { handle } = make();
  const a = socket();
  await handle(a.ws, m({ type: "assets:generate", ref: "r1", prompt: "x" }));
  assert.deepEqual(a.sent, [
    { type: "assets:started", ref: "r1", jobId: "a000000000001" },
    { type: "assets:done", ref: "r1", jobId: "a000000000001", ok: true, id: "n1", warnings: ["Se simplificó el vector para no pasar de 40 000 puntos."] },
  ]);
  for (const s of a.sent) for (const k of ["prompt", "name", "provider"]) assert.ok(!Object.hasOwn(s, k), k);

  const icon = socket();
  await handle(icon.ws, m({ type: "assets:icon", ref: "r2", prompt: "x" }));
  assert.deepEqual(icon.sent, [
    { type: "assets:started", ref: "r2", jobId: "a00000000000c", threadId: "t9" },
    { type: "assets:done", ref: "r2", jobId: "a00000000000c", ok: true, id: "icon1" },
  ]);

  const search = socket();
  await handle(search.ws, m({ type: "assets:stockSearch", ref: "r3", query: "mar" }));
  assert.equal(search.sent.length, 1);
  const res = search.sent[0]!;
  assert.equal(res.type, "assets:stockResults");
  assert.equal(res.ok, true);
  assert.deepEqual(Object.keys((res.results as Sent[])[0]!).sort(), ["color", "description", "height", "photoId", "photographer", "profileUrl", "thumb", "username", "width"]);

  const st = socket();
  await handle(st.ws, m({ type: "assets:status", ref: "r4" }));
  assert.equal(st.sent[0]!.type, "assets:status");
  assert.equal((st.sent[0]!.status as Sent).enabled, true);
});

test("errores: del catálogo con código, sin relanzar; guarda antes del trabajo → done sin jobId", async () => {
  const { handle } = make({
    generateImage: async () => {
      throw new AssetError("disabled");
    },
    stockSearch: async () => {
      throw new AssetError("rate");
    },
    icon: async () => {
      throw new Error("Ese agente está en Solo lectura; cambia sus permisos a Editar");
    },
  });
  const a = socket();
  await handle(a.ws, m({ type: "assets:generate", ref: "r", prompt: "x" }));
  assert.deepEqual(a.sent, [{ type: "assets:done", ref: "r", ok: false, error: "La generación de assets está desactivada (JAV_ASSETS=0).", code: "disabled" }]);
  const b = socket();
  await handle(b.ws, m({ type: "assets:stockSearch", ref: "s", query: "x" }));
  assert.equal(b.sent[0]!.code, "rate");
  assert.equal(b.sent[0]!.ok, false);
  const c = socket();
  await handle(c.ws, m({ type: "assets:icon", ref: "i", prompt: "x", threadId: "grupo" }));
  assert.deepEqual(c.sent, [{ type: "assets:done", ref: "i", ok: false, error: "Ese agente está en Solo lectura; cambia sus permisos a Editar" }]);
  const d = socket();
  await handle(d.ws, m({ type: "assets:process", ref: "p", kind: "borrarTodo", targetId: "x" }));
  assert.equal(d.sent[0]!.ok, false);
});

test("sin assets: todo responde desactivado; cancel solo pasa el jobId", async () => {
  const handle = createEditorMessageHandler({
    hub: {} as EditorHub,
    rpc: {} as Rpc,
    store: {} as DocStore,
    agents: {} as AgentRunner,
    launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"],
  });
  const s = socket();
  await handle(s.ws, m({ type: "assets:generate", ref: "r", prompt: "x" }));
  assert.equal(s.sent[0]!.code, "disabled");
  await handle(s.ws, m({ type: "assets:cancel", jobId: "a000000000001" }));
  assert.equal(s.sent.length, 1, "cancel no responde");

  const { handle: h2, calls } = make();
  await h2(socket().ws, m({ type: "assets:cancel", jobId: "a000000000001", ref: "x" }));
  assert.deepEqual(calls, [["cancel", { jobId: "a000000000001" }]]);
});

test("assets:jobs: solo los campos de la vista (sin owner, threadId ni prompt)", () => {
  const view = {
    id: "a000000000001", kind: "image", docId: "d", pageId: "p", parentId: null, targetId: null,
    box: { x: 1, y: 2, width: 3, height: 4, extra: 1 }, step: "running", progress: 0.4, by: "Tú", startedAt: 5,
    owner: "Nova · Diseñador", threadId: "t1", prompt: "secreto CANARIO-034",
  } as unknown as AssetJobView;
  const msg = assetJobsMessage([view]);
  assert.equal(msg.type, "assets:jobs");
  assert.deepEqual(Object.keys(msg.jobs[0]!).sort(), ["box", "by", "docId", "id", "kind", "pageId", "parentId", "progress", "startedAt", "step", "targetId"]);
  assert.deepEqual(msg.jobs[0]!.box, { x: 1, y: 2, width: 3, height: 4 });
  assert.ok(!JSON.stringify(msg).includes("CANARIO-034"));
});

test("main.ts manda assets:jobs al conectar", async () => {
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const main = readFileSync(join(import.meta.dirname, "../../../src/server/main.ts"), "utf8");
  const conn = main.indexOf('wss.on("connection"');
  const at = main.indexOf("ws.send(JSON.stringify(assetJobsMessage(assetJobs.views())))");
  assert.ok(conn > 0 && at > conn);
});

// ── Ajustes › Proveedores de imágenes (solo por el WS del editor) ─────────────────────────────────────────────

const SECRET = "sk-CANARIO-ajustes-0123456789abcdef";

function makeSettings(fail = false) {
  const calls: unknown[] = [];
  const view = { openai: { configured: true, source: "settings" as const }, unsplash: { configured: false, source: null }, local: { url: null, source: null } };
  const assetSettings = {
    view: () => ({ ...view, secretoQueNoDebeSalir: SECRET }) as unknown as typeof view,
    async update(raw: unknown) {
      calls.push(raw);
      if (fail) {
        const { AssetSettingsError } = await import("../../../src/server/assets/settings.ts");
        throw new AssetSettingsError("La clave de OpenAI no tiene un formato válido.");
      }
      if (calls.length > 5) throw new Error(`EACCES /Users/alguien/.jav-design/private ${SECRET}`);
      return { ...view, extra: SECRET } as unknown as typeof view;
    },
  };
  const handle = createEditorMessageHandler({
    hub: {} as EditorHub,
    rpc: {} as Rpc,
    store: {} as DocStore,
    agents: {} as AgentRunner,
    launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"],
    assetSettings,
  });
  return { handle, calls };
}

test("assets:settings: estado sin secretos, campo a campo y solo a este socket", async () => {
  const { handle } = makeSettings();
  const s = socket();
  await handle(s.ws, m({ type: "assets:settings", ref: "q1" }));
  assert.deepEqual(s.sent, [
    { type: "assets:settings", ref: "q1", ok: true, settings: { openai: { configured: true, source: "settings" }, unsplash: { configured: false, source: null }, local: { url: null, source: null } } },
  ]);
  assert.ok(!JSON.stringify(s.sent).includes(SECRET));
});

test("assets:saveSettings: solo los tres campos; respuesta sin secretos; errores saneados", async () => {
  const { handle, calls } = makeSettings();
  const s = socket();
  await handle(s.ws, m({ type: "assets:saveSettings", ref: "g1", openaiKey: SECRET, unsplashKey: null, localUrl: "", otro: "x", __proto__: { openaiKey: "p" } }));
  assert.deepEqual(calls, [{ openaiKey: SECRET, unsplashKey: null, localUrl: "" }]);
  assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0]!.type, "assets:settings");
  assert.equal(s.sent[0]!.ok, true);
  assert.equal(s.sent[0]!.saved, true);
  assert.ok(!JSON.stringify(s.sent).includes(SECRET), "nunca se devuelve la clave");

  // Ausentes no viajan (no son «borrar»).
  await handle(socket().ws, m({ type: "assets:saveSettings", ref: "g2", unsplashKey: "u" }));
  assert.deepEqual(calls[1], { unsplashKey: "u" });

  const bad = makeSettings(true);
  const b = socket();
  await bad.handle(b.ws, m({ type: "assets:saveSettings", ref: "g3", openaiKey: SECRET }));
  assert.deepEqual(b.sent, [{ type: "assets:settings", ref: "g3", ok: false, error: "La clave de OpenAI no tiene un formato válido." }]);

  // Un error que no es de Jav no sale tal cual (ni ruta ni clave).
  const { handle: h3, calls: c3 } = makeSettings();
  for (let i = 0; i < 5; i++) c3.push(null);
  const e = socket();
  await h3(e.ws, m({ type: "assets:saveSettings", ref: "g4", openaiKey: SECRET }));
  assert.equal(e.sent[0]!.ok, false);
  assert.ok(!JSON.stringify(e.sent).includes(SECRET) && !JSON.stringify(e.sent).includes("/Users/"), JSON.stringify(e.sent));

  // Sin ajustes conectados: responde que no están disponibles.
  const none = socket();
  await createEditorMessageHandler({ hub: {} as EditorHub, rpc: {} as Rpc, store: {} as DocStore, agents: {} as AgentRunner, launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"] })(none.ws, m({ type: "assets:saveSettings", ref: "g5", openaiKey: SECRET }));
  assert.equal(none.sent[0]!.ok, false);
});
