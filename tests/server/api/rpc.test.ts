import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { AttachmentStore, type AttachmentSource } from "../../../src/server/storage/attachments.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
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

test("screenshot sin id pasa page al bridge; con id usa la página del nodo", async () => {
  await twoPages();
  const doc = await store.get();
  const shot = await rpc.screenshot({ page: "Pantallas", scale: 2 });
  assert.deepEqual(at(shot, "page"), { id: doc.pages[1].id, name: "Pantallas" });
  assert.deepEqual(bridge.calls.at(-1), { type: "screenshot", payload: { page: doc.pages[1].id, scale: 2, context: 0 } });
  const byId = await rpc.screenshot({ id: "btn-1", context: 40 });
  assert.deepEqual(at(byId, "page"), { id: doc.pages[1].id, name: "Pantallas" });
  assert.deepEqual(bridge.calls.at(-1), { type: "screenshot", payload: { id: "btn-1", page: doc.pages[1].id, scale: 1, context: 40 } });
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
