/** Node 24 con tsx, en copias desechables. Parámetros: ruta base [ruta candidata].
 * JSONL por ciclo. Trazas [operación, inicio relativo en ms, duración en ms, detalle].
 * Los intervalos se solapan (p. ej., flush incluye escrituras y sincronizaciones).
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const roots = process.argv.slice(2).map(p => resolve(p));
assert.ok(roots.length === 1 || roots.length === 2 && roots[0] !== roots[1]);
let start, trace;
const now = () => performance.now() - start;
function log(name, t, detail) { trace.push([name, t, now() - t, detail]); }
function lock(original, name) {
  return (key, fn) => {
    const t = now();
    return original(key, () => { log(name, t); return fn(); });
  };
}

// El reloj envuelve la huella real completa, incluida la serialización del documento.
globalThis.wave5Hash = (hash, doc) => {
  const t = now(), result = hash(doc);
  log("teamHash", t);
  return result;
};
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "./teamStorage.ts" && context.parentURL?.endsWith("/teamWorker.ts")) {
      return { shortCircuit: true, url: "wave5:" + new URL(specifier, context.parentURL).href };
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.startsWith("wave5:")) return next(url, context);
    return { shortCircuit: true, format: "module", source:
      `import {teamHash as hash} from ${JSON.stringify(url.slice(6))};
      export const teamHash = doc => globalThis.wave5Hash(hash, doc);` };
  },
});
const open = fs.open;
fs.open = async (path, ...args) => {
  const handle = await open(path, ...args);
  const sync = handle.sync.bind(handle);
  handle.sync = async () => {
    const t = now();
    await sync();
    log(path.includes("/.teams") ? "teamSync" : "docSync", t, path.endsWith(".tmp") ? "file" : "dir");
  };
  return handle;
};
syncBuiltinESMExports();

async function fixtureFor(root) {
  const dir = resolve(root, "tests/server/agents");
  const source = (await fs.readFile(resolve(dir, "teamRuntime.test.ts"), "utf8")).split("\ntest(")[0];
  assert.ok(source.includes("async cleanup") && source.includes("exclusive = createDocLocks()"));
  const path = resolve(dir, "wave5Fixture.ts");
  await fs.writeFile(path, source
    .replace("async function fixture(", "async function fixture(lock, ")
    .replace("exclusive = createDocLocks()", 'exclusive = lock(createDocLocks(), "documentLock")')
    + "\nexport { fixture, task, applyOps, locate };\n", {flag:"wx"});
  try { return await import(pathToFileURL(path)); }
  finally { await fs.unlink(path); }
}

function instrument(f, docId, other) {
  const worker = f.runtime.execution.worker;
  worker.writes = lock(worker.writes, "teamLock");
  const write = f.storage.write.bind(f.storage);
  f.storage.write = (...args) => {
    const t = now();
    f.storage.tail.then(() => log("storageQueue", t));
    return write(...args);
  };
  const save = f.storage.save.bind(f.storage);
  f.storage.save = async record => {
    const t = now(), intent = record.intent?.taskId, changed = record.checkpoint.nodes.size;
    await save(record);
    log(intent ? "intent" : "state", t, intent ?? changed);
  };
  const storeWrite = f.store.write.bind(f.store);
  f.store.write = async (id, ...args) => {
    const t = now();
    await storeWrite(id, ...args);
    log(id === docId ? "targetWrite" : "otherWrite", t);
  };
  const flush = f.store.flush.bind(f.store);
  let queued = false;
  f.store.flush = async () => {
    if (other && !queued) {
      queued = true;
      await f.store.rename(other, "Pendiente", "Tú");
      assert.equal(f.store.saveStatus(other), "pending");
    }
    const t = now(), revision = f.store.headRevision(docId);
    await flush();
    assert.equal(f.store.saveStatus(docId), "saved");
    log("flush", t, revision);
  };
  f.store.on("committed", event => {
    if (event.docId === docId) log("commit", now(), f.store.headRevision(docId));
  });
}

async function cycle({fixture, task, applyOps, locate}, workers, pending) {
  const ids = [..."abcde"].slice(0, workers);
  start = performance.now();
  trace = [];
  const f = await fixture(lock);
  try {
    const {docId} = f.target;
    if (workers > 1) {
      const ops = ids.slice(2).map(id => ({op:"insert",parent:"f",node:{id,type:"frame",children:[]}}));
      await f.store.commit(docId, applyOps(await f.store.get(docId), ops).doc,
        {agent:"Tú",summary:"Preparar secciones",nodeIds:ids});
    }
    const other = pending && await f.store.create("Otro");
    await f.store.flush();
    instrument(f, docId, other);
    const original = f.runner.reply;
    // Si sync tarda más que el proveedor simulado, los cinco turnos podrían no solaparse.
    let entered = 0;
    const barrier = Promise.withResolvers();
    f.runner.reply = async (prompt, thread) => {
      if (prompt.includes("Actúas como coordinador.")) return {tasks:ids.map(id => task(id,id)),decisions:[]};
      if (prompt.includes("Actúas como revisor/")) return {approved:true,summary:"Revisado",corrections:[],
        checks:ids.map(taskId => ({taskId,criterion:"Texto integrado",passed:true,evidence:"Confirmado"}))};
      if (++entered === workers) barrier.resolve();
      await barrier.promise;
      const result = await original(prompt, thread); // Espera sintética de 20 ms, igual que teams.mjs.
      log("result", now(), result.summary);
      return result;
    };
    start = performance.now();
    trace = [];
    const launch = await f.runtime.launch({objective:"Nombrar secciones",target:f.target,
      options:{providers:["codex"],maxWorkers:workers,maxRounds:1,maxRetries:0,timeoutMs:10000}});
    const end = await f.runtime.settled(launch.id);
    assert.equal(end.phase, "completed", end.error);
    assert.equal(f.runner.overlaps, workers);
    const rows = trace.slice(), events = name => rows.filter(e => e[0] === name);
    const commits = events("commit").map(e => e[3]), flushes = events("flush");
    assert.equal(new Set(commits).size, workers);
    assert.equal(commits.length, workers);
    assert.deepEqual(flushes.map(e => e[3]), commits);
    for (const name of ["teamLock","targetWrite","result"]) assert.equal(events(name).length, workers);
    assert.equal(events("teamHash").length, 2 * workers);
    assert.equal(events("otherWrite").length, Number(pending));
    assert.ok(events("documentLock").length >= workers);
    assert.ok(events("teamSync").length && events("docSync").length);
    const saved = await f.storage.load();
    assert.equal(saved.length, 1);
    assert.ok(!saved[0].intent);
    assert.deepEqual([...saved[0].checkpoint.nodes.keys()].sort(), ids);
    const read = async id => JSON.parse(await fs.readFile(resolve(f.dir, id + ".jav"), "utf8"));
    const disk = await read(docId);
    for (const id of ids) assert.equal(locate(disk,id).node.name, "Hecho " + id);
    if (other) assert.equal((await read(other)).name, "Pendiente");
    const last = events("result").at(-1)[1], finish = e => e[1] + e[2];
    let checkpoint;
    for (const [i, commit] of events("commit").entries()) {
      const previous = checkpoint ? finish(checkpoint) : 0;
      assert.ok(events("intent").some(e => e[1] >= previous && finish(e) <= commit[1]));
      checkpoint = events("state").find(e => e[3] === i + 1);
      assert.ok(commit[1] <= flushes[i][1] && finish(flushes[i]) <= checkpoint[1]);
    }
    return {workers,pending,overlap:f.runner.overlaps,documentMs:finish(flushes.at(-1))-last,
      checkpointMs:finish(checkpoint)-last,trace:rows};
  } finally { await f.cleanup(); }
}

try {
  const variants = [];
  for (const root of roots) variants.push(await fixtureFor(root));
  const cases = [[1,false],[5,false],[1,true],[5,true]];
  for (let i = -2; i < 30; i++) {
    for (const [workers,pending] of (i % 2 ? cases.toReversed() : cases)) {
      for (const index of (i % 2 ? [...variants.keys()].reverse() : variants.keys())) {
        const result = await cycle(variants[index], workers, pending);
        console.log(JSON.stringify({version:index ? "candidate" : "base",cycle:i,...result}));
      }
    }
  }
} finally {
  fs.open = open;
  syncBuiltinESMExports();
  hooks.deregister();
  delete globalThis.wave5Hash;
}
