import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createRpc } from "../../../src/server/api/rpc.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { EDITOR_SIGNATURE } from "../../../src/core/agents/signature.ts";
import { EDITOR_ORIGIN } from "../../../src/server/api/editorOrigin.ts";

const web = { url: "https://ejemplo.com/precios", device: "desktop" };

test("frame web: solo la firma del editor pone, cambia o duplica una dirección", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-webframe-"));
  const store = new DocStore(dir);
  try {
    await store.init();
    await store.activate(await store.create("Web", "blank"));
    const rpc = createRpc(store, { connected: () => false, request: async () => null }, new AttachmentStore(dir), { isChatAgent: (a: string) => a.startsWith("Lía") });
    const insert = [{ op: "insert", node: { id: "w", type: "frame", width: 1440, height: 900, web, children: [] } }];
    // Agentes del chat, externos (sin firma) y con nombre propio: rechazados, sin commit.
    const count = store.activity.length;
    // Ni con la firma de la persona por JSON: solo cuenta el símbolo que pone el WebSocket del editor.
    for (const params of [{ agent: "Lía · Diseñador", ops: insert }, { ops: insert }, { agent: "Codex", ops: insert }, { agent: "Codex", chat: true, ops: insert }, { agent: EDITOR_SIGNATURE, ops: insert }, { agent: "Persona: Ana", ops: insert }, JSON.parse(JSON.stringify({ agent: EDITOR_SIGNATURE, ops: insert, [String(EDITOR_ORIGIN)]: true }))]) {
      await assert.rejects(rpc.batch!(params), /solo la persona/);
    }
    assert.equal(store.activity.length, count);
    // La persona (editor, «Tú») sí.
    await rpc.batch!({ agent: EDITOR_SIGNATURE, ops: insert, [EDITOR_ORIGIN]: true });
    assert.deepEqual((await store.get(store.active)).pages[0]!.children[0]!.web, web);
    // Un agente no cambia la dirección ni la duplica, pero sí puede mover el frame o quitarle `web`.
    await assert.rejects(rpc.batch!({ agent: "Codex", ops: [{ op: "update", id: "w", props: { web: { url: "https://otro.com/", device: "mobile" } } }] }), /solo la persona/);
    await assert.rejects(rpc.batch!({ agent: "Codex", ops: [{ op: "duplicate", id: "w" }] }), /solo la persona/);
    await rpc.batch!({ agent: "Codex", ops: [{ op: "update", id: "w", props: { x: 40 } }] });
    await rpc.batch!({ agent: "Codex", ops: [{ op: "update", id: "w", props: { web: null } }] });
    assert.equal((await store.get(store.active)).pages[0]!.children[0]!.web, undefined);
    // Dirección no canónica (consulta, credenciales, puerto de Jav, otro esquema): rechazada también para la persona.
    for (const url of ["https://ejemplo.com/?token=1", "https://u:p@ejemplo.com/", "http://127.0.0.1:4573/", "javascript:alert(1)", "file:///etc/passwd"]) {
      await assert.rejects(rpc.batch!({ agent: EDITOR_SIGNATURE, [EDITOR_ORIGIN]: true, ops: [{ op: "update", id: "w", props: { web: { url, device: "desktop" } } }] }));
    }
    // Solo en frames.
    await assert.rejects(rpc.batch!({ agent: EDITOR_SIGNATURE, [EDITOR_ORIGIN]: true, ops: [{ op: "insert", node: { id: "t", type: "text", text: "x", web } }] }), /solo un frame/);
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});

