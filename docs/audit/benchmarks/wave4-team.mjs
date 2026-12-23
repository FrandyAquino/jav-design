/** Variante con barrera de teams.mjs. Solo en la raíz de una copia desechable. */
import assert from "node:assert/strict";
import { readFile, writeFile, unlink } from "node:fs/promises";
import { framePresenceModel } from "./src/editor/features/teams/teamModel.ts";
import { applyOps } from "./src/core/operations/ops.ts";

const version = process.argv[2];
assert.ok(["base","candidate"].includes(version));
const dir = "./tests/server/agents/";
const source = (await readFile(dir + "teamRuntime.test.ts", "utf8")).split("\ntest(")[0];
assert.ok(source.includes("async function fixture(") && source.includes("async cleanup"));
const fixturePath = dir + "wave4Fixture.ts";
await writeFile(fixturePath, source + "\nexport {fixture,task};\n", {flag:"wx"});
try {
  const { fixture, task } = await import(fixturePath);
  const ids = [..."abcde"], trace = [];
  const start = performance.now();
  let snapshot, together;
  const f = await fixture((team, presence) => {
    const at = performance.now() - start;
    if (!snapshot) return;
    const marks = framePresenceModel(presence,{[team.id]:team},{},{},team.target.docId,team.target.pageId,Date.now(),snapshot);
    if (!together && presence.length === 5) together = { team, presence, marks };
    trace.push({ms:at, phase:team.phase, members:presence.map(p => ({
      participant:p.participantId, task:p.taskId, scope:p.scopeRoots, activity:p.activity, commit:p.commit,
    })), frames:marks.map(m => m.frameId), animated:marks.filter(m => m.reading).length });
  });
  try {
    const {docId} = f.target;
    snapshot = applyOps(await f.store.get(docId), ids.slice(2).map(id => ({
      op:"insert",parent:"f",node:{id,type:"frame",children:[]},
    }))).doc;
    await f.store.commit(docId,snapshot,{agent:"Tú",summary:"Preparar secciones",nodeIds:ids});
    const revisions = [];
    f.store.on("committed", event => {
      snapshot = event.next;
      revisions.push(f.store.headRevision(docId));
    });
    let release, entered = 0;
    const barrier = new Promise(resolve => {release = resolve;});
    f.runner.reply = async (prompt, thread) => {
      if (prompt.includes("Actúas como coordinador.")) return {tasks:ids.map(id=>task(id,id)),decisions:[]};
      if (prompt.includes("Actúas como revisor/")) return {approved:true,summary:"Revisado",corrections:[],
        checks:ids.map(taskId=>({taskId,criterion:"Texto integrado",passed:true,evidence:"Confirmado"}))};
      const id = f.runtime.status(thread.team.id).participants.find(p=>p.id===thread.team.participantId).taskId;
      if (++entered === 5) release();
      await barrier;
      return {status:"result",summary:id,evidence:["Texto integrado"],ops:[{op:"update",id,props:{name:"Hecho " + id}}]};
    };
    const launch = await f.runtime.launch({objective:"Nombrar secciones",target:f.target,
      options:{providers:["codex"],maxWorkers:5,maxRounds:1,maxRetries:0,timeoutMs:10000}});
    const end = await f.runtime.settled(launch.id);
    assert.equal(end.phase,"completed");
    assert.equal(f.runner.overlaps,5);
    assert.equal(revisions.length,5);
    const frames = together.marks.map(m=>m.frameId).sort();
    assert.deepEqual(frames,version === "base" ? ids.map(()=>"f") : ids);
    const animated = together.marks.filter(m=>m.reading).length;
    assert.equal(animated,version === "base" ? 5 : 0);
    const confirmed = [...new Set(trace.flatMap(e=>e.members.flatMap(m=>m.commit ? [m.commit.revision] : [])))];
    assert.deepEqual(confirmed,version==="base" ? [] : revisions);
    const samples = [];
    const wire = JSON.stringify({team:together.team,presence:together.presence});
    for (let i=-5;i<30;i++) {
      const t = performance.now();
      const {team,presence} = JSON.parse(wire);
      const marks = framePresenceModel(presence,{[team.id]:team},{},{},team.target.docId,team.target.pageId,Date.now(),snapshot);
      const ms = performance.now() - t;
      assert.deepEqual(marks.map(m=>m.frameId).sort(),frames);
      if (i>=0) samples.push(ms);
    }
    const sorted = samples.toSorted((a,b)=>a-b);
    console.log(JSON.stringify({version,overlap:f.runner.overlaps,frames,animated,revisions,confirmed,
      parseAndProjectMs:{n:30,p50:sorted[14],p95:sorted[28],max:sorted[29],samples},trace}));
  } finally { await f.cleanup(); }
} finally { await unlink(fixturePath); }
