// Una ejecución terminada puede contener subpruebas fallidas. Mantener su evidencia y señalarlo en la salida.
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const root=process.argv[2];
const failures=[],observations=[];
const metrics={};
async function load(name){
  const r=JSON.parse(await readFile(join(root,name+'.json'),'utf8'));
  assert.ok(!r.failure&&r.errors?.length===0&&!r.blocked.length,name+' incompleto o con errores');
  for(const [key,value] of Object.entries(r))assert.ok(!value?.error,name+' '+key+' falló');
  return r;
}
function check(ok,description){if(!ok)failures.push(description);}
function stats(values){
  const a=values.toSorted((x,y)=>x-y),n=a.length;
  assert.ok(n>=20&&a.every(Number.isFinite));
  return {n,median:(a[Math.floor((n-1)/2)]+a[Math.floor(n/2)])/2,p95:a[Math.ceil(.95*n)-1],worst:a[n-1]};
}
const home=await load('home-1'),entry=await load('entry-1');
for(const version of ['prior','candidate']){
  const first=home.samples.filter(s=>s.version===version);
  const interactive=entry.samples.filter(s=>s.version===version);
  assert.equal(first.length,20);
  assert.equal(interactive.length,20);
  metrics[version]={};
  for(const key of ['cpuMs','homeMs','enterMs','combinedMs'])metrics[version][key]=stats(first.map(s=>s[key]));
  const valid=interactive.filter(s=>s.hit?.height>0&&s.handle);
  metrics[version].stalled=interactive.length-valid.length;
  if(version==='candidate')check(valid.length===20,'S06 falta selección confirmada');
  else if(valid.length<20)observations.push('S06 aperturas de referencia sin selección confirmada: '+(20-valid.length));
  for(const [key,field] of [['hit','combinedMs'],['clickToHit','enterMs']]){
    const values=valid.map(s=>s[field]).sort((a,b)=>a-b);
    // Los intentos censurados se mantienen en el denominador y en la cola.
    assert.ok(values.every(t=>Number.isFinite(t)&&t<7000));
    metrics[version][key]={n:20,median:(values[9]+values[10])/2,p95:values[18]??null,worst:values[19]??null};
  }
  check(first.every(s=>s.newProcesses===1&&s.editorNodes>0&&(version==='prior'||s.initialNodes===0)),'S06 montaje o CPU ambigua');
}
check(metrics.candidate.cpuMs.median<=.8*metrics.prior.cpuMs.median&&metrics.candidate.hit.p95!==null&&metrics.prior.hit.p95!==null&&metrics.candidate.hit.p95<=1.1*metrics.prior.hit.p95,'S06 umbral de CPU o apertura');
const bridge=await load('bridge-1');
check(bridge.home.cold===bridge.home.editor&&bridge.home.inert===1&&bridge.home.draft&&bridge.home.nodes===0&&bridge.home.after===0,'S06 puente o borrador');
metrics.captureStart=stats(bridge.shots.map(r=>r.first));
metrics.startToMark=stats(bridge.shots.map(r=>r.active));
check(new Set(bridge.shots.map(r=>r.id)).size===30&&bridge.shots.every(r=>r.paired&&r.match)&&metrics.captureStart.p95<70,'S10 falta señal o difiere PNG');
for(const dpr of [1,2]){
  const live=await load('live-'+dpr),nested=await load('nested-'+dpr);
  assert.equal(live.matrix.timings.length,60);
  const data=metrics['dpr'+dpr]={};
  for(const n of [1,5,12]){
    const t=stats(live.matrix.timings.filter(r=>r.count===n).map(r=>r.ms));
    data[n]=t;
    check(n===12?t.p95<100:t.p95<=40,'S18 latencia con '+n+' destinos a DPR '+dpr);
  }
  data.sessions=stats(live.sessions.timings.map(t=>t.ms));
  check(data.sessions.p95<100&&live.sessions.labels.length===2&&live.sessions.remaining.join()==='f0','S07 identidad o vencimiento');
  check(live.search.hits===5&&live.search.targets.length===5&&!live.search.empty.length,'S10 destinos de búsqueda');
  check(!live.matrix.lost&&!live.matrix.pending&&live.capture.match&&live.capture.static&&live.capture.layout.animated===12&&
    !live.capture.layout.collisions&&live.capture.layout.external&&live.capture.layout.pointer==='none','S18 continuidad o exportación');
  check(live.burst.ended===25&&live.burst.after-live.burst.before===25&&live.burst.uniqueSeq===50&&live.burst.selected.join()==='f4'&&
    live.reconnect.rejected&&!live.reconnect.residual.length&&live.reconnect.newTargets.join()==='f2','S13 ráfaga o reconexión');
  check(nested.result?.complete&&nested.restored.height>0&&nested.restored.marks===5,'S18 restauración a DPR '+dpr);
  const gestures=[];
  for(const tag of ['-run1','-run2','']){
    const resize=await load('resize-'+dpr+tag);
    assert.equal(resize.result.dpr,dpr);
    gestures.push(...resize.gestures);
  }
  for(const shown of [true,false]){
    const group=gestures.filter(g=>g.shown===shown);
    assert.ok(group.length===3&&group.every(g=>g.hit==='se'&&g.committed&&g.offset<=2));
    const t=stats(group.flatMap(g=>g.frames));
    data[shown?'map':'hidden']={...t,byGesture:group.map(g=>stats(g.frames).p95)};
    if(group.some(g=>stats(g.frames).p95>20))observations.push('S03 gesto aislado sobre 20 ms, DPR '+dpr+' mapa '+shown);
    check(t.p95<=20,'S03 p95 de redimensionamiento');
  }
}
const burst=await load('burst-1');
metrics.lastTarget=stats(burst.samples.map(s=>s.ms));
metrics.gaps=burst.samples.filter(s=>s.frames.includes(null)).length;
check(metrics.lastTarget.p95<100&&burst.samples.every(s=>s.unique===25&&s.contiguous&&s.sameTickChanges===0),'S13 cadencia o secuencia');
check(!metrics.gaps,'S13 muestra de cuadro sin contorno al cambiar de destino');
const team=(await load('team-1')).result;
for(const key of ['S08','S11','S15'])check(team[key].ok,key+' validación de interfaz');
check(team.S11.labels.every(l=>l.placement==='outside'),'S11 nombre de cada trabajador en el lienzo');
const current=(await load('capture-1')).result,prior=(await load('capture-1-base')).result;
assert.equal(current.pairs.length,30);
assert.equal(prior.pairs.length,30);
check(current.pairs.every((p,i)=>p.cold.image.rgba===prior.pairs[i].cold.image.rgba&&p.repeat.image.rgba===prior.pairs[i].repeat.image.rgba),'S09 diferencia entre versiones');
for(const [name,ok] of Object.entries(current.checks))check(ok,'S09 '+name);
const scale=await load('scale-1');
metrics.pan=stats(scale.result.pan.gaps);
check(scale.result.pan.before!==scale.result.pan.after&&metrics.pan.p95<=20,'S16 pan');
for(const mode of [true,false]){
  const rows=scale.samples.filter(r=>r.detail===mode);
  assert.equal(rows.length,20);
  metrics['overview'+mode]={gap:stats(rows.map(r=>r.maxFrameGap)),elements:stats(rows.map(r=>r.elements))};
}
const shots=scale.samples.filter(s=>s.png);
check(shots.length===2&&shots[0].target===shots[1].target&&shots[0].png===shots[1].png,'S16 exportación');
check(scale.samples.every(r=>r.longTaskAPI),'S16 sin API de tareas largas');
const geo=await load('geometry-1');
check(geo.result.complete&&geo.exact&&[geo.marquee,geo.text].every(g=>g.reads&&g.attributed/g.reads>=.9),'S17 selección, edición o atribución');
console.log(JSON.stringify({metrics,observations,failures},null,2));
if(failures.length)process.exitCode=1;