// Revisión de seguridad (C12): importar, deshacer/rehacer y sincronizar librerías escriben el documento sin `rpc.batch`;
// las tres vías aplican la misma guarda de origen.
const jav = (name: string, children: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({
  format: "jav", version: 2, name, variables: {}, pages: [{ id: "p1", name: "Página 1", children }],
  meta: { createdWith: "Jav Design", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }, ...extra,
});
const webNode = { id: "w", type: "frame", width: 1440, height: 900, web, children: [] };

test("frame web: importar fuera del editor quita las direcciones y lo dice; desde el editor las conserva", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-webframe-import-"));
  const store = new DocStore(dir);
  try {
    await store.init();
    const rpc = createRpc(store, { connected: () => false, request: async () => null }, new AttachmentStore(dir), { isChatAgent: (a: string) => a.startsWith("Lía") });
    const content = jav("Con web", [webNode]);
    const nodeOf = async (id: string) => (await store.get(id)).pages[0]!.children[0]!;
    // Cliente JSON firmado como la persona, agente externo (estricto) y agente del chat: sin `web`.
    for (const params of [{ agent: EDITOR_SIGNATURE }, { agent: "Codex", strict: true }, { agent: "Lía · Diseñador", chat: true }]) {
      const res = (await rpc.importDocument!({ ...params, content, name: "Con web" })) as { id: string; dropped?: string[]; changes?: string[] };
      assert.equal((await nodeOf(res.id)).web, undefined, JSON.stringify(params));
      const said = [...(res.dropped ?? []), ...(res.changes ?? [])].join(" ");
      assert.match(said, /w\.web/, "la pérdida se informa");
    }
    // `doc:import` del editor (símbolo): se conserva.
    const mine = (await rpc.importDocument!({ agent: EDITOR_SIGNATURE, content, name: "Con web", [EDITOR_ORIGIN]: true })) as { id: string };
    assert.deepEqual((await nodeOf(mine.id)).web, web);
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});

test("frame web: un agente no repone ni cambia una dirección con deshacer/rehacer; la persona sí", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-webframe-undo-"));
  const store = new DocStore(dir);
  try {
    await store.init();
    await store.activate(await store.create("Web", "blank"));
    const rpc = createRpc(store, { connected: () => false, request: async () => null }, new AttachmentStore(dir), {});
    const docId = store.active;
    const editor = { agent: EDITOR_SIGNATURE, [EDITOR_ORIGIN]: true } as const;
    const current = async () => (await store.get(docId)).pages[0]!.children.find((n) => n.id === "w")?.web;
    await rpc.batch!({ ...editor, ops: [{ op: "insert", node: webNode }] });
    // Un agente quita `web` (permitido) y después intenta deshacerlo: repondría la dirección.
    await rpc.batch!({ agent: "Codex", ops: [{ op: "update", id: "w", props: { web: null } }] });
    assert.equal(await current(), undefined);
    await assert.rejects(rpc.undo!({ agent: "Codex", docId }), /solo la persona/);
    await assert.rejects(rpc.undo!({ agent: EDITOR_SIGNATURE, docId }), /solo la persona/, "una firma por JSON no basta");
    assert.equal(await current(), undefined, "el rechazo no aplica el paso");
    // La persona sí, y el paso seguía en la pila.
    assert.deepEqual(await rpc.undo!({ ...editor, docId }), { undone: true });
    assert.deepEqual(await current(), web);
    // Rehacer (quitar la dirección) no escribe `web`: cualquiera puede.
    assert.deepEqual(await rpc.redo!({ agent: "Codex", docId }), { redone: true });
    assert.equal(await current(), undefined);
    // Y deshacer un paso que no toca `web` sigue funcionando para un agente.
    await rpc.undo!({ ...editor, docId });
    await rpc.batch!({ agent: "Codex", ops: [{ op: "update", id: "w", props: { x: 10 } }] });
    assert.deepEqual(await rpc.undo!({ agent: "Codex", docId }), { undone: true });
    assert.deepEqual(await current(), web);
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});

test("frame web: usar una librería con un frame web solo lo trae desde el editor", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-webframe-lib-"));
  try {
    const kit = { id: "k", type: "frame", name: "Sitio", reusable: true, width: 1440, height: 900, web, children: [] };
    await writeFile(join(dir, "kit.jav"), jav("Kit", [kit], { library: { id: "lib-aaaaaaaaaa", name: "Kit", publishedAt: "2026-01-01T00:00:00.000Z" } }));
    await writeFile(join(dir, "app.jav"), jav("App", []));
    const store = new DocStore(dir);
    await store.init();
    const rpc = createRpc(store, { connected: () => true, request: async () => ({ ok: true }) }, new AttachmentStore(dir), {});
    const use = { action: "use", library: "Kit", components: ["Sitio"], docId: "app" };
    await assert.rejects(rpc.library!({ ...use, agent: "Codex" }), /solo la persona/);
    await assert.rejects(rpc.library!({ ...use, agent: EDITOR_SIGNATURE }), /solo la persona/);
    assert.equal((await store.get("app")).pages.flatMap((p) => p.children).length, 0, "sin commit");
    await rpc.library!({ ...use, agent: EDITOR_SIGNATURE, [EDITOR_ORIGIN]: true });
    const copied: unknown[] = [];
    for (const page of (await store.get("app")).pages) for (const n of page.children) if (n.web) copied.push(n.web);
    assert.deepEqual(copied, [web]);
    await store.flush();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("un lote de más de 40 ops solo pasa con la marca del editor", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-lote-"));
  const store = new DocStore(dir);
  try {
    await store.init();
    await store.activate(await store.create("Lote", "blank"));
    const rpc = createRpc(store, { connected: () => false, request: async () => null }, new AttachmentStore(dir), { isChatAgent: () => false });
    const ops = Array.from({ length: 60 }, (_, i) => ({ op: "insert", node: { id: `r${i}`, type: "rect", x: i, y: 0, width: 5, height: 5 } }));
    for (const agent of ["Codex", EDITOR_SIGNATURE]) await assert.rejects(rpc.batch!({ agent, ops }), /máximo 40 operaciones/);
    await rpc.batch!({ agent: EDITOR_SIGNATURE, ops, [EDITOR_ORIGIN]: true });
    assert.equal((await store.get(store.active)).pages[0]!.children.length, 60);
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});
