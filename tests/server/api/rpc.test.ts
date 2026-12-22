import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { pptxDocumentJson } from "../../../src/core/export/pptxScene.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { WebSocket } from "ws";
import { libraryUnits } from "../../../src/core/library/shared.ts";
import { planPublish, planUse } from "../../../src/core/library/sync.ts";
import { checkAgentImport } from "../../../src/core/model/docImport.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { ROTATION_MESSAGE } from "../../../src/core/model/schema.ts";
import { AttachmentStore, type AttachmentSource } from "../../../src/server/storage/attachments.ts";
import { createRpc, EXPAND_IGNORED, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { AGENT_CAPTURE_LIMITS } from "../../../src/core/agents/toolLimits.ts";
import { EditorHub } from "../../../src/server/editor/hub.ts";
import { createEditorMessageHandler } from "../../../src/server/editor/messages.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** PNG mínimo (firma + IHDR + IEND). */
function png(w: number, h: number): Buffer {
  const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), ...ascii("IHDR"), ...be32(w), ...be32(h), 8, 6, 0, 0, 0, 0, 0, 0, 0];
  const tail = [...be32(0), ...ascii("IEND"), 0xae, 0x42, 0x60, 0x82];
  return Buffer.from([...head, ...tail]);
}

/** Lee una ruta dentro de un valor JSON sin `any`. */
const at = (v: unknown, ...path: (string | number)[]): unknown =>
  path.reduce<unknown>((acc, k) => (acc as Record<string | number, unknown>)[k], v);

interface FakeBridge extends EditorBridge {
  calls: { type: string; payload: Record<string, unknown> }[];
}

function fakeBridge(): FakeBridge {
  const calls: FakeBridge["calls"] = [];
  return {
    calls,
    connected: () => true,
    async request(type, payload) {
      calls.push({ type, payload });
      return { ok: true };
    },
  };
}

let dir = "";
let store: DocStore;
let bridge: FakeBridge;
let attachments: AttachmentStore;
let rpc: ReturnType<typeof createRpc>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-rpc-"));
  store = new DocStore(dir);
  await store.init();
  const id = await store.create("Prueba", "blank");
  await store.activate(id);
  bridge = fakeBridge();
  attachments = new AttachmentStore(dir);
  rpc = createRpc(store, bridge, attachments);
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

const frame = (id: string, extra: Record<string, unknown> = {}) => ({ type: "frame", id, name: id, width: 100, height: 80, ...extra });
const captureIdentity = async () => ({ documentHash: createHash("sha256").update(pptxDocumentJson(await store.get())).digest("hex"), revision: store.headRevision(store.active) });

test("health identifica el build y los procesos sin confundir servidor con editor listo", async () => {
  const keys = ["JAV_BUILD_ID", "JAV_DESKTOP_PID"] as const;
  const previous = keys.map(key => process.env[key]);
  try {
    process.env.JAV_BUILD_ID = "build-de-prueba";
    process.env.JAV_DESKTOP_PID = "12345";
    bridge.connected = () => false;
    const health = await rpc.health({});
    assert.equal(at(health, "buildId"), "build-de-prueba");
    assert.equal(at(health, "pid"), process.pid);
    assert.equal(at(health, "desktopPid"), 12345);
    assert.equal(at(health, "editorConnected"), false);
    for (const invalid of ["0", "-1", "1.5", "NaN", "123abc", "9007199254740992"]) {
      process.env.JAV_DESKTOP_PID = invalid;
      assert.equal(at(await rpc.health({}), "desktopPid"), null);
    }
    delete process.env.JAV_BUILD_ID;
    delete process.env.JAV_DESKTOP_PID;
    assert.equal(at(await rpc.health({}), "buildId"), null);
    assert.equal(at(await rpc.health({}), "desktopPid"), null);
  } finally {
    keys.forEach((key, index) => { if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index]; });
  }
});

/** «Componentes» (activa, primera) con un componente y «Pantallas» con una instancia. */
async function twoPages() {
  await rpc.batch({
    ops: [
      { op: "renamePage", page: store.activePage(), name: "Componentes" },
      { op: "addPage", name: "Pantallas", as: "pan" },
      { op: "insert", node: frame("btn", { reusable: true }) },
      { op: "insert", page: "@pan", node: { type: "instance", id: "btn-1", ref: "btn", x: 0, y: 0 } },
    ],
  });
}

test("getState devuelve pages, activePage, page y components[].page", async () => {
  await twoPages();
  const state = await rpc.getState({});
  const pages = at(state, "pages") as { id: string; name: string; topLevel: number; nodes: number }[];
  assert.deepEqual(
    pages.map((p) => [p.name, p.topLevel, p.nodes]),
    [
      ["Componentes", 1, 1],
      ["Pantallas", 1, 1],
    ],
  );
  assert.deepEqual(at(state, "activePage"), { id: pages[0].id, name: "Componentes" });
  assert.deepEqual(at(state, "page"), { id: pages[0].id, name: "Componentes" });
  assert.deepEqual(at(state, "components"), [{ id: "btn", name: "btn", page: pages[0].id, children: [] }]);

  const other = await rpc.getState({ page: "pantallas" });
  assert.deepEqual(at(other, "page"), { id: pages[1].id, name: "Pantallas" });
  assert.deepEqual((at(other, "topLevel") as { id: string }[]).map((n) => n.id), ["btn-1"]);
  assert.deepEqual(at(other, "activePage"), { id: pages[0].id, name: "Componentes" });
});

test("página inexistente → error de A2", async () => {
  await assert.rejects(rpc.getState({ page: "Nada" }), { message: 'página "Nada" no existe; usa el id o el nombre que da jav_get_state' });
});

test("batch con page por nombre inserta en esa página y anota pageId en el feed", async () => {
  await twoPages();
  const result = await rpc.batch({ ops: [{ op: "insert", node: frame("card") }], page: "PANTALLAS" });
  assert.deepEqual(at(result, "changed"), ["card"]);
  const doc = await store.get();
  const pantallas = doc.pages.find((p) => p.name === "Pantallas")!;
  assert.deepEqual(pantallas.children.map((n) => n.id), ["btn-1", "card"]);
  assert.equal(store.activity.at(-1)?.pageId, pantallas.id);
  // La página activa no cambia por escribir en otra.
  assert.equal(store.activePage(), doc.pages[0].id);
});

test("getNodes: sin ids devuelve las raíces de la página; con ids cada nodo trae page", async () => {
  await twoPages();
  const doc = await store.get();
  const roots = await rpc.getNodes({ page: "Pantallas" });
  assert.deepEqual((at(roots, "nodes") as { id: string }[]).map((n) => n.id), ["btn-1"]);
  const byId = await rpc.getNodes({ ids: ["btn", "btn-1"] });
  assert.deepEqual((at(byId, "nodes") as { page: string }[]).map((n) => n.page), [doc.pages[0].id, doc.pages[1].id]);
});

test('searchNodes: por defecto la página activa; "*" busca en todas y cada resultado trae page', async () => {
  await twoPages();
  await rpc.batch({ ops: [{ op: "insert", node: frame("hero-a") }] });
  await rpc.batch({ ops: [{ op: "insert", node: frame("hero-b") }], page: "Pantallas" });
  const doc = await store.get();
  const local = await rpc.searchNodes({ query: "hero" });
  assert.deepEqual((at(local, "results") as { id: string }[]).map((r) => r.id), ["hero-a"]);
  const all = await rpc.searchNodes({ query: "hero", page: "*" });
  assert.deepEqual(
    (at(all, "results") as { id: string; page: string }[]).map((r) => [r.id, r.page]),
    [
      ["hero-a", doc.pages[0].id],
      ["hero-b", doc.pages[1].id],
    ],
  );
});

test("findSpace usa las raíces de la página pedida", async () => {
  await twoPages();
  await rpc.batch({ ops: [{ op: "insert", node: frame("wide", { x: 0, width: 1000 }) }] });
  assert.equal(at(await rpc.findSpace({ width: 10, height: 10 }), "x"), 1120);
  // En «Pantallas» solo está la instancia (x 0, sin ancho numérico → 400).
  assert.equal(at(await rpc.findSpace({ width: 10, height: 10, page: "Pantallas" }), "x"), 520);
});

test("batch con rotation/flipX: se aplica y getNodes lo devuelve tal cual", async () => {
  await rpc.batch({ ops: [{ op: "insert", node: frame("girado", { x: 0, rotation: 30, flipX: true }) }] });
  const node = (at(await rpc.getNodes({ ids: ["girado"] }), "nodes") as Record<string, unknown>[])[0];
  assert.equal(node.rotation, 30);
  assert.equal(node.flipX, true);
  await rpc.batch({ ops: [{ op: "update", id: "girado", props: { rotation: null, flipX: null } }] });
  const after = (at(await rpc.getNodes({ ids: ["girado"] }), "nodes") as Record<string, unknown>[])[0];
  assert.equal("rotation" in after, false);
  assert.equal("flipX" in after, false);
});

test("batch con rotation 400 → falla con ROTATION_MESSAGE y no aplica nada", async () => {
  await assert.rejects(rpc.batch({ ops: [{ op: "insert", node: frame("malo", { rotation: 400 }) }] }), (e: Error) => e.message.includes(ROTATION_MESSAGE));
  const doc = await store.get();
  assert.equal(doc.pages[0].children.some((n) => n.id === "malo"), false);
});

