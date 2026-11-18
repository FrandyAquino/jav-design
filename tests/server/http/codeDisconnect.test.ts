import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createRpc } from "../../../src/server/api/rpc.ts";
import type { CodeRuntime } from "../../../src/server/code/types.ts";
import { createAccessPolicy } from "../../../src/server/http/access.ts";
import { createHttpHandler } from "../../../src/server/http/router.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

test("HTTP disconnect cancels code before commit and frees the next execution", { timeout: 10000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-code-disconnect-")), store = new DocStore(dir);
  let began!: () => void, abandon: (() => void) | undefined, aborted = false, blocking = true;
  const started = new Promise<void>(resolve => { began = resolve; });
  const runtime: CodeRuntime = {
    async start(_code, _size, signal) {
      if (!blocking) return { kind: "generator", nodes: [{ type: "rect", width: 10, height: 10 }], input: async () => { throw Error(); }, capture: async () => { throw Error(); }, stop: async () => {} };
      began();
      return new Promise((_resolve, reject) => {
        abandon = () => reject(new Error("cleanup"));
        signal.addEventListener("abort", () => { aborted = true; reject(new Error("cancelado")); }, { once: true });
      });
    },
    async dispose() { abandon?.(); },
  };
  let handle!: ReturnType<typeof createHttpHandler>;
  const server = createServer((req, res) => { void handle(req, res); });
  try {
    await store.init(); await store.activate(await store.create("Cancelación", "blank"));
    const attachments = new AttachmentStore(dir);
    const rpc = createRpc(store, { connected: () => false, request: async () => ({}) }, attachments, { codeRuntime: runtime });
    await rpc.batch({ ops: [{ op: "insert", node: { id: "frame", type: "frame", width: 100, height: 80, code: { kind: "generator", source: "export default ()=>[]" }, children: [{ id: "old", type: "rect" }] } }] });
    const activity = store.activity.length;
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    handle = createHttpHandler({ access: createAccessPolicy(port, null), rpc, store, attachments, fonts: { css: async () => ({ reason: "offline" as const }), file: async () => null }, dist: dir });
    const controller = new AbortController();
    const request = { method: "POST", headers: { "x-jav-client": "qa", "content-type": "application/json" }, body: JSON.stringify({ method: "runCode", params: { docId: store.active, id: "frame" } }) };
    const pending = fetch(`http://127.0.0.1:${port}/api/rpc`, { ...request, signal: controller.signal }).catch(() => null);
    await started; controller.abort(); await pending;
    for (let i = 0; i < 50 && !aborted; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(aborted, true, "request closure reaches the runtime cancellation signal");
    assert.equal(store.activity.length, activity);
    assert.equal((await store.get()).pages[0]!.children[0]!.children![0]!.id, "old");
    blocking = false; await new Promise(resolve => setImmediate(resolve));
    const next = await fetch(`http://127.0.0.1:${port}/api/rpc`, request);
    assert.equal((await next.json() as { ok: boolean }).ok, true);
  } finally {
    await runtime.dispose(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await store.flush(); await rm(dir, { recursive: true, force: true });
  }
});
