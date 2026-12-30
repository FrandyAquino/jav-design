// Verificación sin navegador. Separar la serie sin instrumentar de las sondas que cuentan accesos.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

const read = async name => {
  const data = JSON.parse(await readFile(join(process.argv[2], name+'.json'), 'utf8'));
  assert.ok(data.firefox && !data.failure && !data.errors.length && !data.blocked.length);
  const {before,after} = data.result.pan;
  assert.equal(before,'translate(64px, 64px) scale(1)');
  assert.equal(after,'translate(64px, -356px) scale(1)');
  assert.deepEqual(data.samples.map(row=>row.detail),[false,true]);
  for (const row of data.samples) {
    assert.equal(row.target,'f1860');
    assert.equal(row.roots,3040);
    assert.equal(row.elements,row.detail ? 6080 : 30400);
  }
  return data;
};

function stats(values) {
  const a = values.toSorted((x,y)=>x-y);
  const n = a.length;
  assert.ok(n>=20 && a.every(Number.isFinite));
  return {n,median:(a[Math.floor((n-1)/2)]+a[Math.floor(n/2)])/2,p95:a[Math.ceil(.95*n)-1],max:a.at(-1)};
}

const summary = {};
for (const version of ['old','new']) {
  const runs = [];
  for (let i=1;i<=4;i++) {
    const data = await read(version+i);
    assert.equal(data.mode,'scale');
    assert.ok(data.result.pan.gaps.every(g=>g>0));
    runs.push(stats(data.result.pan.gaps));
  }
  const probe = await read(version+'-probe');
  assert.equal(probe.mode,'gesture');
  const events = probe.result.events;
  assert.equal(events.length,60);
  for (const [i,event] of events.entries()) {
    assert.equal(event.transform,`translate(64px, ${64-7*(i+1)}px) scale(1)`);
    assert.ok(event.mounted>0 && event.mapGets>0 && event.setHas>0);
  }
  const counters = Object.fromEntries(['mapGets','setHas','transformMs','deliveryMs','nextCallbackMs'].map(k=>[k,stats(events.map(e=>e[k]))]));
  summary[version] = {runs,counters,mounted: events.map(e=>e.mounted)};
}
assert.deepEqual(summary.new.mounted,summary.old.mounted);
const fewerLookups = ['mapGets','setHas'].every(k=>summary.new.counters[k].p95 < summary.old.counters[k].p95);
const firstGesturePass = summary.new.runs.every(s=>s.p95<=20);
console.log(JSON.stringify({...summary,fewerLookups,firstGesturePass},null,2));
if (!fewerLookups || !firstGesturePass) process.exitCode=1;
