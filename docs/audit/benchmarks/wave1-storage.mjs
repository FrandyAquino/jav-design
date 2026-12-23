/** Desde una copia de prueba con tsx. Las rutas son dos árboles completos de la misma versión de Node. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

async function modules(path) {
  const from = relative => import(pathToFileURL(resolve(path, "src", relative)).href);
  const { DocStore } = await from("server/storage/documents.ts");
  const { TeamStorage, emptyTeamCheckpoint } = await from("server/agents/teamStorage.ts");
  const { TeamLaunchSchema } = await from("core/agents/team.ts");
  const { blankDocument } = await from("core/library/starter.ts");
  return { DocStore, TeamStorage, emptyTeamCheckpoint, TeamLaunchSchema, blankDocument };
}

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const quantile = p => sorted[Math.ceil(sorted.length * p) - 1];
  return { n: sorted.length, p50: quantile(0.5), p95: quantile(0.95), worst: sorted.at(-1), samples };
}

async function run({ DocStore, TeamStorage, emptyTeamCheckpoint, TeamLaunchSchema, blankDocument }, base) {
  const dir = await mkdtemp(join(tmpdir(), "jav-wave1-"));
  const store = new DocStore(dir);
  const storage = new TeamStorage(join(dir, ".teams"));
  await writeFile(join(dir, "a.jav"), JSON.stringify(blankDocument("A")));
  await writeFile(join(dir, "b.jav"), JSON.stringify(blankDocument("B")));
  await store.init();
  await storage.init();
  const elapsed = [], saves = [];
  const records = Array.from({ length: 20 }, (_, i) => ({
    state: {
      ...TeamLaunchSchema.parse({ objective: "Probar guardado", target: { docId: "a", pageId: "page", frameId: "frame" }, options: { providers: ["codex"] } }),
      id: "team-" + randomUUID(), phase: "completed", generation: 1, round: 1,
      participants: [{ id: "member-" + randomUUID(), name: "Agente" + i, role: "reviewer", provider: "codex", color: 0, activity: "idle" }],
      tasks: [], decisions: [], messages: [], usage: { inputTokens: 0, outputTokens: 0, costKnown: false, costUsd: 0 },
      checkpoint: { changed: 0, reverted: false }, createdAt: "fixture", updatedAt: "fixture"
    },
    checkpoint: emptyTeamCheckpoint(), threadIds: [], elapsedMs: 1
  }));
  return {
    async cycle(i) {
      for (const id of ["a", "b"]) await store.rename(id, id + i, "Prueba");
      const start = performance.now();
      await store.flush();
      if (i >= 0) elapsed.push(performance.now() - start);
      if (i >= 0 && i < 20) {
        const startSave = performance.now();
        await storage.save(records[i]);
        saves.push(performance.now() - startSave);
      }
    },
    async finish() {
      assert.equal((await storage.load()).length, 20);
      let restored = 0;
      for (let i = 0; i < 30; i++) {
        const tmp = await mkdtemp(join(tmpdir(), "jav-collision-"));
        try {
          const fresh = new DocStore(tmp);
          const a = join(tmp, "a.jav"), b = join(tmp, "b.jav");
          await writeFile(a, JSON.stringify(blankDocument("A")));
          await writeFile(b, JSON.stringify(blankDocument("B")));
          await fresh.init();
          await fresh.rename("a", "Local", "Prueba");
          await fresh.rename("b", "Última " + i, "Prueba");
          const publish = fresh.history.publish.bind(fresh.history);
          let attempts = 0, external;
          // Simular a un escritor ajeno en ambas oportunidades de publicación de A.
          fresh.history.publish = async (id, ...args) => {
            if (id === "a") {
              external = JSON.stringify(blankDocument("Externa " + (++attempts)));
              await writeFile(a, external);
            }
            return publish(id, ...args);
          };
          await assert.rejects(fresh.flush());
          assert.equal(attempts, 2);
          assert.equal(await readFile(a, "utf8"), external);
          assert.equal(fresh.saveStatus("a"), "failed");
          const reopened = new DocStore(tmp);
          await reopened.init();
          if ((await reopened.get("b")).name === "Última " + i) restored++;
          await reopened.flush();
        } finally {
          await rm(tmp, { recursive: true, force: true });
        }
      }
      return { base, flushMs: stats(elapsed), saveMs: stats(saves), bRestored: restored, externalIntact: 30 };
    },
    cleanup: () => rm(dir, { recursive: true, force: true })
  };
}
assert.equal(process.argv.length, 4, "Se requieren las rutas de la base y del candidato");
const pair = [];
try {
  for (const path of process.argv.slice(2)) pair.push(await run(await modules(path), !pair.length));
  // Descartar cinco calentamientos, alternar el orden por pareja.
  for (let i = -5; i < 60; i++) for (const test of (i % 2 ? [...pair].reverse() : pair)) await test.cycle(i);
  const results = [];
  for (const test of pair) results.push(await test.finish());
  console.log(JSON.stringify(results));
} finally {
  for (const test of pair) await test.cleanup();
}