test("findSpace cuenta una raíz girada con su caja visual (AABB)", async () => {
  // 100×400 en x 0 girada 90°: visualmente 400×100 centrada en x 50 → acaba en 250.
  await rpc.batch({ ops: [{ op: "insert", node: frame("alto", { x: 0, y: 0, width: 100, height: 400, rotation: 90 }) }] });
  assert.equal(at(await rpc.findSpace({ width: 10, height: 10 }), "x"), 250 + 120);
  // Sin girar ocuparía hasta x 100: el hueco propuesto ya no se solapa.
  await rpc.batch({ ops: [{ op: "update", id: "alto", props: { rotation: null } }] });
  assert.equal(at(await rpc.findSpace({ width: 10, height: 10 }), "x"), 100 + 120);
});

test("screenshot sin id pasa page al bridge; con id usa la página del nodo", async () => {
  await twoPages();
  const doc = await store.get();
  const shot = await rpc.screenshot({ page: "Pantallas", scale: 2 });
  assert.deepEqual(at(shot, "page"), { id: doc.pages[1].id, name: "Pantallas" });
  assert.deepEqual(bridge.calls.at(-1), { type: "screenshot", payload: { ...await captureIdentity(), docId: store.active, page: doc.pages[1].id, scale: 2, context: 0, maxSide: AGENT_CAPTURE_LIMITS.maxSide } });
  const byId = await rpc.screenshot({ id: "btn-1", context: 40 });
  assert.deepEqual(at(byId, "page"), { id: doc.pages[1].id, name: "Pantallas" });
  assert.deepEqual(bridge.calls.at(-1), { type: "screenshot", payload: { ...await captureIdentity(), docId: store.active, id: "btn-1", page: doc.pages[1].id, scale: 1, context: 40, maxSide: AGENT_CAPTURE_LIMITS.maxSide, layout: true } });
});

test("screenshot: si se cambia de documento durante la captura, falla en vez de etiquetar la de otro", async () => {
  await rpc.batch({ ops: [{ op: "insert", node: frame("solo") }] });
  const other = await store.create("Otro", "blank");
  const switching = createRpc(store, {
    connected: () => true,
    async request() {
      await store.activate(other);
      return { data: "", width: 1, height: 1 };
    },
  }, attachments);
  await assert.rejects(switching.screenshot({ id: "solo" }), /se cambió de documento/);
});

test("screenshot: expand solo pasa como true con id y context 0; si no, se ignora con aviso", async () => {
  await twoPages();
  const doc = await store.get();
  const pageId = doc.pages[1].id;
  const shot = await rpc.screenshot({ id: "btn-1", expand: true });
  assert.deepEqual(bridge.calls.at(-1), { type: "screenshot", payload: { ...await captureIdentity(), docId: store.active, id: "btn-1", page: pageId, scale: 1, context: 0, expand: true, maxSide: AGENT_CAPTURE_LIMITS.maxSide } });
  assert.equal(at(shot, "warnings"), undefined);
  // No booleano o false: como si no se pidiera, sin aviso.
  for (const expand of ["yes", 1, "true", false, null]) {
    const r = await rpc.screenshot({ id: "btn-1", expand });
    assert.deepEqual(bridge.calls.at(-1)?.payload, { ...await captureIdentity(), docId: store.active, id: "btn-1", page: pageId, scale: 1, context: 0, maxSide: AGENT_CAPTURE_LIMITS.maxSide, layout: true }, String(expand));
    assert.equal(at(r, "warnings"), undefined);
  }
  // Con context o sin id: no se reenvía y se avisa (una vez, tras los avisos del editor).
  const withContext = await rpc.screenshot({ id: "btn-1", context: 40, expand: true });
  assert.equal(bridge.calls.at(-1)?.payload.expand, undefined);
  assert.deepEqual(at(withContext, "warnings"), [EXPAND_IGNORED]);
  const wholePage = await rpc.screenshot({ page: "Pantallas", expand: true });
  assert.deepEqual(bridge.calls.at(-1)?.payload, { ...await captureIdentity(), docId: store.active, page: pageId, scale: 1, context: 0, maxSide: AGENT_CAPTURE_LIMITS.maxSide });
  assert.deepEqual(at(wholePage, "warnings"), [EXPAND_IGNORED]);
  assert.equal(EXPAND_IGNORED, "expand solo se aplica con id y context 0; se ignoró");
});

test("screenshot: EXPAND_IGNORED se añade a los avisos que ya trae el editor", async () => {
  await twoPages();
  const withWarnings = createRpc(store, { connected: () => true, request: async () => ({ ok: true, warnings: ["otro aviso"] }) }, attachments);
  assert.deepEqual(at(await withWarnings.screenshot({ id: "btn-1", context: 10, expand: true }), "warnings"), ["otro aviso", EXPAND_IGNORED]);
  assert.deepEqual(at(await withWarnings.screenshot({ id: "btn-1", expand: true }), "warnings"), ["otro aviso"]);
});

test("screenshot: layout del editor es dato no confiable; exportImage no recibe maxSide ni layout", async () => {
  await rpc.batch({ ops: [{ op: "insert", node: frame("card", { name: "Tarjeta", children: [{ id: "card-title", type: "text", name: "Título", text: "Hola" }] }) }] });
  const layout = [
    { id: "card-title", x: 4.4, y: 8, width: 100, height: 20, flags: ["overflow", "evil", "overflow"] },
    { id: "card-title", x: 0, y: 0, width: 1, height: 1 },
    { id: "nope", x: 0, y: 0, width: 1, height: 1 },
    { id: "__proto__", x: 0, y: 0, width: 1, height: 1 },
    { id: "card", x: Number.NaN, y: 0, width: 1, height: 1 },
    ...Array.from({ length: 100 }, () => ({ id: "card", x: 0, y: 0, width: 1, height: 1 })),
  ];
  const calls: Record<string, unknown>[] = [];
  const measuring = createRpc(store, { connected: () => true, request: async (_t, payload) => { calls.push(payload); return { data: "", width: 10, height: 10, layout }; } }, attachments);
  const shot = await measuring.screenshot({ id: "card" });
  assert.deepEqual(at(shot, "layout"), [
    { id: "card-title", name: "Título", type: "text", x: 4, y: 8, width: 100, height: 20, flags: ["overflow"] },
    { id: "card", name: "Tarjeta", type: "frame", x: 0, y: 0, width: 1, height: 1 },
  ]);
  await measuring.exportImage({ id: "card" });
  assert.equal(calls.at(-1)?.maxSide, undefined);
  assert.equal(calls.at(-1)?.layout, undefined);
  assert.equal(at(await measuring.exportImage({ id: "card" }), "layout"), undefined);
});

test("screenshot de una página vacía → error exacto", async () => {
  await rpc.batch({ ops: [{ op: "addPage", name: "Borrador" }] });
  await assert.rejects(rpc.screenshot({ page: "Borrador" }), { message: "la página «Borrador» está vacía; no hay nada que capturar" });
  assert.equal(bridge.calls.length, 0);
});

test("batch resuelve attachment: a data:image/png;base64 antes de aplicar", async () => {
  const saved = await attachments.save(png(4, 3));
  await rpc.batch({ ops: [{ op: "insert", node: { type: "image", id: "ref-img", src: `attachment:${saved.id}`, width: 4, height: 3 } }] });
  const doc = await store.get();
  const img = doc.pages[0].children.find((n) => n.id === "ref-img");
  assert.match(img?.src ?? "", /^data:image\/png;base64,/);
});

test("attachment: inexistente descarta el lote", async () => {
  const before = await store.get();
  await assert.rejects(
    rpc.batch({ ops: [{ op: "insert", node: { type: "image", id: "x", src: `attachment:${"a".repeat(32)}`, width: 1, height: 1 } }] }),
    { message: `el adjunto "${"a".repeat(32)}" no existe (¿se borró la conversación?)` },
  );
  assert.equal(await store.get(), before);
});

test("un batch concurrente durante la E/S de adjuntos no se pierde", async () => {
  const saved = await attachments.save(png(4, 3));
  // Adjuntos lentos: `info` no responde hasta que la prueba lo libera.
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let waiting = () => {};
  const started = new Promise<void>((resolve) => { waiting = resolve; });
  const slow: AttachmentSource = {
    async info(id) {
      waiting();
      await gate;
      return attachments.info(id);
    },
    dataUri: (id, max) => attachments.dataUri(id, max),
  };
  const slowRpc = createRpc(store, bridge, slow);
  const first = slowRpc.batch({ ops: [{ op: "insert", node: { type: "image", id: "lenta", src: `attachment:${saved.id}`, width: 4, height: 3 } }] });
  await started;
  // Mientras el primero espera, otro lote (editor u otro agente) hace commit.
  await slowRpc.batch({ ops: [{ op: "insert", node: frame("rapido") }], agent: "Tú" });
  release();
  await first;
  const ids = (await store.get()).pages[0].children.map((n) => n.id);
  assert.ok(ids.includes("rapido"), "falta el cambio intermedio");
  assert.ok(ids.includes("lenta"), "falta el cambio del lote lento");
});

test("batches concurrentes sin E/S se aplican en serie sin pisarse", async () => {
  await Promise.all([
    rpc.batch({ ops: [{ op: "insert", node: frame("a") }] }),
    rpc.batch({ ops: [{ op: "insert", node: frame("b") }] }),
    rpc.importKit({ kit: "shadcn", includeDemo: false }),
    rpc.batch({ ops: [{ op: "insert", node: frame("c") }] }),
  ]);
  const ids = (await store.get()).pages[0].children.map((n) => n.id);
  for (const id of ["a", "b", "c"]) assert.ok(ids.includes(id), `falta ${id}`);
  assert.ok(ids.length > 3, "falta el kit");
});

