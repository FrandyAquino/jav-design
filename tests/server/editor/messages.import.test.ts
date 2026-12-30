import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { WebSocket } from "ws";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { EDITOR_ORIGIN } from "../../../src/server/api/editorOrigin.ts";
import type { AgentRunner } from "../../../src/server/agents/runner.ts";
import { createRpc, type EditorBridge, type Rpc } from "../../../src/server/api/rpc.ts";
import type { EditorHub } from "../../../src/server/editor/hub.ts";
import {
  createEditorMessageHandler,
  droppedOf,
  importNameOf,
  MAX_IMPORT_CHARS,
  type EditorMessage,
} from "../../../src/server/editor/messages.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

// Importar `.jav` desde la web (spec 024 · D1, D7): `doc:import` → `doc:imported`, campo a campo y firmado «Tú».

type Sent = Record<string, unknown>;

function socket() {
  const sent: Sent[] = [];
  const ws = { send: (s: string) => sent.push(JSON.parse(s) as Sent) } as unknown as WebSocket;
  return { ws, sent };
}

function make(importDocument: (p: Record<string, unknown>) => Promise<unknown>, docName = "Guardado") {
  const calls: Record<string, unknown>[] = [];
  const rpc = {
    async importDocument(p: Record<string, unknown>) {
      calls.push(p);
      return importDocument(p);
    },
  } as unknown as Rpc;
  const store = { get: async (id: string) => ({ id, name: docName }) } as unknown as DocStore;
  const handle = createEditorMessageHandler({
    hub: {} as EditorHub,
    rpc,
    store,
    agents: {} as AgentRunner,
    launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"],
  });
  return { handle, calls };
}

const msg = (extra: Record<string, unknown>) => ({ type: "doc:import", ref: "r1", name: "proyecto", content: "{}", ...extra }) as unknown as EditorMessage;

test("doc:import llama al RPC con exactamente {content, name, agent: Tú} aunque el cliente mande más", async () => {
  const { handle, calls } = make(async () => ({ id: "d1", active: "d1", dropped: [] }));
  const { ws, sent } = socket();
  await handle(ws, msg({ agent: "Nova · Diseño", docId: "otro", chat: true, group: { id: "g1" }, readOnly: false }));
  assert.deepEqual(calls, [{ content: "{}", name: "proyecto", agent: "Tú", [EDITOR_ORIGIN]: true }]);
  assert.deepEqual(sent, [{ type: "doc:imported", ref: "r1", ok: true, id: "d1", name: "Guardado", dropped: [], droppedCount: 0 }]);
});

test("importNameOf: una línea, ≤ 120, vacío o no texto → «Importado»", () => {
  assert.equal(importNameOf("a\nb\r\tc"), "a b  c");
  assert.equal(importNameOf("uno dos tres\u007f"), "uno dos tres");
  assert.equal(importNameOf("x".repeat(300)).length, 120);
  assert.equal(importNameOf(""), "Importado");
  assert.equal(importNameOf("  \n "), "Importado");
  assert.equal(importNameOf(42), "Importado");
  assert.equal(importNameOf(undefined), "Importado");
  assert.equal(importNameOf({ toString: () => "x" }), "Importado");
});

test("doc:import sanea el nombre de reserva antes del RPC", async () => {
  const { handle, calls } = make(async () => ({ id: "d1", dropped: [] }));
  for (const name of ["a\nb", "x".repeat(300), "", 7]) await handle(socket().ws, msg({ name }));
  assert.deepEqual(
    calls.map((c) => c.name),
    ["a b", "x".repeat(120), "Importado", "Importado"],
  );
});

