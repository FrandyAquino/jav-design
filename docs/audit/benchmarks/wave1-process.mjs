/** Copiar a la raíz de la copia desechable y ejecutar con node --import tsx wave1-process.mjs. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { blankDocument } from "./src/core/library/starter.ts";
import { TeamLaunchSchema } from "./src/core/agents/team.ts";
import { TeamStorage, emptyTeamCheckpoint } from "./src/server/agents/teamStorage.ts";
import { freePort } from "./scripts/benchmark/harness.ts";
import { assertSafePorts } from "./scripts/safePorts.ts";

const mode = process.argv[2];
const data = process.env.JAV_DOCS_DIR;
if (mode) {
  assert.equal(process.env.WAVE_TEST, "1");
  assert.ok(data.startsWith(join(tmpdir(), "jav-wave1-server-")));
  const { DocStore } = await import("./src/server/storage/documents.ts");
  const { AgentRunner } = await import("./src/server/agents/runner.ts");
  const record = event => appendFile(join(data, "results"), event + "\n");
  const publish = DocStore.prototype.publishDoc;
  const save = AgentRunner.prototype.save;
  const fail = mode === "chat-first" || mode === "doc-first";
  DocStore.prototype.publishDoc = async function(id, ...args) {
    if (id === "a" && fail) {
      if (mode === "chat-first") await wait(120);
      await record("documento");
      throw new Error("fallo de documento inducido");
    }
    return publish.call(this, id, ...args);
  };
  AgentRunner.prototype.save = async function() {
    if (!fail) return save.call(this);
    if (mode === "doc-first") await wait(200);
    await record("chat");
    throw new Error("fallo de chat inducido");
  };
  AgentRunner.prototype.sendTeam = async () => {
    await record("relanzado");
    throw new Error("El reinicio no debe ejecutar encargos");
  };
  await import("./src/server/main.ts");
} else {
  for (const name of ["ok", "chat-first", "doc-first", "reload"]) {
    const dir = await mkdtemp(join(tmpdir(), "jav-wave1-server-"));
    const docs = join(dir, "docs");
    try {
      await mkdir(docs);
      for (const id of ["a", "b"]) await writeFile(join(docs, id + ".jav"), JSON.stringify(blankDocument(id)));
      let invalid, original;
      const valid = [];
      if (name === "reload") {
        const teams = new TeamStorage(join(docs, ".teams"));
        await teams.init();
        for (let i = 0; i < 3; i++) {
          const state = {
            ...TeamLaunchSchema.parse({ objective: "Reinicio", target: { docId: "a", pageId: "p", frameId: "f" }, options: { providers: ["codex"] } }),
            id: "team-" + String(i).repeat(36), phase: "working", generation: 1, round: 1,
            participants: [{ id: "member-" + randomUUID(), name: "Agente" + i, role: "coordinator", provider: "codex", color: 0, activity: "reading" }],
            tasks: [], decisions: [], messages: [{ id: 1, kind: "result", text: "ok", at: "fixture", from: "fixture" }],
            usage: { inputTokens: 0, outputTokens: 0, costKnown: false, costUsd: 0 },
            checkpoint: { changed: 0, reverted: false }, createdAt: "fixture", updatedAt: "fixture"
          };
          await teams.save({ state, checkpoint: emptyTeamCheckpoint(), threadIds: [], elapsedMs: 1 });
          const file = join(teams.dir, state.id + ".json");
          if (i !== 1) valid.push(file);
          else {
            invalid = file;
            const fixture = JSON.parse(await readFile(file, "utf8"));
            fixture.state.messages[0].text = " ";
            fixture.intent = { taskId: "pendiente", before: "a".repeat(64), after: "b".repeat(64), checkpoint: fixture.checkpoint };
            original = JSON.stringify(fixture);
            await writeFile(file, original);
          }
        }
      }
      for (let attempt = 0; attempt < (name === "reload" ? 2 : 1); attempt++) {
        const port = await freePort();
        assertSafePorts({ server: port });
        const child = spawn(process.execPath, ["--import", "tsx", process.argv[1], name], {
          env: { HOME: dir, PATH: "/usr/bin:/bin", TMPDIR: tmpdir(), JAV_PORT: String(port),
            JAV_DOCS_DIR: docs, JAV_PRIVATE_DIR: join(dir, "private"), JAV_SPAWN: "0",
            JAV_WEB_IMPORT: "0", JAV_FONTS_OFFLINE: "1", WAVE_TEST: "1" },
          stdio: ["ignore", "pipe", "pipe"]
        });
        let stdout = "", stderr = "";
        child.stdout.on("data", d => stdout += d);
        child.stderr.on("data", d => stderr += d);
        const done = once(child, "close");
        const timeout = setTimeout(() => child.kill("SIGKILL"), 30000);
        try {
          while (!stdout.includes("Jav Design en") && child.exitCode === null && !child.signalCode) await wait(20);
          const up = stdout.includes("Jav Design en");
          if (up && name !== "reload") {
            for (const id of ["a", "b"]) {
              const res = await fetch("http://127.0.0.1:" + port + "/api/rpc", {
                method: "POST", headers: { "x-jav-client": "test", "content-type": "application/json" },
                body: JSON.stringify({ method: "batch", params: { docId: id, ops: [{ op: "insert", node: { type: "rect", id: "prueba", width: 8, height: 8 } }] } })
              });
              assert.equal((await res.json()).ok, true);
            }
          }
          if (up) child.kill("SIGTERM");
          const [exit, signal] = await done;
          const events = (await readFile(join(docs, "results"), "utf8").catch(() => "")).trim().split("\n").filter(Boolean);
          const documents = await Promise.all(["a", "b"].map(async id =>
            JSON.parse(await readFile(join(docs, id + ".jav"), "utf8")).pages[0].children.some(n => n.id === "prueba")));
          const phases = await Promise.all(valid.map(async path => JSON.parse(await readFile(path, "utf8")).state.phase));
          console.log(JSON.stringify({ name, attempt, up, exit, signal, events, documents, phases,
            originalIntact: invalid ? original === await readFile(invalid, "utf8") : undefined,
            diagnostic: !!stderr.trim(), mentionsInvalidId: stderr.includes("team-" + "1".repeat(36)) }));
        } finally {
          clearTimeout(timeout);
          if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
          await done;
        }
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