test("exportHtml sin id exporta la página; importKit coloca el kit en la página pedida", async () => {
  await twoPages();
  const html = at(await rpc.exportHtml({ page: "Pantallas" }), "html") as string;
  assert.match(html, /<!-- Página: Pantallas -->/);
  const kits = at(await rpc.listKits({}), "kits") as { id: string }[];
  const kit = await rpc.importKit({ kit: kits[0].id, includeDemo: false, page: "Pantallas" });
  const doc = await store.get();
  assert.equal(at(kit, "page"), doc.pages[1].id);
  const top = at(kit, "topLevel") as string[];
  assert.ok(top.length > 0);
  assert.deepEqual(doc.pages[1].children.map((n) => n.id).slice(-top.length), top);
  assert.equal(doc.pages[0].children.length, 1);
  assert.equal(store.activity.at(-1)?.pageId, doc.pages[1].id);
});

test("sin page, batch/findSpace/getNodes/screenshot/exportHtml/importKit usan la página activa, no la primera", async () => {
  await twoPages();
  const doc = await store.get();
  const second = doc.pages[1];
  await store.setActivePage(store.active, second.id);
  await rpc.batch({ ops: [{ op: "insert", node: frame("en-activa", { x: 0, width: 1000 }) }] });
  const after = await store.get();
  assert.deepEqual(after.pages[1].children.map((n) => n.id), ["btn-1", "en-activa"]);
  assert.deepEqual(after.pages[0].children.map((n) => n.id), ["btn"]);
  assert.equal(store.activity.at(-1)?.pageId, second.id);
  assert.equal(at(await rpc.findSpace({ width: 10, height: 10 }), "page"), second.id);
  assert.equal(at(await rpc.getNodes({}), "page", "id"), second.id);
  await rpc.screenshot({});
  assert.equal(bridge.calls.at(-1)?.payload.page, second.id);
  assert.match(at(await rpc.exportHtml({}), "html") as string, /<!-- Página: Pantallas -->/);
  const kits = at(await rpc.listKits({}), "kits") as { id: string }[];
  assert.equal(at(await rpc.importKit({ kit: kits[0].id, includeDemo: false }), "page"), second.id);
});

test("batch con variables: variable y usos en un solo commit (un deshacer) y nada si el lote falla", async () => {
  const id = store.active;
  await rpc.batch({ ops: [{ op: "insert", node: { id: "card", type: "rect", fill: "#F4F3EF" } }] });
  await rpc.batch({ ops: [{ op: "update", id: "card", props: { fill: "$color.f4f3ef" } }], variables: { "color.f4f3ef": { type: "color", value: "#F4F3EF" } } });
  let doc = await store.get(id);
  assert.equal(doc.variables["color.f4f3ef"]?.value, "#F4F3EF");
  store.undo(id, "Tú");
  doc = await store.get(id);
  assert.equal(doc.variables["color.f4f3ef"], undefined);
  assert.equal(doc.pages[0]!.children[0]!.fill, "#F4F3EF");
  await assert.rejects(rpc.batch({ ops: [{ op: "update", id: "nope", props: { fill: "$x" } }], variables: { x: { type: "color", value: "#000000" } } }));
  assert.equal((await store.get(id)).variables.x, undefined);
  await assert.rejects(rpc.batch({ ops: [{ op: "delete", id: "card" }], variables: { bad: { type: "color", value: "url(x)" } } }));
});

// ── Temas y alias (spec 010 · T7) ───────────────────────────────────────

test("setVariables con themes y alias: un commit, getVariables/getState devuelven themes", async () => {
  const id = store.active;
  await rpc.setVariables({ themes: { modo: null } });
  assert.equal((await store.get(id)).themes, undefined);
  const res = await rpc.setVariables({
    themes: { modo: { name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] } },
    variables: {
      "blue.600": { type: "color", value: "#2563EB" },
      bg: { type: "color", axis: "modo", value: "#FFFFFF", values: { oscuro: "#0A0A0A" } },
      "color.primary": { type: "color", value: "$blue.600" },
      "gap.card": { type: "number", value: "$jav.space.md" },
    },
  });
  assert.deepEqual(res, { ok: true, warnings: [] });
  const doc = await store.get(id);
  assert.equal(doc.variables.bg?.values?.oscuro, "#0A0A0A");
  assert.equal(doc.variables["color.primary"]?.value, "$blue.600");
  const vars = await rpc.getVariables({});
  assert.deepEqual(at(vars, "themes", 0, "modes", 1), { id: "oscuro", name: "Oscuro" });
  assert.deepEqual(at(await rpc.getState({}), "themes", 0, "id"), "modo");
  // Deshacer revierte ejes y variables a la vez.
  await store.undo(id, "Tú");
  const undone = await store.get(id);
  assert.equal(undone.themes, undefined);
  assert.equal(undone.variables.bg, undefined);
});

test("setVariables: ciclo, alias inexistente o eje desconocido fallan sin tocar el documento", async () => {
  const id = store.active;
  const before = JSON.stringify(await store.get(id));
  await assert.rejects(
    rpc.setVariables({ variables: { a: { type: "color", value: "$b" }, b: { type: "color", value: "$a" } } }),
    /alias circular: \$a → \$b → \$a|alias circular: \$b → \$a → \$b/,
  );
  await assert.rejects(rpc.setVariables({ variables: { a: { type: "color", value: "$nada" } } }), /el alias \$nada no existe/);
  await assert.rejects(rpc.setVariables({ variables: { a: { type: "color", axis: "sepia", value: "#000000" } } }), /eje "sepia" no existe/);
  await assert.rejects(rpc.setVariables({ themes: { 'x"]{}': { name: "X", modes: [{ id: "a", name: "A" }] } } }), /id de eje inválido/);
  await assert.rejects(rpc.setVariables({ themes: JSON.parse('{"__proto__":{"name":"X","modes":[{"id":"a","name":"A"}]}}') }));
  await assert.rejects(rpc.setVariables({}), /falta "variables" o "themes"/);
  assert.equal(JSON.stringify(await store.get(id)), before);
});

test("setVariables: borrar el destino de un alias avisa; borrar un modo limpia el theme de los nodos", async () => {
  const id = store.active;
  await rpc.setVariables({ variables: { "blue.600": { type: "color", value: "#2563EB" }, primary: { type: "color", value: "$blue.600" } } });
  const res = await rpc.setVariables({ variables: { "blue.600": null } });
  assert.deepEqual(at(res, "warnings"), ["$primary apunta a $blue.600, que ya no existe"]);

  await rpc.batch({ ops: [{ op: "insert", node: { id: "pantalla", type: "frame", width: 100, height: 100, theme: { modo: "oscuro" } } }] });
  await rpc.setVariables({ themes: { modo: { name: "Modo", modes: [{ id: "claro", name: "Claro" }] } } });
  const doc = await store.get(id);
  assert.equal(doc.pages[0]!.children.find((n) => n.id === "pantalla")?.theme, undefined);
});

test("batch con variables usa las reglas de alias y devuelve sus avisos", async () => {
  await assert.rejects(
    rpc.batch({ ops: [{ op: "insert", node: { id: "r", type: "rect" } }], variables: { a: { type: "color", value: "$a" } } }),
    /no puede ser alias de sí misma/,
  );
  await rpc.setVariables({ variables: { base: { type: "color", value: "#111111" }, alias: { type: "color", value: "$base" } } });
  const res = await rpc.batch({ ops: [{ op: "insert", node: { id: "r", type: "rect", fill: "$alias" } }], variables: { base: null } });
  assert.ok((at(res, "warnings") as string[]).includes("$alias apunta a $base, que ya no existe"));
});

test("importKit shadcn en un documento sin temas crea el eje en el mismo commit (un deshacer lo revierte)", async () => {
  const id = store.active;
  await rpc.setVariables({ themes: { modo: null } });
  const res = await rpc.importKit({ kit: "shadcn", includeDemo: false });
  assert.deepEqual(at(res, "addedThemes"), ["modo"]);
  let doc = await store.get(id);
  assert.deepEqual(doc.themes?.map((a) => a.id), ["modo"]);
  const withAxis = Object.values(doc.variables).filter((v) => v.axis === "modo");
  assert.ok(withAxis.length > 0 && withAxis.every((v) => v.values?.oscuro !== undefined || v.type !== "color"));
  await store.undo(id, "Tú");
  doc = await store.get(id);
  assert.equal(doc.themes, undefined);
});

