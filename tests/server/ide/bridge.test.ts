import { docText } from "../../../src/server/storage/documents.ts";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { createDocLocks } from "../../../src/server/api/docLocks.ts";
import { createIdeBridge, parseIdeDocument, parseIdeRequest, type IdeChannel, type IdeStore } from "../../../src/server/ide/bridge.ts";
import { COMMITTED_EVENT, type CommitInfo } from "../../../src/server/storage/documents.ts";

const WEBVIEW = "vscode-webview://abc123";

class FakeStore extends EventEmitter implements IdeStore {
  active = "documento";
  revision = 1;
  docs = new Map<string, JavDocument>([["documento", blankDocument("Doc")]]);
  activations: string[] = [];
  async get(id: string) {
    const doc = this.docs.get(id);
    if (!doc) throw new Error("no existe");
    return doc;
  }
  async getVersioned(id: string) {
    await this.get(id);
    return { doc: this.docs.get(id)!, revision: this.headRevision() };
  }
  async commit(id: string, next: JavDocument, info: CommitInfo) {
    const prev = await this.get(id);
    this.docs.set(id, next);
    this.revision++;
    this.emit(COMMITTED_EVENT, { docId: id, prev, next, agent: info.agent, summary: info.summary, via: "commit" });
  }
  async activate(id: string) {
    this.activations.push(id);
    this.active = id;
    this.emit("active", id);
  }
  headRevision() {
    return `e-${this.revision}`;
  }
}

class FakeChannel extends EventEmitter {
  sent: Record<string, unknown>[] = [];
  send(m: unknown) {
    this.sent.push(m as Record<string, unknown>);
  }
  replies() {
    return this.sent.filter((m) => m.t === "reply");
  }
}

function setup() {
  const store = new FakeStore();
  const channel = new FakeChannel();
  let shutdowns = 0;
  const bridge = createIdeBridge({ store, exclusive: createDocLocks(), editors: () => 2, docId: "documento", channel: channel as unknown as IdeChannel, shutdown: () => shutdowns++ });
  const ask = async (m: Record<string, unknown>) => {
    const before = channel.replies().length;
    channel.emit("message", m);
    for (let i = 0; i < 50 && channel.replies().length === before; i++) await new Promise((r) => setTimeout(r, 5));
    return channel.replies().at(-1)!;
  };
  return { store, channel, bridge, ask, shutdowns: () => shutdowns };
}

test("anuncia ready y da una instantánea canónica de la memoria", async () => {
  const { store, channel, ask } = setup();
  assert.deepEqual(channel.sent[0], { t: "ready", docId: "documento" });
  const r = await ask({ t: "snapshot", rid: 1 });
  assert.equal(r.ok, true);
  const result = r.result as { text: string; revision: string };
  assert.equal(result.text, docText(store.docs.get("documento")!));
  assert.equal(result.revision, "e-1");
});

test("replace valida, confirma un commit propio (own) y no repite si es igual", async () => {
  const { store, channel, ask } = setup();
  const next = { ...blankDocument("Otro"), name: "Revertido" };
  const r = await ask({ t: "replace", rid: 2, text: JSON.stringify(next), reason: "revert" });
  assert.equal(r.ok, true);
  assert.equal(store.docs.get("documento")!.name, "Revertido");
  const changed = channel.sent.filter((m) => m.t === "changed");
  assert.equal(changed.length, 1);
  assert.equal(changed[0]!.own, true);
  const again = await ask({ t: "replace", rid: 3, text: docText(store.docs.get("documento")!), reason: "external" });
  assert.deepEqual((again.result as { changed: boolean }).changed, false);
  // Un commit ajeno (canvas, agente) sale con own: false.
  await store.commit("documento", blankDocument("Canvas"), { agent: "Tú", summary: "x", nodeIds: [] });
  assert.equal(channel.sent.filter((m) => m.t === "changed").at(-1)!.own, false);
});

test("replace rechaza JSON roto y documentos inválidos sin tocar nada", async () => {
  const { store, ask } = setup();
  const before = store.docs.get("documento");
  assert.match(String((await ask({ t: "replace", rid: 4, text: "{no", reason: "revert" })).error), /JSON inválido/);
  assert.equal((await ask({ t: "replace", rid: 5, text: JSON.stringify({ format: "otro" }), reason: "revert" })).ok, false);
  assert.equal(store.docs.get("documento"), before);
});

