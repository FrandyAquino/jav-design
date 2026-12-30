// Comprobar los informes como conjunto. La tarea más larga solo se acredita si existe esa medición.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
const root=process.argv[2];
const read=async file=>JSON.parse(await readFile(join(root,file+'.json'),'utf8'));
async function checked(file){
  const r=await read(file);
  assert.ok(!r.failure&&!r.blocked.length&&!r.errors.length,file);
  for(const value of Object.values(r))assert.ok(!value?.error,file);
  return r;
}
function stats(values){
  const a=values.toSorted((a,b)=>a-b),n=a.length;
  assert.ok(n>=20&&values.every(t=>Number.isFinite(t)&&t>=0));
  return {n,median:(a[Math.floor((n-1)/2)]+a[Math.floor(n/2)])/2,p95:a[Math.ceil(n*.95)-1],max:a[n-1]};
}
const summary={};
const reader=await checked('reader-1');
const team=(await checked('team-1')).result;
assert.ok(reader.result.complete&&reader.focus&&reader.same.length===0&&team.S08.ok&&team.S11.ok&&team.S15.ok);
assert.deepEqual(reader.review,['polite: Revisando · ronda 1']);
assert.deepEqual(reader.approved,['polite: Completado · ronda 1']);
assert.ok(team.S11.labels.length===5&&team.S11.labels.every(l=>l.placement==='outside'));
assert.ok(team.S11.followed.length===5&&team.S11.followed.every(l=>l.focus));
summary.S08=stats(team.S08.toDomMs.ms);
summary.S11=stats(team.S11.toMarksMs.ms);
assert.ok(summary.S08.p95<100&&summary.S11.p95<100);
const burst=await checked('burst-1');
assert.equal(burst.samples.length,25);
for(const row of burst.samples){
  assert.ok(row.frames.length>0&&!row.frames.includes(null)&&row.frames.at(-1)===row.target);
  assert.ok(row.ends===25&&row.unique===25&&row.contiguous&&row.sameTickChanges===0);
}
const cycle=await read('lifecycle');
assert.ok(cycle.disjointBeforeNextFrame&&cycle.recovered&&cycle.disconnect&&cycle.expired);
summary.S13=stats(burst.samples.map(s=>s.ms));
assert.ok(summary.S13.p95<100);
const bridge=await checked('bridge-1');
assert.ok(bridge.shots.length===30&&bridge.shots.every(s=>s.paired&&s.match));
for(const dpr of [1,2]){
  const nested=await checked('nested-'+dpr),live=await checked('live-'+dpr);
  assert.ok(nested.result.complete&&nested.equal&&nested.flashes===1);
  for(const box of [nested.start,nested.scrolled,nested.small,nested.restored]){
    assert.ok(box.height>0&&box.rotated&&box.clipped&&box.marks>0&&box.visible===box.marks);
  }
  assert.ok(nested.restored.height===nested.start.height&&nested.restored.marks===5&&nested.scrolled.scroll===140);
  assert.ok(live.capture.match&&live.capture.static&&!live.capture.layout.collisions&&live.capture.layout.animated===12);
  assert.ok(live.reconnect.rejected&&live.reconnect.restored&&!live.reconnect.residual.length);
  assert.ok(!live.matrix.lost&&live.matrix.timings.length===60&&!live.matrix.pending);
  const latency={};
  for(const n of [1,5,12]){
    latency[n]=stats(live.matrix.timings.filter(s=>s.count===n).map(s=>s.ms));
    assert.ok(n===12?latency[n].p95<100:latency[n].p95<=40);
  }
  summary['S18-dpr'+dpr]=latency;
  const steady=(await checked('steady-'+dpr)).result;
  const shots=(await checked('capture-'+dpr)).result;
  const assets=await checked('assets-'+dpr);
  assert.ok(assets.result.dom&&assets.result.same&&assets.measurements.cancelled&&assets.measurements.blank);
  assert.equal(steady.pairs.length,30);
  assert.ok(Object.values(steady.checks).every(Boolean));
  assert.ok(shots.pairs.length===30&&shots.summary.repeat.max<100&&shots.summary.feedback.p95<100);
  for(const [key,ok] of Object.entries(shots.checks))if(key!=='reuse')assert.ok(ok,key);
  for(const [i,p] of steady.pairs.entries()){
    assert.ok(p.cold.image.rgba===p.repeat.image.rgba&&p.cold.image.rgba===shots.pairs[i].cold.image.rgba);
    assert.equal(p.repeat.timing.reused,true);
  }
  const dom=shots.canonical.find(s=>s.scale===dpr).dom;
  assert.equal(dom.scale,dpr);
  for(const diff of [dom.cold,dom.canonical])assert.ok(diff.mean<=.1&&diff.max<=8);
  summary['S09-dpr'+dpr]={steady:steady.summary,withScreenshot:shots.summary,dom};
  const overview=await checked('overview-'+dpr);
  assert.ok(overview.result.interactionAndCaptureParity&&overview.result.overviewTextPixelsEqual);
  assert.ok(Object.values(overview.visual).every(v=>v.maxDeltaCssPx<=1&&v.samePixels));
}
const scale=await checked('scale-1');
assert.equal(scale.samples.length,40);
const [normal,compact]=[false,true].map(mode=>{
  const rows=scale.samples.filter(s=>s.detail===mode);
  return {elements:stats(rows.map(r=>r.elements)),largestFrameGap:stats(rows.map(r=>r.maxFrameGap))};
});
const pan=stats(scale.result.pan.gaps);
assert.ok(scale.result.pan.before!==scale.result.pan.after&&pan.p95<=20);
assert.ok(compact.elements.median<=normal.elements.median*.5);
const exported=scale.samples.filter(s=>s.png);
assert.ok(exported.length===2&&exported[0].target===exported[1].target&&exported[0].png===exported[1].png);
summary.S16={normal,compact,pan,longTaskAPI:scale.samples.every(s=>s.longTaskAPI),longestTaskMeasured:false};
console.log(JSON.stringify(summary,null,2));