test("Arc se anuncia una vez y añade sus 398 componentes en un solo deshacer y rehacer", async () => {
  const kits = at(await rpc.listKits({}), "kits") as {id: string}[];
  assert.deepEqual(kits.filter(k => k.id.startsWith("arc")).map(k => k.id), ["arc"]);
  const id = await store.create("Con Arc", "blank");
  const res = await rpc.importKit({ docId: id, kit: "arc", includeDemo: false });
  assert.equal(at(res, "components", "length"), 398);
  const roots = (await store.get(id)).pages[0].children.map(n => n.id);
  assert.equal(roots.length, 9);
  assert.ok(roots.every(root => root.endsWith("-kit")));
  assert.deepEqual(at(res, "topLevel"), roots);
  assert.equal(store.undo(id, "Tú"), true);
  const before = await store.get(id);
  assert.equal(before.pages[0].children.length, 0);
  assert.equal(Object.keys(before.variables).some(name => name.startsWith("arc.")), false);
  assert.equal(store.redo(id, "Tú"), true);
  const restored = await store.get(id);
  assert.equal(libraryUnits(restored).length, 398);
  // Los frames vacíos en el documento insertado pasan por applyOps antes de publicarse.
  const now = "2026-12-21T12:00:00Z";
  const source = planPublish(restored, {id:"lib-1234567890", name:"Arc", publishedAt:now});
  const linked = planUse(blankDocument("Nuevo"), {docId:id, doc:source}, "all", {prefix:"larc1_", pageId:"vinculos", now});
  assert.equal(linked.added.length, 398);
  await assert.rejects(rpc.importKit({ docId: id, kit: "arc-ai", includeDemo: false }), /ya está/);
  const examples = await rpc.importKit({ docId: id, kit: "arc", includeDemo: true });
  assert.deepEqual(at(examples, "components"), []);
  const demoIds = at(examples, "topLevel") as string[];
  assert.equal(demoIds.length, 9);
  assert.ok(demoIds.every(key => key.endsWith("-demo")));
  assert.equal((await store.get(id)).pages[0].children.length, 18);
  await assert.rejects(rpc.importKit({ docId: id, kit: "arc" }), /ya está/);
});

test("un id ocupado en la última sección de Arc no publica cambios parciales", async () => {
  const id = await store.create("Conflicto", "blank");
  await rpc.batch({ docId: id, ops: [{ op: "insert", node: frame("arc-site-kit") }] });
  const before = await store.get(id);
  const revision = store.headRevision(id);
  await assert.rejects(rpc.importKit({ docId: id, kit: "arc" }), /arc-site-kit/);
  assert.equal(store.headRevision(id), revision);
  assert.deepEqual(await store.get(id), before);
});

test("la plantilla antigua de Arc crea un único .jav reimportable con nueve ejemplos", async () => {
  const res = await rpc.createDocument({ name: "Plantilla Arc", template: "arc-ai" });
  const doc = await store.get(String(at(res, "id")));
  const reopened = checkAgentImport(JSON.stringify(doc), { noRemote: true }).doc;
  assert.equal(libraryUnits(reopened).length, 398);
  assert.equal(reopened.pages[0].children.filter(node => node.id.endsWith("-demo")).length, 9);
  assert.equal(reopened.themes?.map(a => a.id).join(), "modo,acento");
  const state = await rpc.getState({ detail: "concise" });
  assert.equal(at(state, "document", "id"), at(res, "id"));
  assert.deepEqual(at(state, "activePage"), { id: "page-2", name: "Página 2" });
  assert.deepEqual(at(state, "topLevel"), []);
});

test("crear con shadcn emite la página de trabajo en el primer snapshot del WebSocket", async () => {
  const hub = new EditorHub(store);
  const sent: { type: string; id: string; page: string }[] = [];
  const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, send: (msg: string) => sent.push(JSON.parse(msg)) } as unknown as WebSocket;
  type Deps = Parameters<typeof createEditorMessageHandler>[0];
  const handle = createEditorMessageHandler({ store, hub, rpc, agents: {} as Deps["agents"], launcher: {} as Deps["launcher"] });
  hub.add(ws);
  try {
    const previous = store.active;
    await hub.sendDoc(ws);
    hub.subscribe(ws, 1);
    await handle(ws, { type: "create", name: "Proyecto shadcn", template: "shadcn" });
    const id = store.active;
    await hub.sendDoc(ws);
    assert.equal(sent.find(msg => msg.id === id && msg.type === "doc")?.page, "page-2");

    await handle(ws, { type: "page", id: "page-1" });
    assert.equal(store.activePage(id), "page-1");
    await handle(ws, { type: "open", id: previous });
    await handle(ws, { type: "open", id });
    await hub.sendDoc(ws);
    assert.equal(sent.filter(msg => msg.id === id && msg.type === "doc").at(-1)?.page, "page-1");
  } finally {
    hub.remove(ws);
  }
});

// ── Fuentes (spec 011 · T8) ────────────────────────────────────────────

const INTER_WOFF2 = join(process.cwd(), "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2");

async function interInput(file = "AcmeSans-Bold.woff2") {
  const { readFile } = await import("node:fs/promises");
  return { family: "Acme Sans", weight: 700, style: "normal", file, data: (await readFile(INTER_WOFF2)).toString("base64") };
}

test("setFonts: woff2 real → id f-…, un commit; getState.fonts sin data; undo lo revierte", async () => {
  const res = (await rpc.setFonts({ add: [await interInput()], agent: "Tú" })) as { ok: boolean; ids: string[]; warnings: string[] };
  assert.equal(res.ok, true);
  assert.equal(res.ids.length, 1);
  assert.match(res.ids[0], /^f-[a-f0-9]{12}$/);
  const doc = await store.get(store.active);
  assert.equal(doc.fonts?.[res.ids[0]]?.format, "woff2");
  const state = await rpc.getState({});
  assert.deepEqual(at(state, "fonts"), [{ family: "Acme Sans", weights: [700], italic: false }]);
  assert.doesNotMatch(JSON.stringify(state), /d09GMg|"data"/);
  // Subir el mismo archivo otra vez: mismo id, sin commit nuevo, con aviso.
  const again = (await rpc.setFonts({ add: [await interInput("Otra.woff2")] })) as { ids: string[]; warnings: string[] };
  assert.deepEqual(again.ids, res.ids);
  assert.equal(again.warnings.length, 1);
  await rpc.undo({});
  assert.equal((await store.get(store.active)).fonts, undefined);
  assert.deepEqual(at(await rpc.getState({}), "fonts"), []);
});

test("setFonts: extensión que no coincide, PNG y parámetros inválidos → error con el copy", async () => {
  await assert.rejects(rpc.setFonts({ add: [await interInput("Acme.ttf")] }), /La extensión no coincide con el contenido del archivo/);
  const fake = { family: "Falsa", weight: 400, style: "normal", file: "falsa.ttf", data: png(1, 1).toString("base64") };
  await assert.rejects(rpc.setFonts({ add: [fake] }), /El archivo no es una fuente válida \(TTF, OTF, WOFF o WOFF2\)/);
  await assert.rejects(rpc.setFonts({ add: "x" }), /"add" debe ser una lista/);
  await assert.rejects(rpc.setFonts({ remove: [1] }), /"remove" debe ser una lista/);
  await assert.rejects(rpc.setFonts({}), /no hay nada/);
  assert.equal((await store.get(store.active)).fonts, undefined);
});

test("setFonts: quitar una familia usada avisa con el número de textos", async () => {
  const { ids } = (await rpc.setFonts({ add: [await interInput()] })) as { ids: string[] };
  await rpc.batch({ ops: [{ op: "insert", node: { type: "text", id: "t1", text: "Hola", fontFamily: "Acme Sans" } }] });
  const res = (await rpc.setFonts({ remove: ids })) as { warnings: string[] };
  assert.deepEqual(res.warnings, ["1 texto usa «Acme Sans»: se verán con la fuente de reserva."]);
});

test("getNodes nunca devuelve las fuentes del documento", async () => {
  await rpc.setFonts({ add: [await interInput()] });
  await rpc.batch({ ops: [{ op: "insert", node: frame("f1", { children: [{ type: "text", id: "t1", text: "A", fontFamily: "Acme Sans" }] }) }] });
  const all = JSON.stringify([await rpc.getNodes({}), await rpc.getNodes({ ids: ["f1", "t1"], depth: 5 }), await rpc.searchNodes({ query: "a" })]);
  assert.doesNotMatch(all, /d09GMg|"fonts"|"data"/);
});

test("batch: familia desconocida → aviso con sugerencia; Google, propia, Inter y $variable sin aviso", async () => {
  await rpc.setFonts({ add: [await interInput()] });
  const res = (await rpc.batch({
    variables: { "font.display": { type: "string", value: "Playfair Display" } },
    ops: [
      { op: "insert", node: { type: "text", id: "t1", text: "A", fontFamily: "Robotto" } },
      { op: "insert", node: frame("f1", { children: [{ type: "text", id: "t2", text: "B", fontFamily: "Helvetica Neue" }, { type: "text", id: "t3", text: "C", fontFamily: "Roboto" }] }) },
      { op: "insert", node: { type: "text", id: "t4", text: "D", fontFamily: "Acme Sans" } },
      { op: "insert", node: { type: "text", id: "t5", text: "E", fontFamily: "$font.display" } },
      { op: "update", id: "t3", props: { fontFamily: "Zzqx Wwq" } },
      { op: "update", id: "t4", props: { fontFamily: "inter" } },
    ],
  })) as { warnings: string[] };
  const fontLines = res.warnings.filter((w) => w.includes("la fuente"));
  assert.deepEqual(fontLines, [
    "op[0] · la fuente «Robotto» no está en Google Fonts ni en el documento; ¿quisiste decir «Roboto»?",
    "op[1] · la fuente «Helvetica Neue» no está en Google Fonts ni en el documento",
    "op[4] · la fuente «Zzqx Wwq» no está en Google Fonts ni en el documento",
  ]);
});

