import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { PresenceEntry } from "../../../src/core/editorProtocol.ts";
import { createRpc } from "../../../src/server/api/rpc.ts";
import { createAccessPolicy } from "../../../src/server/http/access.ts";
import { createHttpHandler } from "../../../src/server/http/router.ts";
import { createPresenceReporter } from "../../../src/server/agents/presence.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

test("la presencia empieza tras validar, se dirige al snapshot leído y termina una sola vez", { timeout: 15000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), "jav-presence-"));
  const store = new DocStore(dir), attachments = new AttachmentStore(dir);
  const events: PresenceEntry[] = [], old: PresenceEntry[] = [];
  const seen: string[][] = [];
  const report = createPresenceReporter(store, e => events.push(e), {
    publish(entry, legacy) { events.push(entry); if (legacy) old.push(legacy); },
    team(agent, _method, _docId, ids, ref) {
      assert.equal(ref, "turno-interno");
      if (agent !== "member") return;
      seen.push(ids);
      return result => seen.push(result ?? []);
    },
  });
  let handle!: ReturnType<typeof createHttpHandler>;
  const server = createServer((req, res) => { void handle(req, res); });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  });
  await store.init();
  const docId = await store.create("Escaneo", "blank");
  await store.activate(docId);
  let abort = false;
  const rpc = createRpc(store, {
    connected: () => true,
    async request(_type, _payload, _timeout, signal) {
      assert.equal(events.at(-1)?.scan?.phase, "start");
      if (!abort) throw new Error("Fallo del editor");
      return new Promise(resolve => signal!.addEventListener("abort", () => resolve({ data: "tardío" })));
    },
  }, attachments);
  await rpc.batch({ docId, ops: Array.from({ length: 5 }, (_, i) => ({
    op: "insert", node: { id: "f" + i, name: "Tarjeta", type: "frame", width: 100, height: 200 },
  })) });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  handle = createHttpHandler({ rpc, store, attachments, dist: dir, access: createAccessPolicy(port, null),
    fonts: { css: async () => ({reason:"offline" as const}), file: async () => null },
    onRead: report.beginRead, onRpc: report,
  });
  const call = (method: string, params: object, headers = {}, signal?: AbortSignal) =>
    fetch(`http://127.0.0.1:${port}/api/rpc`, { method: "POST", signal,
      headers: { "content-type": "application/json", "x-jav-client": "mcp", ...headers },
      body: JSON.stringify({ method, params: { docId, agent: "Prueba", ...params } }),
    }).then(r => r.json() as Promise<{ ok: boolean }>);
  for (const denied of [
    call("getNodes", {}, { origin: "https://otro.invalid" }),
    call("screenshot", { id: "no-existe" }),
    call("searchNodes", { query: "privado", page: "no-existe" }),
    call("getNodes", { ids: ["f0"] }, { "x-jav-client": "mcp-managed" }),
    call("getNodes", { ids: ["f0"], dataRead: { field: "no-existe" } }),
  ]) assert.equal((await denied).ok, false);
  assert.equal(events.length, 0);
  assert.ok((await call("searchNodes", { query: "Tarjeta" })).ok);
  assert.deepEqual(events.map(e => e.scan?.phase), ["start", "done"]);
  assert.deepEqual(events[0]!.frameIds, []);
  assert.deepEqual(events[1]!.frameIds, ["f0","f1","f2","f3","f4"]);
  assert.equal(events[0]!.scan!.id, events[1]!.scan!.id);
  assert.equal(events[1]!.reading, false);
  assert.doesNotMatch(JSON.stringify(events), /Tarjeta/);
  assert.equal(old.length, 1);
  assert.equal(old[0]!.scan, undefined);
  assert.ok((await call("searchNodes", { query: "ausente" })).ok);
  assert.deepEqual(events.at(-1)?.frameIds, []);
  assert.equal(events.at(-1)?.action, "Sin coincidencias");
  assert.ok((await call("getNodes", {})).ok);
  assert.equal(events.at(-1)?.frameTargets?.length, 5);
  assert.ok((await call("searchNodes", { chat: true, agent: "member", query: "Tarjeta", teamRef: "ignorado" }, { "x-jav-team-read": "turno-interno" })).ok);
  assert.deepEqual(seen, [[], ["f0","f1","f2","f3","f4"]]);
  assert.equal(events.length, 6);
  assert.equal((await call("screenshot", { id: "f0" })).ok, false);
  assert.equal(events.at(-1)?.scan?.phase, "error");
  assert.equal(events.at(-1)?.frameId, undefined);
  abort = true;
  const controller = new AbortController();
  const request = call("screenshot", { id: "f1" }, {}, controller.signal).catch(() => null);
  for (let i = 0; i < 200 && events.length < 9; i++) await delay(5);
  assert.equal(events.at(-1)?.scan?.phase, "start");
  controller.abort();
  await request;
  for (let i = 0; i < 200 && events.length < 10; i++) await delay(5);
  await delay(10);
  assert.equal(events.at(-1)?.scan?.phase, "cancelled");
  assert.equal(events.length, 10);
  assert.equal(new Set(events.map(e => e.scan!.id)).size, 5);
  assert.equal(old.length, 3);
});