test("mensajes mal formados: se rechazan; sin rid válido ni se contestan", async () => {
  const { channel, ask } = setup();
  for (const bad of [{ t: "nope", rid: 1 }, { t: "replace", rid: 1, text: 5, reason: "revert" }, { t: "replace", rid: 1, text: "{}", reason: "otro" }, { t: "snapshot", rid: 1, extra: 1 }, { t: "frame", rid: 1, origins: ["https://evil.example"] }, { t: "frame", rid: 1, origins: ["vscode-file://vscode-app"] }, { t: "frame", rid: 1, origins: "x" }]) {
    const r = await ask(bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.match(String(r.error), /no válido/);
  }
  const count = channel.replies().length;
  for (const bad of [null, "x", [], { t: "snapshot" }, { t: "snapshot", rid: -1 }, { t: "snapshot", rid: 1.5 }]) channel.emit("message", bad);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(channel.replies().length, count);
  assert.equal(parseIdeRequest({ t: "frame", rid: 1, origins: Array(17).fill(WEBVIEW) }), null);
});

test("frame fija frame-ancestors; status los informa", async () => {
  const { bridge, ask } = setup();
  assert.deepEqual(bridge.frameAncestors(), []);
  assert.equal((await ask({ t: "frame", rid: 6, origins: [WEBVIEW, "vscode-file://vscode-app"] })).ok, true);
  assert.deepEqual(bridge.frameAncestors(), [WEBVIEW, "vscode-file://vscode-app"]);
  const status = (await ask({ t: "status", rid: 7 })).result as { editors: number; frameAncestors: string[] };
  assert.equal(status.editors, 2);
  assert.deepEqual(status.frameAncestors, [WEBVIEW, "vscode-file://vscode-app"]);
  await ask({ t: "frame", rid: 8, origins: [] });
  assert.deepEqual(bridge.frameAncestors(), []);
});

test("activar otro documento vuelve al de la sesión; disconnect apaga; dispose suelta", async () => {
  const { store, channel, bridge, shutdowns } = setup();
  await store.activate("otro");
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(store.activations, ["otro", "documento"]);
  channel.emit("disconnect");
  assert.equal(shutdowns(), 1);
  bridge.dispose();
  const sent = channel.sent.length;
  await store.commit("documento", blankDocument("Tras"), { agent: "Tú", summary: "x", nodeIds: [] });
  assert.equal(channel.sent.length, sent);
  assert.equal(store.listenerCount(COMMITTED_EVENT), 0);
});

test("parseIdeDocument repara valores inválidos como al abrir un .jav", () => {
  const doc = blankDocument("Reparar") as unknown as Record<string, unknown>;
  const text = JSON.stringify(doc);
  assert.equal(parseIdeDocument(text).name, "Reparar");
  assert.throws(() => parseIdeDocument("[]"));
});

// ── S7-R3: la recarga externa automática no pisa una edición concurrente ─────────────────────────────

test("S7-R3: una recarga externa que espera el candado detrás de una edición humana no la sustituye (stale)", async () => {
  const store = new FakeStore();
  const channel = new FakeChannel();
  const exclusive = createDocLocks();
  createIdeBridge({ store, exclusive, editors: () => 2, docId: "documento", channel: channel as unknown as IdeChannel, shutdown: () => {} });
  const clean = store.headRevision();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let entered!: () => void;
  const inside = new Promise<void>((r) => (entered = r));
  // Edición desde la otra vista: tiene el candado cuando llega la recarga.
  const human = exclusive("documento", async () => {
    entered();
    await gate;
    await store.commit("documento", { ...store.docs.get("documento")!, name: "UNSAVED USER EDIT" }, { agent: "Tú", summary: "edit", nodeIds: [] });
  });
  await inside;
  channel.emit("message", { t: "replace", rid: 1, reason: "external", expectedRevision: clean, text: JSON.stringify(blankDocument("External")) });
  release();
  await human;
  for (let i = 0; i < 50 && !channel.replies().length; i++) await new Promise((r) => setTimeout(r, 5));
  const reply = channel.replies()[0]!;
  assert.equal(reply.ok, true);
  assert.deepEqual(reply.result, { changed: false, stale: true, revision: store.headRevision() });
  assert.equal(store.docs.get("documento")!.name, "UNSAVED USER EDIT", "la edición humana sigue viva");
  assert.deepEqual(channel.sent.filter((m) => m.t === "changed").map((m) => m.own), [false], "ningún commit propio");
});

test("S7-R3: recarga externa con la revisión al día sustituye (own); sin revisión nunca sustituye", async () => {
  const { store, channel, ask } = setup();
  const text = JSON.stringify(blankDocument("External"));
  const missing = await ask({ t: "replace", rid: 1, reason: "external", text });
  assert.equal(missing.ok, false);
  assert.match(String(missing.error), /revisión esperada/);
  assert.equal(store.docs.get("documento")!.name, "Doc");
  const ok = await ask({ t: "replace", rid: 2, reason: "external", expectedRevision: store.headRevision(), text });
  assert.equal(ok.ok, true);
  assert.equal((ok.result as { changed: boolean }).changed, true);
  assert.equal(store.docs.get("documento")!.name, "External");
  assert.deepEqual(channel.sent.filter((m) => m.t === "changed").map((m) => m.own), [true]);
  // Revertir (orden explícita) puede ir sin revisión.
  const revert = await ask({ t: "replace", rid: 3, reason: "revert", text: JSON.stringify(blankDocument("Disco")) });
  assert.equal((revert.result as { changed: boolean }).changed, true);
});

test("S7-R3: expectedRevision se valida estrictamente y replace no admite claves de más", async () => {
  const { ask } = setup();
  const text = JSON.stringify(blankDocument("X"));
  for (const bad of [
    { t: "replace", rid: 1, reason: "external", text, expectedRevision: 5 },
    { t: "replace", rid: 1, reason: "external", text, expectedRevision: "" },
    { t: "replace", rid: 1, reason: "external", text, expectedRevision: "a".repeat(65) },
    { t: "replace", rid: 1, reason: "external", text, expectedRevision: "e-1; rm" },
    { t: "replace", rid: 1, reason: "external", text, expectedRevision: "e-1", force: true },
  ]) {
    const r = await ask(bad);
    assert.equal(r.ok, false, JSON.stringify(bad).slice(0, 120));
    assert.match(String(r.error), /no válido/);
  }
});

test("S7-R3: con DocStore real, commitIf bajo el candado y own solo para el commit del puente", async () => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { DocStore } = await import("../../../src/server/storage/documents.ts");
  const dir = await mkdtemp(join(tmpdir(), "jav-ide-bridge-"));
  const store = new DocStore(dir);
  try {
    await store.init();
    const id = await store.create("Doc");
    await store.activate(id);
    const channel = new FakeChannel();
    const exclusive = createDocLocks();
    createIdeBridge({ store, exclusive, editors: () => 1, docId: id, channel: channel as unknown as IdeChannel, shutdown: () => {} });
    const ask = async (m: Record<string, unknown>) => {
      const before = channel.replies().length;
      channel.emit("message", m);
      for (let i = 0; i < 100 && channel.replies().length === before; i++) await new Promise((r) => setTimeout(r, 5));
      return channel.replies().at(-1)!;
    };
    const stale = store.headRevision(id);
    const doc = await store.get(id);
    await store.commit(id, { ...doc, name: "Vivo" }, { agent: "Tú", summary: "edit", nodeIds: [] });
    const r1 = await ask({ t: "replace", rid: 1, reason: "external", expectedRevision: stale, text: JSON.stringify(blankDocument("Fuera")) });
    assert.equal((r1.result as { stale?: boolean }).stale, true);
    assert.equal((await store.get(id)).name, "Vivo");
    const r2 = await ask({ t: "replace", rid: 2, reason: "external", expectedRevision: store.headRevision(id), text: JSON.stringify(blankDocument("Fuera")) });
    assert.equal((r2.result as { changed: boolean; revision: string }).revision, store.headRevision(id));
    assert.equal((await store.get(id)).name, "Fuera");
    assert.deepEqual(channel.sent.filter((m) => m.t === "changed").map((m) => m.own), [false, true]);
    assert.equal(store.undo(id, "Tú"), true, "la recarga es deshacible");
    assert.equal((await store.get(id)).name, "Vivo");
  } finally {
    await store.flush().catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
});

/** Canal que se cierra con respuestas en vuelo, como `process` tras `disconnect` de la extensión (P3). */
class ClosedChannel extends EventEmitter {
  closed = false;
  send(m: unknown, callback?: (err: Error | null) => void) {
    if (!this.closed) {
      callback?.(null);
      return true;
    }
    const err = Object.assign(new Error("write EPIPE"), { code: "EPIPE" });
    // Lo que hace Node: con callback, el error va al callback; sin él, `error` en el emisor (sin oyente, lanza).
    if (callback) process.nextTick(callback, err);
    else process.nextTick(() => this.emit("error", err));
    return false;
  }
}

test("canal cerrado con una respuesta en vuelo: no tumba el proceso y apaga guardando (P3)", async () => {
  const channel = new ClosedChannel();
  let shutdowns = 0;
  const bridge = createIdeBridge({ store: new FakeStore(), exclusive: createDocLocks(), editors: () => 1, docId: "documento", channel: channel as unknown as IdeChannel, shutdown: () => shutdowns++ });
  channel.closed = true;
  channel.emit("message", { t: "frame", rid: 1, origins: [] });
  channel.emit("message", { t: "snapshot", rid: 2 });
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(shutdowns >= 1, "un canal roto es que la extensión se fue: apagado ordenado");
  // Cualquier otro `error` del canal tampoco lanza (también tras `dispose`).
  assert.doesNotThrow(() => channel.emit("error", new Error("ERR_IPC_CHANNEL_CLOSED")));
  bridge.dispose();
  assert.doesNotThrow(() => channel.emit("error", new Error("tarde")));
});