test("listFonts: documento (origen, pesos, usos) y Google con query, categoría y límite", async () => {
  await rpc.setFonts({ add: [await interInput()] });
  await rpc.batch({
    ops: [
      { op: "insert", node: { type: "text", id: "t1", text: "A", fontFamily: "Roboto" } },
      { op: "insert", node: { type: "text", id: "t2", text: "B", fontFamily: "Roboto", fontWeight: 700 } },
      { op: "insert", node: { type: "text", id: "t3", text: "C", fontFamily: "Helvetica Neue" } },
    ],
  });
  const all = (await rpc.listFonts({})) as {
    document: { family: string; source: string; weights: number[]; italic: boolean; uses: number }[];
    google: { family: string; category: string; weights: number[]; italic: boolean }[];
    googleTotal: number;
  };
  const byFamily = Object.fromEntries(all.document.map((d) => [d.family, d]));
  assert.equal(byFamily.Roboto.source, "google");
  assert.equal(byFamily.Roboto.uses, 2);
  assert.equal(byFamily["Acme Sans"].source, "propia");
  assert.deepEqual(byFamily["Acme Sans"].weights, [700]);
  assert.equal(byFamily["Acme Sans"].uses, 0);
  assert.equal(byFamily["Helvetica Neue"].source, "sistema");
  assert.equal(all.document[0].family, "Roboto");
  assert.equal(all.google.length, 20);
  assert.ok(all.googleTotal > 1000);
  assert.doesNotMatch(JSON.stringify(all), /d09GMg|"data"/);

  const robo = (await rpc.listFonts({ query: "robo", limit: 3 })) as typeof all;
  assert.equal(robo.google[0].family, "Roboto");
  assert.ok(robo.google.length <= 3);
  assert.deepEqual(robo.document.map((d) => d.family), ["Roboto"]);
  const mono = (await rpc.listFonts({ category: "monospace", limit: 500 })) as typeof all;
  assert.equal(mono.google.length, 50);
  assert.ok(mono.google.every((f) => f.category === "monospace"));
  await assert.rejects(rpc.listFonts({ category: "cursiva" }), /categoría inválida/);
});

test("batch con formas compactas de 012: se aplican, getNodes las devuelve tal cual y undo revierte", async () => {
  const fill = ["$jav.surface", { type: "linear", angle: 135, stops: ["#7c5cff", { color: "#ff7a45", position: 1 }] }];
  const stroke = [{ color: "#000", width: 2, align: "outside" }, { color: "#fff", width: 1, style: "dashed" }];
  const shadow = { x: 0, y: 2, blur: 4, color: "rgba(0,0,0,0.2)", inset: true };
  await rpc.batch({ ops: [{ op: "insert", node: frame("card", { fill, stroke, shadow, blur: 4, backdropBlur: 12, blendMode: "multiply" }) }] });
  const node = at(await rpc.getNodes({ ids: ["card"] }), "nodes", 0) as Record<string, unknown>;
  assert.deepEqual(node.fill, fill);
  assert.deepEqual(node.stroke, stroke);
  assert.deepEqual(node.shadow, shadow);
  assert.equal(node.blur, 4);
  assert.equal(node.backdropBlur, 12);
  assert.equal(node.blendMode, "multiply");
  await rpc.undo({});
  assert.equal(at(await rpc.getNodes({ ids: ["card"] }), "nodes", 0, "error"), "no existe");
});

test("batch: fill con capas en un texto o icono → aviso; fill string no avisa", async () => {
  const res = (await rpc.batch({
    ops: [
      { op: "insert", node: frame("f", { children: [{ type: "text", id: "t1", name: "Título", text: "A", fill: [{ type: "solid", color: "#f00" }] }] }) },
      { op: "insert", node: { type: "text", id: "t2", text: "B", fill: "#f00" } },
      { op: "update", id: "t2", props: { fill: { type: "linear", stops: ["#000", "#fff"] } } },
      { op: "insert", node: { type: "icon", id: "i1", icon: "star", fill: ["#f00"] } },
      { op: "update", id: "f", props: { fill: ["#f00"] } },
    ],
  })) as { warnings: string[] };
  assert.deepEqual(res.warnings.filter((w) => w.includes("fill con capas")), [
    "op[0] · «Título»: un texto se pinta con color; fill con capas no se ve",
    "op[2] · «t2»: un texto se pinta con color; fill con capas no se ve",
    "op[3] · «i1»: un icono se pinta con color; fill con capas no se ve",
  ]);
});

test("searchNodes: solo con type lista todos los nodos de ese tipo; sin query ni type sigue fallando", async () => {
  await rpc.batch({ ops: [{ op: "insert", node: frame("card") }, { op: "insert", node: { type: "rect", id: "dot", width: 4, height: 4 } }] });
  const frames = await rpc.searchNodes({ query: "", type: "frame", page: "*" });
  assert.deepEqual((at(frames, "results") as { id: string }[]).map((r) => r.id), ["card"]);
  const noQuery = await rpc.searchNodes({ type: "rect" });
  assert.deepEqual((at(noQuery, "results") as { id: string }[]).map((r) => r.id), ["dot"]);
  await assert.rejects(rpc.searchNodes({ query: "" }), /query/);
  await assert.rejects(rpc.searchNodes({}), /query/);
});

test("getNodes: depth fuera de rango se recorta a 0–10 en vez de fallar", async () => {
  // Cadena de 12 frames: con depth 50 solo baja 10 niveles.
  let node: Record<string, unknown> = frame("f12");
  for (let i = 11; i >= 0; i--) node = { ...frame(`f${i}`, { layout: "vertical" }), children: [node] };
  await rpc.batch({ ops: [{ op: "insert", node }] });
  const levels = (n: { children?: unknown[] }): number => (n.children?.length ? 1 + levels(n.children[0] as { children?: unknown[] }) : 0);
  const deep = at(await rpc.getNodes({ ids: ["f0"], depth: 50 }), "nodes", 0) as { children?: unknown[] };
  assert.equal(levels(deep), 10);
  const negative = at(await rpc.getNodes({ ids: ["f0"], depth: -3 }), "nodes", 0) as { children?: unknown[]; childCount?: number };
  assert.equal(negative.children, undefined);
  assert.equal(negative.childCount, 1);
});

test("getNodes: un path de más de 200 puntos sale como d con pathsFormat; el documento no cambia y se puede devolver", async () => {
  const ring = (n: number) => ({
    points: Array.from({ length: n }, (_, i) => ({ x: Math.round(50 + 40 * Math.cos(i / 10)), y: Math.round(50 + 40 * Math.sin(i / 10)) })),
    closed: true,
  });
  await rpc.batch({
    ops: [
      { op: "insert", node: { type: "path", id: "big", width: 100, height: 100, paths: [ring(150), ring(51)] } },
      { op: "insert", node: { type: "path", id: "small", width: 100, height: 100, paths: [ring(200)] } },
      { op: "insert", node: { type: "frame", id: "holder", width: 200, height: 200, children: [{ type: "path", id: "nested-big", width: 100, height: 100, paths: [ring(201)] }] } },
    ],
  });
  const byId = at(await rpc.getNodes({ ids: ["big", "small", "holder"] }), "nodes") as Record<string, unknown>[];
  assert.equal(byId[0]!.pathsFormat, "d");
  assert.match(byId[0]!.paths as string, /^M[MLCZ0-9 .-]*$/);
  assert.equal("pathsFormat" in byId[1]!, false);
  assert.ok(Array.isArray(byId[1]!.paths));
  assert.equal(at(byId[2], "children", 0, "pathsFormat"), "d");
  const roots = at(await rpc.getNodes({ depth: 0 }), "nodes") as Record<string, unknown>[];
  assert.equal(roots.find((n) => n.id === "big")?.pathsFormat, "d");
  // El documento guarda la forma estructurada y el d devuelto vale tal cual en update.
  const stored = (await store.get()).pages.flatMap((p) => p.children).find((n) => n.id === "big");
  assert.ok(Array.isArray(stored?.paths));
  await rpc.batch({ ops: [{ op: "update", id: "big", props: { paths: byId[0]!.paths } }] });
  assert.equal(at(await rpc.getNodes({ ids: ["big"] }), "nodes", 0, "paths"), byId[0]!.paths);
});

// ── Zonas de agentes en paralelo (spec 021 · D4 · T5) ──────────────────

const NOVA = "Nova · Diseñador";
const ZONE = { zoneId: "z1", name: "Nova · Cabecera" };
const OUTSIDE_HERO = 'Nova solo puede cambiar lo que hay dentro de «Nova · Cabecera» (z1). Fuera de su contenedor: «Hero» (h1). Inserta con parent "z1".';
const PAGES_MSG = "Mientras trabaja en paralelo, Nova no puede crear ni cambiar páginas.";
const HISTORY_MSG = "Mientras trabaja en paralelo, Nova no puede importar kits ni deshacer: el historial es de todos.";
const EXISTING_VAR_MSG = "En paralelo solo se pueden añadir variables nuevas: «color.primary» ya existe y la comparten los demás agentes.";
const THEMES_MSG = "En paralelo solo se pueden añadir variables nuevas: los temas (ejes y modos) los comparten los demás agentes.";

/**
 * RPC con `zoneOf` doble: Nova tiene zona `z1` solo en el documento activo al crearlo. Prepara (firmado
 * como «Tú») un contenedor `z1` con un hijo `c1`, un «Hero» fuera y la variable `color.primary`.
 */
