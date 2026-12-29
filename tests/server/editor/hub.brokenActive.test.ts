import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { WebSocket } from "ws";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { EditorHub } from "../../../src/server/editor/hub.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

// Issue #24: un último proyecto activo ilegible no bloquea la conexión si hay otros sanos.

function socket() {
  const sent: Record<string, unknown>[] = [];
  const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, send: (s: string) => sent.push(JSON.parse(s)) } as unknown as WebSocket;
  return { ws, sent };
}

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "jav-broken-active-"));
  await writeFile(join(dir, ".jav-state.json"), JSON.stringify({ active: "a", pages: {} }));
  await writeFile(join(dir, "a.jav"), "{ esto no es json");
  await writeFile(join(dir, "b.jav"), JSON.stringify(blankDocument("Sano")));
  return dir;
}

test("con A dañado y B sano, el editor recibe B, A queda intacto y se informa del problema", async () => {
  const dir = await fixture();
  const store = new DocStore(dir);
  try {
    await store.init();
    const hub = new EditorHub(store);
    const { ws, sent } = socket();
    hub.add(ws);
    await hub.sendDoc(ws);
    const doc = sent.find(m => m.type === "doc");
    assert.ok(doc, "llega un snapshot");
    assert.equal(doc.id, "b");
    assert.ok((doc.documents as { id: string }[]).some(d => d.id === "b"));
    const warning = sent.find(m => m.type === "error");
    assert.match(String(warning?.message), /no se pudo abrir/i);
    assert.match(String(warning?.message), /«a»/);
    await store.flush();
    assert.equal(await readFile(join(dir, "a.jav"), "utf8"), "{ esto no es json");
    hub.remove(ws);
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});

test("un espacio IDE ligado a su archivo no salta a otro proyecto", async () => {
  const dir = await fixture();
  const history = await mkdtemp(join(tmpdir(), "jav-broken-active-history-"));
  const store = new DocStore(dir, { hostCopy: true, historyParent: history });
  try {
    await store.init();
    assert.equal(store.active, "a");
    const hub = new EditorHub(store);
    const { ws, sent } = socket();
    hub.add(ws);
    await assert.rejects(hub.sendDoc(ws));
    assert.equal(store.active, "a");
    assert.equal(sent.some(m => m.type === "doc"), false);
    assert.equal(await readFile(join(dir, "a.jav"), "utf8"), "{ esto no es json");
    hub.remove(ws);
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
    await rm(history, { recursive: true, force: true });
  }
});
