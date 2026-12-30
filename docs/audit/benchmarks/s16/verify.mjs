// Recalcular a partir de los intervalos conservados. No iniciar ningún navegador.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {extract,summarize,validateSample} from './trace.mjs';

const read=async name=>JSON.parse(await readFile(join(process.argv[2],name+'.json'),'utf8'));
const dense=process.argv.includes('--dense-map');
function checkMap(info,dpr){
  assert.ok(info.visible&&info.kind==='canvas'&&info.roots===5000);
  assert.deepEqual([info.width,info.height],info.css.map(n=>Math.round(n*dpr)));
  assert.ok(info.ink>0&&info.ink<=info.width*info.height);
}
const report=await read('tasks');
assert.equal(report.engine,'Firefox');
assert.ok(report.complete&&report.pairs===20);
const summary=summarize(report.samples,20);
assert.deepEqual(summary,report.summary);
assert.ok(summary.pass);
const first=report.samples[0];
for(const patch of [{elements:1},{rowCount:1},{controls:[]},{maxMs:0},{begin:first.endMark},
  {tasks:first.tasks.map(t=>({...t,kind:'LongIdleTask'}))}]){
  assert.throws(()=>validateSample({...first,...patch}));
}
// Comprobar también el lector del perfil contra una segunda pestaña y un proceso padre.
const fixture=()=>{
  const mark=(name,ms)=>[0,ms,0,{type:'UserTiming',entryType:'mark',innerWindowID:9,name:'qa-'+name}];
  const run=(start,end)=>[1,start,end,{type:'MainThreadLongTask'}];
  const data=[mark('begin',2),run(10,100),mark('end',140),mark('control-80',170),run(169,249),mark('control-140',310),run(310,450)];
  const thread={name:'GeckoMain',processType:'tab',pid:1,stringTable:['UserTiming','LongTask'],markers:{schema:{name:0,startTime:1,endTime:2,data:3},data}};
  return {threads:[{...thread,processType:'default'}],processes:[
    {pages:[{url:'qa',innerWindowID:9}],threads:[thread]},
    {pages:[{url:'otra',innerWindowID:1}],threads:[{...thread,markers:{...thread.markers,data:[run(1,900)]}}]},
  ]};
};
const parse=p=>extract(p,'qa','qa',[80,140]);
assert.equal(parse(fixture()).maxMs,90);
const wrong=fixture();
wrong.processes[0].pages[0].innerWindowID=8;
assert.throws(()=>parse(wrong));
const duplicate=fixture();
duplicate.processes.push(duplicate.processes[0]);
assert.throws(()=>parse(duplicate));
const truncated=fixture();
truncated.processes[0].threads[0].markers.data.pop();
assert.throws(()=>parse(truncated));