async function zoned() {
  const docId = store.active;
  const asked: [string, string][] = [];
  const zrpc = createRpc(store, bridge, attachments, {
    zoneOf: (agent, d) => {
      asked.push([agent, d]);
      return agent.split(" · ")[0] === "Nova" && d === docId ? ZONE : null;
    },
  });
  await zrpc.batch({
    agent: "Tú",
    ops: [
      { op: "insert", node: frame("z1", { name: "Nova · Cabecera", children: [{ type: "text", id: "c1", text: "Hola" }] }) },
      { op: "insert", node: frame("h1", { name: "Hero", x: 400 }) },
    ],
    variables: { "color.primary": { type: "color", value: "#2563EB" } },
  });
  return { zrpc, docId, asked };
}

/** Comprueba que una llamada se rechaza con `message` y deja el documento exactamente igual (sin commit). */
async function rejectsUnchanged(id: string, call: () => Promise<unknown>, message: string) {
  const before = await store.get(id);
  const json = JSON.stringify(before);
  await assert.rejects(call(), { message });
  const after = await store.get(id);
  assert.equal(after, before, "no hubo commit");
  assert.equal(JSON.stringify(after), json);
}

test("zona: lote dentro del contenedor → commit (crear, cambiar hijos y props del propio contenedor)", async () => {
  const { zrpc, docId, asked } = await zoned();
  const res = await zrpc.batch({
    agent: NOVA,
    ops: [
      { op: "insert", parent: "z1", node: { type: "text", id: "c2", text: "Nuevo" } },
      { op: "update", id: "c1", props: { text: "Adiós" } },
      { op: "update", id: "z1", props: { height: 200 } },
    ],
  });
  assert.ok((at(res, "changed") as string[]).includes("c2"));
  const doc = await store.get(docId);
  const z1 = doc.pages[0]!.children.find((n) => n.id === "z1")!;
  assert.deepEqual(z1.children?.map((n) => n.id), ["c1", "c2"]);
  assert.equal(z1.children?.[0]?.text, "Adiós");
  assert.equal(z1.height, 200);
  assert.deepEqual(asked.at(-1), [NOVA, docId]);
});

test("zona: tocar algo de fuera → rechazo con el texto de D4 y documento sin cambiar", async () => {
  const { zrpc, docId } = await zoned();
  await rejectsUnchanged(docId, () => zrpc.batch({ agent: NOVA, ops: [{ op: "update", id: "h1", props: { height: 10 } }] }), OUTSIDE_HERO);
  // Mover algo de fuera hacia dentro también.
  await rejectsUnchanged(docId, () => zrpc.batch({ agent: NOVA, ops: [{ op: "move", id: "h1", parent: "z1" }] }), OUTSIDE_HERO);
  // Borrar el contenedor.
  await assert.rejects(zrpc.batch({ agent: NOVA, ops: [{ op: "delete", id: "z1" }] }), /Nova solo puede cambiar lo que hay dentro de «Nova · Cabecera» \(z1\)\. Fuera de su contenedor: «Nova · Cabecera» \(z1\)/);
});

test("zona: todo o nada — un cambio dentro y otro fuera no aplica ninguno", async () => {
  const { zrpc, docId } = await zoned();
  await rejectsUnchanged(
    docId,
    () => zrpc.batch({ agent: NOVA, ops: [{ op: "update", id: "c1", props: { text: "Dentro" } }, { op: "update", id: "h1", props: { name: "Otro" } }] }),
    'Nova solo puede cambiar lo que hay dentro de «Nova · Cabecera» (z1). Fuera de su contenedor: «Otro» (h1). Inserta con parent "z1".',
  );
  assert.equal((await store.get(docId)).pages[0]!.children.find((n) => n.id === "z1")!.children?.[0]?.text, "Hola");
});

test("zona: ops de página → rechazo aunque el resto del lote esté dentro", async () => {
  const { zrpc, docId } = await zoned();
  await rejectsUnchanged(docId, () => zrpc.batch({ agent: NOVA, ops: [{ op: "addPage", name: "Otra" }] }), PAGES_MSG);
  await rejectsUnchanged(
    docId,
    () => zrpc.batch({ agent: NOVA, ops: [{ op: "update", id: "c1", props: { text: "x" } }, { op: "renamePage", page: store.activePage(docId), name: "X" }] }),
    PAGES_MSG,
  );
});

test("zona: batch con variables — nuevas sí; existentes, borrar o temas no", async () => {
  const { zrpc, docId } = await zoned();
  await zrpc.batch({ agent: NOVA, ops: [{ op: "update", id: "c1", props: { color: "$nova.accent" } }], variables: { "nova.accent": { type: "color", value: "#FF0000" } } });
  assert.equal((await store.get(docId)).variables["nova.accent"]?.value, "#FF0000");
  const inside = [{ op: "update", id: "c1", props: { text: "x" } }];
  await rejectsUnchanged(docId, () => zrpc.batch({ agent: NOVA, ops: inside, variables: { "color.primary": { type: "color", value: "#000000" } } }), EXISTING_VAR_MSG);
  await rejectsUnchanged(docId, () => zrpc.batch({ agent: NOVA, ops: inside, variables: { "color.primary": null } }), EXISTING_VAR_MSG);
  await rejectsUnchanged(docId, () => zrpc.batch({ agent: NOVA, ops: inside, themes: {} }), THEMES_MSG);
});

test("zona: setVariables — variable nueva ok; existente, borrar o temas → rechazo sin commit", async () => {
  const { zrpc, docId } = await zoned();
  assert.deepEqual(await zrpc.setVariables({ agent: NOVA, variables: { "nova.gap": { type: "number", value: 12 } } }), { ok: true, warnings: [] });
  assert.equal((await store.get(docId)).variables["nova.gap"]?.value, 12);
  await rejectsUnchanged(docId, () => zrpc.setVariables({ agent: NOVA, variables: { "color.primary": { type: "color", value: "#000000" } } }), EXISTING_VAR_MSG);
  await rejectsUnchanged(docId, () => zrpc.setVariables({ agent: NOVA, variables: { "color.primary": null } }), EXISTING_VAR_MSG);
  await rejectsUnchanged(
    docId,
    () => zrpc.setVariables({ agent: NOVA, themes: { tono: { name: "Tono", modes: [{ id: "a", name: "A" }] } } }),
    THEMES_MSG,
  );
});

test("zona: importKit, undo y redo → rechazo; el historial sigue intacto para «Tú»", async () => {
  const { zrpc, docId } = await zoned();
  await zrpc.batch({ agent: "Tú", ops: [{ op: "update", id: "h1", props: { height: 20 } }] });
  await rejectsUnchanged(docId, () => zrpc.importKit({ agent: NOVA, kit: "shadcn", includeDemo: false }), HISTORY_MSG);
  await rejectsUnchanged(docId, () => zrpc.undo({ agent: NOVA }), HISTORY_MSG);
  await rejectsUnchanged(docId, () => zrpc.redo({ agent: NOVA }), HISTORY_MSG);
  assert.deepEqual(await zrpc.undo({ agent: "Tú" }), { undone: true });
  assert.equal((await store.get(docId)).pages[0]!.children.find((n) => n.id === "h1")!.height, 80);
  await rejectsUnchanged(docId, () => zrpc.redo({ agent: NOVA }), HISTORY_MSG);
  assert.deepEqual(await zrpc.redo({ agent: "Tú" }), { redone: true });
});

test("zona: «Tú», otro agente u otro documento → todo como antes", async () => {
  const { zrpc, docId } = await zoned();
  // «Tú» y un agente sin zona pueden tocar cualquier cosa, también el contenedor y las páginas.
  await zrpc.batch({ agent: "Tú", ops: [{ op: "update", id: "h1", props: { height: 30 } }, { op: "update", id: "z1", props: { name: "Mío" } }] });
  await zrpc.batch({ agent: "Lumen · Diseñador", ops: [{ op: "addPage", name: "Otra" }, { op: "update", id: "h1", props: { height: 40 } }] });
  await zrpc.setVariables({ agent: "Lumen · Diseñador", variables: { "color.primary": { type: "color", value: "#111111" } } });
  await zrpc.batch({ ops: [{ op: "update", id: "h1", props: { height: 50 } }] });
  const doc = await store.get(docId);
  assert.equal(doc.pages[0]!.children.find((n) => n.id === "h1")!.height, 50);
  assert.equal(doc.variables["color.primary"]?.value, "#111111");
  assert.equal(doc.pages.length, 2);
  assert.deepEqual(await zrpc.undo({ agent: "Lumen · Diseñador" }), { undone: true });
  // Nova en otro documento no tiene zona.
  const other = await store.create("Otro", "blank");
  await zrpc.batch({ agent: NOVA, docId: other, ops: [{ op: "insert", node: frame("libre") }, { op: "addPage", name: "Extra" }] });
  assert.equal((await store.get(other)).pages.length, 2);
  // Sin zoneOf (createRpc de 3 parámetros), Nova no tiene zona.
  await rpc.batch({ agent: NOVA, ops: [{ op: "update", id: "h1", props: { height: 60 } }] });
});

// ── Documento del grupo (spec 021 · D4): la zona no se escapa cambiando de documento ──────────────────

const OTHER_DOC_MSG = "Nova solo puede trabajar en «Prueba»: es el documento de su trabajo en paralelo.";
const DOCUMENTS_MSG = "Mientras trabaja en paralelo, Nova no puede abrir, crear ni importar documentos ni subir fuentes: el documento activo es de todos.";

