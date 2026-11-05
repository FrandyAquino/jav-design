import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { WebSocket } from "ws";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { applyDocumentDelta } from "../../../src/core/operations/documentDelta.ts";

test("transport rejects foreign origins, binds capture replies to their editor and cleans up disconnects", { timeout: 15_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "jav-transport-"));
  const doc = blankDocument("Transport");
  doc.pages[0]!.children = [{ id: "frame", type: "frame", width: 100, height: 100,
    children: [{ id: "image", type: "image", src: `data:image/png;base64,${"A".repeat(100_000)}` }] }];
  await writeFile(join(dir, "test.jav"), JSON.stringify(doc));
  const probe = createServer();
  await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((r) => probe.close(() => r()));
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["--import", "tsx", "src/server/main.ts"], {
    cwd: resolve(import.meta.dirname, "../../.."), env: { ...process.env, JAV_PORT: String(port), JAV_DOCS_DIR: dir, JAV_PRIVATE_DIR: join(dir, ".private") }, stdio: "ignore",
  });
  const sockets: WebSocket[] = [];
  t.after(async () => {
    sockets.forEach((ws) => ws.terminate());
    const exit = once(child, "exit");
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
    await exit;
    clearTimeout(timer);
    await rm(dir, { recursive: true, force: true });
  });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${url}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(50);
  }
  const conflict = spawn(process.execPath, ["--import", "tsx", "src/server/main.ts"], {
    cwd: resolve(import.meta.dirname, "../../.."), env: { ...process.env, JAV_PORT: String(port), JAV_DOCS_DIR: dir, JAV_PRIVATE_DIR: join(dir, ".private") }, stdio: ["ignore", "ignore", "pipe"],
  });
  let conflictError = "";
  conflict.stderr.on("data", (data) => conflictError += String(data));
  const conflictTimer = setTimeout(() => conflict.kill("SIGKILL"), 3000);
  const [conflictCode] = await once(conflict, "exit");
  clearTimeout(conflictTimer);
  assert.equal(conflictCode, 1);
  assert.match(conflictError, /ya está en uso/);
  assert.doesNotMatch(conflictError, /Unhandled 'error'/);
  const foreignHostStatus = await new Promise<number | undefined>((resolve, reject) => {
    get(`${url}/api/health`, { headers: { host: `evil.invalid:${port}` } }, (res) => { res.resume(); resolve(res.statusCode); }).on("error", reject);
  });
  assert.equal(foreignHostStatus, 421);
  const call = (method: string, params = {}, headers = {}) => fetch(`${url}/api/rpc`, {
    method: "POST", headers: { "content-type": "application/json", "x-jav-client": "test", ...headers },
    body: JSON.stringify({ method, params }), signal: AbortSignal.timeout(5000),
  });
  assert.equal((await call("health", {}, { origin: "https://evil.invalid" })).status, 403);
  const foreign = new WebSocket(`${url}/ws`, { origin: "https://evil.invalid" });
  sockets.push(foreign);
  assert.equal((await once(foreign, "close"))[0], 1008);
  const connect = async () => {
    const ws = new WebSocket(`${url}/ws`, { origin: url });
    sockets.push(ws);
    const messages: Record<string, any>[] = [];
    ws.on("message", (data) => messages.push(JSON.parse(String(data))));
    await once(ws, "open");
    return { ws, messages };
  };
  const first = await connect();
  const target = await connect();
  const response = call("screenshot", { id: "frame" }).then((r) => r.json());
  for (let i = 0; i < 100 && !target.messages.some((m) => m.type === "screenshot"); i++) await sleep(10);
  const request = target.messages.find((m) => m.type === "screenshot");
  assert.ok(request);
  first.ws.send(JSON.stringify({ type: "result", reqId: request.reqId, ok: true, data: "forged" }));
  // Process the forged message before the target disconnects.
  await sleep(30);
  target.ws.close();
  const result = await response;
  assert.equal(result.ok, false);
  assert.match(result.error, /desconectó/);
  assert.equal((await call("health").then((r) => r.json())).ok, true);
  first.ws.send("null");
  for (let i = 0; i < 100 && !first.messages.some((m) => m.type === "error"); i++) await sleep(10);
  assert.ok(first.messages.some((m) => m.type === "error"));
  assert.equal(child.exitCode, null, "malformed messages must not crash the server");

  const modern = await connect();
  modern.ws.send(JSON.stringify({ type: "doc:subscribe", protocol: 1 }));
  const waitMessage = async (messages: Record<string, any>[], predicate: (m: Record<string, any>) => boolean) => {
    for (let i = 0; i < 200; i++) {
      const message = messages.find(predicate);
      if (message) return message;
      await sleep(10);
    }
    assert.fail("document message timeout");
  };
  const initial = await waitMessage(modern.messages, (m) => m.type === "doc");
  const mutation = await call("batch", { ops: [{ op: "update", id: "frame", props: { x: 50 } }] }).then((r) => r.json());
  assert.equal(mutation.ok, true);
  const patch = await waitMessage(modern.messages, (m) => m.type === "doc:delta");
  assert.equal(patch.baseRevision, initial.revision);
  assert.doesNotMatch(JSON.stringify(patch), /data:image/);
  assert.ok(JSON.stringify(patch).length < 1000);
  const model = applyDocumentDelta(initial.doc, patch.delta);
  assert.equal(model.pages[0]!.children[0]!.x, 50);
  const legacy = await waitMessage(first.messages, (m) => m.type === "doc" && m.doc.pages[0]!.children[0]?.x === 50);
  assert.deepEqual(model, legacy.doc, "legacy and incremental editors converge");
  modern.ws.send(JSON.stringify({ type: "undo" }));
  const undone = await waitMessage(modern.messages, (m) => m.type === "doc:delta" && m.baseRevision === patch.revision);
  const original = applyDocumentDelta(model, undone.delta);
  assert.equal(original.pages[0]!.children[0]!.x, undefined);
  modern.ws.send(JSON.stringify({ type: "redo" }));
  const redone = await waitMessage(modern.messages, (m) => m.type === "doc:delta" && m.baseRevision === undone.revision);
  assert.deepEqual(applyDocumentDelta(original, redone.delta), model);
  modern.ws.send(JSON.stringify({ type: "doc:resync" }));
  const snapshot = await waitMessage(modern.messages, (m) => m.type === "doc" && m.revision === redone.revision);
  assert.deepEqual(snapshot.doc, model);
  const reconnected = await connect();
  reconnected.ws.send(JSON.stringify({ type: "doc:subscribe", protocol: 1 }));
  const fresh = await waitMessage(reconnected.messages, (m) => m.type === "doc");
  assert.deepEqual(fresh.doc, model);
  const created = await call("createDocument", { name: "Second", template: "blank" }).then((r) => r.json());
  const switched = await waitMessage(modern.messages, (m) => m.type === "doc" && m.id === created.result.id);
  assert.deepEqual(switched.doc.pages[0]!.children, []);
  await call("openDocument", { id: "test" });
  const reopened = await waitMessage(modern.messages, (m) => m.type === "doc" && m.id === "test" && m.revision > switched.revision);
  assert.deepEqual(reopened.doc, model);
});