test("doc:import: content no texto, vacío o > MAX_IMPORT_CHARS → ok:false sin llamar al RPC", async () => {
  const { handle, calls } = make(async () => ({ id: "d1", dropped: [] }));
  const cases: [unknown, string][] = [
    [undefined, "el archivo está vacío"],
    [123, "el archivo está vacío"],
    [{ a: 1 }, "el archivo está vacío"],
    ["", "el archivo está vacío"],
    ["x".repeat(MAX_IMPORT_CHARS + 1), "el archivo es demasiado grande (máx. 24 MB)"],
  ];
  for (const [content, error] of cases) {
    const { ws, sent } = socket();
    await handle(ws, msg({ content }));
    assert.deepEqual(sent, [{ type: "doc:imported", ref: "r1", ok: false, error }]);
  }
  assert.equal(calls.length, 0);
  assert.equal(MAX_IMPORT_CHARS, 24 * 1024 * 1024);
});

test("doc:import: dropped recortado a 50, cada uno a 120 en una línea, con droppedCount real", async () => {
  const many = Array.from({ length: 300 }, (_, i) => (i === 0 ? `a\nb${"z".repeat(200)}` : `v${i}`));
  const { handle } = make(async () => ({ id: "d1", dropped: many }));
  const { ws, sent } = socket();
  await handle(ws, msg({}));
  assert.equal(sent.length, 1);
  const r = sent[0] as { dropped: string[]; droppedCount: number };
  assert.equal(r.droppedCount, 300);
  assert.equal(r.dropped.length, 50);
  assert.equal(r.dropped[0].length, 120);
  assert.ok(!r.dropped[0].includes("\n"));
  assert.equal(r.dropped[49], "v49");
  assert.deepEqual(droppedOf([]), { dropped: [], droppedCount: 0 });
});

test("doc:import: un RPC que lanza da un solo doc:imported ok:false y el manejador no lanza", async () => {
  const { handle } = make(async () => {
    throw new Error("el archivo no es un documento Jav (JSON inválido)");
  });
  const { ws, sent } = socket();
  await handle(ws, msg({}));
  assert.deepEqual(sent, [{ type: "doc:imported", ref: "r1", ok: false, error: "el archivo no es un documento Jav (JSON inválido)" }]);
});

test("doc:import recorta ref a 64 y sin ref responde null", async () => {
  const { handle } = make(async () => ({ id: "d1", dropped: [] }));
  const a = socket();
  await handle(a.ws, msg({ ref: "r".repeat(200) }));
  assert.equal(a.sent[0].ref, "r".repeat(64));
  const b = socket();
  await handle(b.ws, msg({ ref: { x: 1 }, content: "" }));
  assert.equal(b.sent[0].ref, null);
});

test("doc:import con createRpc real: crea un documento nuevo, lo activa y no pisa uno con el mismo nombre", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-import-"));
  try {
    const store = new DocStore(dir);
    await store.init();
    const existing = await store.create("Mi proyecto", "blank");
    await store.activate(existing);
    const before = JSON.stringify(await store.get(existing));
    const bridge: EditorBridge = { connected: () => true, request: async () => ({ ok: true }) };
    const rpc = createRpc(store, bridge, new AttachmentStore(dir));
    const handle = createEditorMessageHandler({
      hub: {} as EditorHub,
      rpc,
      store,
      agents: {} as AgentRunner,
      launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"],
    });
    const { ws, sent } = socket();
    await handle(ws, msg({ content: JSON.stringify(blankDocument("Mi proyecto")), name: "mi-proyecto", agent: "Nova · Diseño" }));
    assert.equal(sent.length, 1);
    const r = sent[0] as { ok: boolean; id: string; name: string; droppedCount: number };
    assert.equal(r.ok, true);
    assert.notEqual(r.id, existing);
    assert.equal(r.name, "Mi proyecto");
    assert.equal(r.droppedCount, 0);
    assert.equal(store.active, r.id);
    assert.equal(JSON.stringify(await store.get(existing)), before);

    // JSON roto por el mismo camino: un solo ok:false con el motivo del store y el activo no cambia.
    const bad = socket();
    await handle(bad.ws, msg({ content: '{"format": "jav", "pages": [' }));
    assert.deepEqual(bad.sent, [{ type: "doc:imported", ref: "r1", ok: false, error: "el archivo no es un documento Jav (JSON inválido)" }]);
    assert.equal(store.active, r.id);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