/** Como `zoned`, más `groupDocOf` doble: el grupo de Nova está en el documento activo al crearlo («Prueba»). */
async function grouped(groupDoc?: string) {
  const docId = store.active;
  const zoneOf = (agent: string, d: string) => (agent.split(" · ")[0] === "Nova" && d === docId ? ZONE : null);
  const groupDocOf = (agent: string) => (agent.split(" · ")[0] === "Nova" ? (groupDoc ?? docId) : null);
  const grpc = createRpc(store, bridge, attachments, { zoneOf, groupDocOf });
  await grpc.batch({ agent: "Tú", ops: [{ op: "insert", node: frame("z1", { name: "Nova · Cabecera" }) }, { op: "insert", node: frame("h1", { name: "Hero", x: 400 }) }] });
  const other = await store.create("Otro", "blank");
  await grpc.batch({ agent: "Tú", docId: other, ops: [{ op: "insert", node: frame("o1") }] });
  return { grpc, docId, other };
}

test("documento del grupo: con docId de otro documento, todos los métodos que mutan se rechazan sin commit", async () => {
  const { grpc, other } = await grouped();
  const ops = [{ op: "insert", node: frame("libre") }];
  await rejectsUnchanged(other, () => grpc.batch({ agent: NOVA, docId: other, ops }), OTHER_DOC_MSG);
  await rejectsUnchanged(other, () => grpc.batch({ agent: NOVA, docId: other, ops: [{ op: "addPage", name: "X" }] }), OTHER_DOC_MSG);
  await rejectsUnchanged(other, () => grpc.setVariables({ agent: NOVA, docId: other, variables: { "x.y": { type: "number", value: 1 } } }), OTHER_DOC_MSG);
  await rejectsUnchanged(other, () => grpc.importKit({ agent: NOVA, docId: other, kit: "shadcn", includeDemo: false }), OTHER_DOC_MSG);
  await rejectsUnchanged(other, () => grpc.undo({ agent: NOVA, docId: other }), OTHER_DOC_MSG);
  await rejectsUnchanged(other, () => grpc.redo({ agent: NOVA, docId: other }), OTHER_DOC_MSG);
  await rejectsUnchanged(other, () => grpc.applyStyle({ agent: NOVA, docId: other, style: "editorial" }), OTHER_DOC_MSG);
  assert.deepEqual((await store.get(other)).pages[0]!.children.map((n) => n.id), ["o1"]);
});

test("documento del grupo: si la persona abre otro documento mientras el grupo trabaja, los lotes sin docId se rechazan", async () => {
  const { grpc, docId, other } = await grouped();
  await store.activate(other);
  await rejectsUnchanged(other, () => grpc.batch({ agent: NOVA, ops: [{ op: "update", id: "o1", props: { height: 1 } }] }), OTHER_DOC_MSG);
  await rejectsUnchanged(other, () => grpc.undo({ agent: NOVA }), OTHER_DOC_MSG);
  // Con el docId de su grupo sigue trabajando dentro de su contenedor (y la zona sigue mandando).
  await grpc.batch({ agent: NOVA, docId, ops: [{ op: "insert", parent: "z1", node: frame("dentro") }] });
  await rejectsUnchanged(docId, () => grpc.batch({ agent: NOVA, docId, ops: [{ op: "update", id: "h1", props: { height: 10 } }] }), OUTSIDE_HERO);
});

test("documento del grupo: el mensaje nombra el documento por su id si ya no existe", async () => {
  const { grpc, other } = await grouped("borrado");
  await assert.rejects(grpc.batch({ agent: NOVA, docId: other, ops: [] }), {
    message: "Nova solo puede trabajar en «borrado»: es el documento de su trabajo en paralelo.",
  });
});

test("documento del grupo: abrir, crear o importar documentos y subir fuentes → rechazo; el activo no cambia", async () => {
  const { grpc, docId, other } = await grouped();
  const listed = JSON.stringify(await store.list());
  await assert.rejects(grpc.openDocument({ agent: NOVA, id: other }), { message: DOCUMENTS_MSG });
  await assert.rejects(grpc.createDocument({ agent: NOVA, name: "Nuevo" }), { message: DOCUMENTS_MSG });
  await assert.rejects(grpc.importDocument({ agent: NOVA, name: "Importado", content: JSON.stringify(await store.get(docId)) }), { message: DOCUMENTS_MSG });
  await rejectsUnchanged(docId, async () => grpc.setFonts({ agent: NOVA, add: [await interInput()] }), DOCUMENTS_MSG);
  assert.equal(store.active, docId);
  assert.equal(JSON.stringify(await store.list()), listed);
});

test("documento del grupo: «Tú», un agente sin grupo o sin groupDocOf → todo como antes", async () => {
  const { grpc, docId, other } = await grouped();
  await grpc.batch({ agent: "Tú", docId: other, ops: [{ op: "update", id: "o1", props: { height: 5 } }] });
  await grpc.batch({ agent: "Lumen · Diseñador", docId: other, ops: [{ op: "update", id: "o1", props: { height: 6 } }] });
  await grpc.openDocument({ agent: "Lumen · Diseñador", id: other });
  assert.equal(store.active, other);
  await grpc.openDocument({ agent: "Tú", id: docId });
  const created = await grpc.createDocument({ agent: "Tú", name: "De la persona" });
  assert.equal(store.active, at(created, "id"));
  // createRpc sin groupDocOf: Nova no está atada a ningún documento.
  await rpc.batch({ agent: NOVA, docId: other, ops: [{ op: "update", id: "o1", props: { height: 7 } }] });
  await rpc.openDocument({ agent: NOVA, id: other });
  assert.equal((await store.get(other)).pages[0]!.children[0]!.height, 7);
});

// ── Crítico de variantes (spec 019 · V6): firma de solo lectura ──────────────────────────────────────

const JUDGE = "Iris · Crítico";
const READ_ONLY_MSG = "El Crítico de variantes solo puede mirar: no cambia el documento.";

/** RPC con `readOnlyOf` doble (solo Iris es juez) y un documento con «Hero», una variable y un paso de deshacer. */
async function judged() {
  const docId = store.active;
  const asked: string[] = [];
  const jrpc = createRpc(store, bridge, attachments, {
    readOnlyOf: (agent) => {
      asked.push(agent);
      return agent.split(" · ")[0] === "Iris";
    },
  });
  await jrpc.batch({ agent: "Tú", ops: [{ op: "insert", node: frame("h1", { name: "Hero" }) }], variables: { "color.primary": { type: "color", value: "#2563EB" } } });
  await jrpc.batch({ agent: "Tú", ops: [{ op: "update", id: "h1", props: { height: 20 } }] });
  return { jrpc, docId, asked };
}

test("juez: todos los métodos que mutan se rechazan con el texto de V6 y sin commit", async () => {
  const { jrpc, docId, asked } = await judged();
  const listed = JSON.stringify(await store.list());
  await rejectsUnchanged(docId, () => jrpc.batch({ agent: JUDGE, ops: [{ op: "update", id: "h1", props: { height: 10 } }] }), READ_ONLY_MSG);
  // Un lote vacío o con adjuntos inexistentes también: el rechazo va antes de validar y de cualquier E/S.
  await rejectsUnchanged(docId, () => jrpc.batch({ agent: JUDGE, ops: [] }), READ_ONLY_MSG);
  await rejectsUnchanged(docId, () => jrpc.batch({ agent: JUDGE, ops: [{ op: "insert", node: { type: "image", id: "i", src: "attachment:nada" } }] }), READ_ONLY_MSG);
  await rejectsUnchanged(docId, () => jrpc.setVariables({ agent: JUDGE, variables: { "nuevo.x": { type: "number", value: 1 } } }), READ_ONLY_MSG);
  await rejectsUnchanged(docId, () => jrpc.applyStyle({ agent: JUDGE, style: "editorial" }), READ_ONLY_MSG);
  await rejectsUnchanged(docId, () => jrpc.importKit({ agent: JUDGE, kit: "shadcn", includeDemo: false }), READ_ONLY_MSG);
  await rejectsUnchanged(docId, () => jrpc.undo({ agent: JUDGE }), READ_ONLY_MSG);
  await rejectsUnchanged(docId, () => jrpc.redo({ agent: JUDGE }), READ_ONLY_MSG);
  await rejectsUnchanged(docId, async () => jrpc.setFonts({ agent: JUDGE, add: [await interInput()] }), READ_ONLY_MSG);
  // Exportar: el MCP escribe a disco (path/dir) con lo que devuelve el RPC, que no lo ve; se rechaza siempre.
  await assert.rejects(jrpc.exportHtml({ agent: JUDGE }), { message: READ_ONLY_MSG });
  await assert.rejects(jrpc.exportHtml({ agent: JUDGE, id: "h1", path: "/tmp/x.html" }), { message: READ_ONLY_MSG });
  await assert.rejects(jrpc.exportReact({ agent: JUDGE, id: "h1", dir: "/tmp" }), { message: READ_ONLY_MSG });
  // Documentos: ni abrir, ni crear, ni importar; el activo y la lista no cambian.
  const other = await store.create("Otro", "blank");
  const withOther = JSON.stringify(await store.list());
  await assert.rejects(jrpc.openDocument({ agent: JUDGE, id: other }), { message: READ_ONLY_MSG });
  await assert.rejects(jrpc.createDocument({ agent: JUDGE, name: "Nuevo" }), { message: READ_ONLY_MSG });
  await assert.rejects(jrpc.importDocument({ agent: JUDGE, name: "Importado", content: JSON.stringify(await store.get(docId)) }), { message: READ_ONLY_MSG });
  assert.equal(store.active, docId);
  assert.equal(JSON.stringify(await store.list()), withOther);
  assert.notEqual(withOther, listed);
  // El paso de deshacer de «Tú» sigue ahí.
  assert.equal((await store.get(docId)).pages[0]!.children[0]!.height, 20);
  assert.ok(asked.every((a) => a === JUDGE || a === "Tú"));
});

