/** Prueba local POSIX del cierre del servidor. Ningún cliente ni proveedor externo. */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { assertSafePorts } from "./scripts/safePorts.ts";
import { freePort, until } from "./scripts/benchmark/harness.ts";
import { blankDocument } from "./src/core/library/starter.ts";

assert.notEqual(process.platform, "win32");
const dir = await mkdtemp(join(tmpdir(), "jav-cli-stop-"));
const port = await freePort();
assertSafePorts({ server: port });
const base = "127.0.0.1:" + port;
const script = `#!${process.execPath}
process.on("SIGTERM", () => {});
process.stdin.resume();
require("node:fs").writeFileSync(${JSON.stringify(join(dir, "ready"))}, String(process.pid));
setTimeout(() => process.exit(0), 8000);`;
await writeFile(join(dir, "codex"), script, { mode: 0o700 });
await writeFile(join(dir, "doc.jav"), JSON.stringify(blankDocument("Prueba de cierre")));
const child = spawn(process.execPath, ["--import", "tsx", "src/server/main.ts"], {
  stdio: ["ignore", "pipe", "pipe"],
  env: { HOME: dir, TMPDIR: tmpdir(), PATH: dir, JAV_PORT: String(port), JAV_DOCS_DIR: dir,
    JAV_PRIVATE_DIR: join(dir, "private"), JAV_SPAWN: "0", JAV_WEB_IMPORT: "0", JAV_FONTS_OFFLINE: "1" },
});
const done = once(child, "close");
const deadline = setTimeout(() => child.kill("SIGKILL"), 20000);
let output = "";
child.stdout.on("data", chunk => output += chunk);
child.stderr.resume();
let ws;
try {
  await until(async () => output.includes("Jav Design en"), 12000);
  ws = new WebSocket("ws://" + base + "/ws", { origin: "http://" + base });
  await once(ws, "open");
  const statuses = [];
  ws.on("message", raw => {
    const m = JSON.parse(String(raw));
    if (m.type === "agent:queued" || m.type === "agent:started") statuses.push(m);
  });
  const first = { type: "agent:send", provider: "codex", role: "designer", prompt: "Prueba", review: 0, withSelection: false };
  ws.send(JSON.stringify({ ...first, ref: "fixture-1" }));
  const pid = await until(async () => Number(await readFile(join(dir, "ready"), "utf8")), 5000);
  const { threadId } = await until(async () => statuses.find(s => s.type === "agent:started"), 2000);
  ws.send(JSON.stringify({ ...first, threadId, prompt: "Después", ref: "fixture-2" }));
  await until(async () => statuses.some(s => s.type === "agent:queued"), 2000);
  const t = performance.now();
  child.kill("SIGTERM");
  const [code] = await done;
  const elapsedMs = performance.now() - t;
  const [thread] = JSON.parse(await readFile(join(dir, ".agents.json"), "utf8"));
  assert.equal(code, 0);
  assert.ok(elapsedMs < 5000);
  assert.equal(thread.status, "idle");
  assert.equal(thread.queuePaused, true);
  assert.equal(thread.queue[0].text, "Después");
  await sleep(25);
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  console.log(JSON.stringify({ code, elapsedMs, paused: thread.queuePaused, queueLength: thread.queue.length, childExited: true }));
} finally {
  clearTimeout(deadline);
  ws?.terminate();
  if (child.exitCode === null && !child.signalCode) child.kill("SIGTERM");
  await done;
  await rm(dir, { recursive: true, force: true });
}