const scale=await read('firefox-scale-1');
assert.ok(scale.firefox===report.version&&!scale.failure&&!scale.errors.length&&!scale.blocked.length);
const pan=scale.result.pan;
function times(values){
  const a=values.toSorted((x,y)=>x-y);
  assert.ok(a.length>=20&&a.every(t=>Number.isFinite(t)&&t>0));
  return {n:a.length,median:(a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2,
    p95:a[Math.ceil(.95*a.length)-1],max:a.at(-1)};
}
async function gestures(file,engine,diagnostic=false,baseline=false){
  const data=await read(file);
  assert.ok(data[engine]&&!data.failure&&!data.errors.length&&!data.blocked.length);
  assert.equal(data.result.diagnostic,diagnostic);
  if(dense){
    if(baseline)assert.deepEqual(data.result.map,{visible:true,roots:5000,kind:'svg'});
    else checkMap(data.result.map,1);
  }
  assert.equal(data.samples.length,20);
  const pos=['translate(64px, 64px) scale(1)','translate(64px, -356px) scale(1)'];
  for(const [i,row] of data.samples.entries()){
    assert.equal(row.i,i);
    assert.equal(row.before,pos[i%2]);
    assert.equal(row.after,pos[1-i%2]);
    assert.equal(row.hidden,diagnostic&&[1,2].includes(Math.floor(i/2)%4));
    assert.equal(times(row.gaps).p95,row.p95);
  }
  const duration=hidden=>times(data.samples.filter(s=>s.hidden===hidden).flatMap(s=>s.gaps));
  return diagnostic?{shown:duration(false),hidden:duration(true)}:duration(false);
}
assert.notEqual(pan.before,pan.after);
const frames=pan.gaps.toSorted((a,b)=>a-b);
assert.ok(frames.length>=20&&frames.every(n=>Number.isFinite(n)&&n>0));
const p95=frames[Math.ceil(frames.length*.95)-1];
const captures=scale.samples.filter(s=>s.png);
assert.ok(captures.length===2&&captures[0].target===captures[1].target);
// Los bytes de metadatos de PNG pueden variar entre procesos. Exigir seis decodificaciones RGBA.
const images=await read('firefox-exports-1');
assert.ok(images.result.equal&&!images.failure&&!images.errors.length&&!images.blocked.length);
assert.equal(images.images.length,6);
assert.equal(new Set(images.images.map(s=>s.sha256)).size,1);
for(const [i,img] of images.images.entries()){
  assert.ok(img.target===captures[0].target&&img.width===240&&img.height===200&&img.ink>0);
  assert.ok(img.compact===(i>=3)&&img.i===i%3);
}
const parity=[];
for(const dpr of [1,2]){
  const data=await read('firefox-overview-'+dpr);
  assert.ok(!data.failure&&data.firefox===report.version&&!data.errors.length&&!data.blocked.length);
  assert.ok(data.result.interactionAndCaptureParity);
  parity.push({dpr,samePixels:data.result.overviewTextPixelsEqual,
    maxDeltaCssPx:Math.max(...Object.values(data.visual).map(r=>r.maxDeltaCssPx))});
}
const webkit=await gestures('webkit-pan','webkit');
const gecko=[await gestures('firefox-pan-a','firefox'),await gestures('firefox-pan-b','firefox')];
const minimap=await gestures('minimap-control','firefox',true);
const off=await gestures('firefox-pan-off','firefox');
assert.ok((await read('firefox-pan-off')).result.individual);
const parityOK=parity.every(p=>p.samePixels&&p.maxDeltaCssPx<=1);
const controls=[];
if(dense){
  for(const engine of ['firefox','webkit']){
    for(const dpr of [1,2]){
      const data=await read(engine+'-minimap-'+dpr);
      assert.ok(data[engine]&&data.dpr===dpr&&!data.failure&&!data.errors.length&&!data.blocked.length);
      for(const state of [data.first,data.other,data.edited])checkMap(state,dpr);
      assert.notEqual(data.first.color,data.other.color);
      assert.notEqual(data.other.ink,data.edited.ink);
      assert.ok(data.navigation.error<1);
      assert.deepEqual(data.result.fallback,{visible:true,kind:'svg',roots:5000});
      controls.push({engine,dpr,ink:data.first.ink,error:data.navigation.error});
    }
  }
  for(const dpr of [1,2]){
    const data=await read('resize-'+dpr);
    assert.ok(data.webkit&&!data.failure&&!data.errors.length&&!data.blocked.length&&data.result.dpr===dpr);
    assert.deepEqual(data.gestures.map(g=>g.shown),[true,false]);
    assert.ok(data.gestures.every(g=>g.hit==='se'&&g.committed&&g.offset<1));
  }
}
const {pass:openingPass,...opening}=summary;
const checks={...opening,openingPass,parity,decodedImages:images.images.length,initialPngBytesEqual:captures[0].png===captures[1].png,
  ...(dense?{controls,baseline:await gestures('firefox-before','firefox',false,true)}:{}),
  webkit,firefox:{initial:{n:frames.length,p95,max:frames.at(-1)},runs:gecko,off},minimap,
  referencePanPass:webkit.p95<=20,firefoxPanPass:p95<=20&&gecko.every(s=>s.p95<=20),parityOK};
console.log(JSON.stringify(checks,null,2));
if(!checks.referencePanPass||!checks.firefoxPanPass||!parityOK)process.exitCode=1;