test("juez: las lecturas siguen permitidas (getState, getNodes, searchNodes, variables, estilos, captura)", async () => {
  const { jrpc } = await judged();
  assert.equal(at(await jrpc.getState({ agent: JUDGE }), "document", "name"), "Prueba");
  assert.equal(at(await jrpc.getNodes({ agent: JUDGE, ids: ["h1"] }), "nodes", 0, "id"), "h1");
  assert.equal(at(await jrpc.searchNodes({ agent: JUDGE, query: "hero" }), "total"), 1);
  assert.equal(at(await jrpc.getVariables({ agent: JUDGE }), "variables", "color.primary", "value"), "#2563EB");
  assert.ok(Array.isArray(at(await jrpc.listFonts({ agent: JUDGE }), "document")));
  assert.equal(at(await jrpc.listStyles({ agent: JUDGE }), "total"), 11);
  assert.equal(at(await jrpc.getStyle({ agent: JUDGE, style: "editorial" }), "id"), "editorial");
  assert.ok(Array.isArray(at(await jrpc.listDocuments({ agent: JUDGE }), "documents")));
  assert.ok(typeof at(await jrpc.guidelines({ agent: JUDGE, topic: "workflow" }), "text") === "string");
  await jrpc.screenshot({ agent: JUDGE, id: "h1" });
  assert.deepEqual(bridge.calls.at(-1), { type: "screenshot", payload: { ...await captureIdentity(), docId: store.active, id: "h1", page: store.activePage(), scale: 1, context: 0, maxSide: AGENT_CAPTURE_LIMITS.maxSide, layout: true } });
  assert.equal(at(await jrpc.findSpace({ agent: JUDGE }), "y"), 0);
});

test("juez: «Tú», otro agente o sin readOnlyOf → todo como antes", async () => {
  const { jrpc, docId } = await judged();
  await jrpc.batch({ agent: "Nova · Diseñador", ops: [{ op: "update", id: "h1", props: { height: 30 } }] });
  await jrpc.setVariables({ agent: "Nova · Crítico", variables: { "color.primary": { type: "color", value: "#111111" } } });
  assert.deepEqual(await jrpc.undo({ agent: "Tú" }), { undone: true });
  assert.equal(typeof at(await jrpc.exportHtml({ agent: "Tú", id: "h1" }), "html"), "string");
  await jrpc.batch({ ops: [{ op: "update", id: "h1", props: { height: 40 } }] });
  assert.equal((await store.get(docId)).pages[0]!.children[0]!.height, 40);
  // createRpc sin readOnlyOf: la misma firma muta como cualquier agente.
  await rpc.batch({ agent: JUDGE, ops: [{ op: "update", id: "h1", props: { height: 50 } }] });
  assert.equal((await store.get(docId)).pages[0]!.children[0]!.height, 50);
  assert.deepEqual(await rpc.undo({ agent: JUDGE }), { undone: true });
});

test('equal-value batch acknowledges without history, activity or a new document', async () => {
  await rpc.batch({ ops: [{ op: 'insert', node: frame('same') }] });
  const before = await store.get(store.active);
  const activity = store.activity.length;
  let changes = 0;
  let commits = 0;
  store.on('change', () => changes++);
  store.on('committed', () => commits++);
  const result = await rpc.batch({ ops: [{ op: 'update', id: 'same', props: { width: 100 } }] });
  assert.equal(await store.get(store.active), before);
  assert.equal(store.activity.length, activity);
  assert.equal(changes, 1);
  assert.equal(commits, 0);
  assert.deepEqual(at(result, 'changed'), ['same']);
  assert.equal(store.undo(store.active, 'Tú'), true);
  assert.equal((await store.get(store.active)).pages[0].children.length, 0);
  // A no-op must not discard the redo entry.
  const page = store.activePage();
  await rpc.batch({ ops: [{ op: 'renamePage', page, name: (await store.get(store.active)).pages[0].name }] });
  assert.equal(store.redo(store.active, 'Tú'), true);
  assert.equal((await store.get(store.active)).pages[0].children[0].id, 'same');
});

test('equal-value batch still rejects stale result guards and invalid input', async () => {
  const { BATCH_RESULT_GUARD } = await import('../../../src/server/api/batchGuard.ts');
  await rpc.batch({ ops: [{ op: 'insert', node: frame('same') }] });
  await assert.rejects(rpc.batch({ ops: [{ op: 'update', id: 'same', props: { width: 100 } }],
    [BATCH_RESULT_GUARD]: async (before: import("../../../src/core/model/types.ts").JavDocument) => {
      await store.commit(store.active, { ...before, name: 'Concurrent' }, { agent: 'Other', summary: 'Concurrent', nodeIds: [] });
    },
  }), /documento cambió/);
  assert.equal((await store.get(store.active)).name, 'Concurrent');
  await assert.rejects(rpc.batch({ ops: [{ op: 'update', id: 'missing', props: {} }] }), /no existe/);
});

test('variable-only equal batch acknowledges but changed variables commit', async () => {
  await rpc.batch({ ops: [], variables: { test: { type: 'number', value: 10 } } });
  const before = await store.get(store.active);
  await rpc.batch({ ops: [], variables: { test: { type: 'number', value: 10 } } });
  assert.equal(await store.get(store.active), before);
  await rpc.batch({ ops: [], variables: { test: { type: 'number', value: 11 } } });
  assert.equal((await store.get(store.active)).variables.test.value, 11);
});

test('no-op publication has an empty delta and the next real delta keeps revision alignment', async () => {
  const { EditorHub } = await import('../../../src/server/editor/hub.ts');
  const { applyDocumentDelta } = await import('../../../src/core/operations/documentDelta.ts');
  type Delta = import('../../../src/core/operations/documentDelta.ts').DocumentDelta;
  type Socket = import('ws').WebSocket;
  await rpc.batch({ ops: [{ op: 'insert', node: frame('same') }] });
  const hub = new EditorHub(store);
  const sent: { type: string; revision: number; baseRevision: number; delta: Delta }[] = [];
  const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, send: (s: string) => sent.push(JSON.parse(s)) } as unknown as Socket;
  hub.add(ws);
  hub.subscribe(ws, 1);
  try {
    await hub.sendDoc(ws);
    const base = await store.get(store.active);
    const reply = await rpc.batch({ ops: [{ op: 'update', id: 'same', props: { width: 100 } }] });
    assert.equal(at(reply, 'unchanged'), true);
    assert.deepEqual(at(reply, 'effectiveChanged'), []);
    await hub.sendDoc();
    const ack = sent.at(-1)!;
    assert.equal(ack.type, 'doc:delta');
    assert.equal(ack.baseRevision, sent[0].revision);
    assert.ok(ack.revision > ack.baseRevision);
    assert.deepEqual(ack.delta, { root: [], nodes: [], removed: [] });
    const acknowledged = applyDocumentDelta(base, ack.delta);
    await rpc.batch({ ops: [{ op: 'update', id: 'same', props: { width: 120 } }] });
    await hub.sendDoc();
    const edit = sent.at(-1)!;
    assert.equal(edit.baseRevision, ack.revision);
    assert.equal(applyDocumentDelta(acknowledged, edit.delta).pages[0].children[0].width, 120);
  } finally { hub.remove(ws); }
});

test('replacement diagnostics and activity exclude unchanged descendants', async () => {
  await rpc.batch({ ops: [{ op: 'insert', node: frame('root', { children: [frame('a'), frame('b')] }) }] });
  const result = await rpc.batch({ ops: [{ op: 'replace', id: 'root', node: frame('root', { children: [frame('a', { width: 120 }), frame('b')] }) }] });
  assert.deepEqual(new Set(at(result, 'changed') as string[]), new Set(['root', 'a', 'b']));
  assert.deepEqual(at(result, 'effectiveChanged'), ['a']);
  assert.deepEqual(store.activity.at(-1)!.nodeIds, ['a']);
});

test('move plus update preserves moved IDs in activity even with unchanged node fields', async () => {
  await rpc.batch({ ops: [
    { op: 'insert', node: frame('a') },
    { op: 'insert', node: frame('b') },
    { op: 'insert', node: frame('c') },
  ] });
  const result = await rpc.batch({ ops: [
    { op: 'move', id: 'a', index: 2 },
    { op: 'update', id: 'b', props: { width: 120 } },
  ] });
  assert.deepEqual(at(result, 'changed'), ['a', 'b']);
  assert.equal(at(result, 'effectiveChanged'), undefined);
  assert.deepEqual(store.activity.at(-1)!.nodeIds, ['a', 'b']);
});

test('two root moves preserve both moved IDs in activity', async () => {
  await rpc.batch({ ops: [
    { op: 'insert', node: frame('a') },
    { op: 'insert', node: frame('b') },
    { op: 'insert', node: frame('c') },
  ] });
  const result = await rpc.batch({ ops: [
    { op: 'move', id: 'a', index: 2 },
    { op: 'move', id: 'b', index: 2 },
  ] });
  assert.deepEqual(at(result, 'changed'), ['a', 'b']);
  assert.equal(at(result, 'effectiveChanged'), undefined);
  assert.deepEqual(store.activity.at(-1)!.nodeIds, ['a', 'b']);
  assert.deepEqual((await store.get(store.active)).pages[0].children.map(node => node.id), ['c', 'a', 'b']);
});
