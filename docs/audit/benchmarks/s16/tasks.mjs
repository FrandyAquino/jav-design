/* global window, document, localStorage, location, requestAnimationFrame */
// Perfil de Gecko sin muestreo de pilas. Se conservan intervalos de tareas, nunca el perfil bruto.
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { launchFirefox } from './firefox.mjs';
import { setTimeout as sleep } from 'node:timers/promises';
import { assertSafePorts } from '../../../../scripts/safePorts.ts';
import { fixture } from '../final/scale.mjs';
import { extract, summarize } from './trace.mjs';

const out = resolve(process.argv[2]);
const pairs = Number(process.argv[3] ?? 20);
assert.ok(Number.isInteger(pairs) && pairs > 0 && pairs <= 50);
assert.ok(!process.env.JAV_BENCH_DESKTOP);
await mkdir(out,{recursive:true});
const dir = await mkdtemp(join(tmpdir(),'s16-'));
const docs = join(dir,'docs');
const samples = [];
let proc;
const report = {engine:'Firefox', node:process.version, pairs, samples, complete:false};
const save = () => writeFile(join(out,'tasks.json'),JSON.stringify(report,null,2)+'\n');

async function start() {
  await mkdir(docs);
  const doc=fixture();
  assert.equal(doc.pages[0].children.reduce((n,r)=>n+1+r.children.length,0),50000);
  await writeFile(join(docs,'qa.jav'),JSON.stringify(doc));
  const reservation=createServer().listen(0,'127.0.0.1');
  await once(reservation,'listening');
  const {port}=reservation.address();
  await new Promise(done=>reservation.close(done));
  assertSafePorts({qa:port});
  const base='http://127.0.0.1:'+port;
  const args=[process.execPath,'--import','tsx','src/server/main.ts'];
  const guard=process.env.JAV_QA_SERVER_GUARD;
  if(guard)args.unshift(guard);
  proc=spawn(args[0],args.slice(1),{stdio:['ignore','ignore','inherit'],env:{
    HOME:dir,PATH:process.env.PATH,TMPDIR:dir,JAV_PORT:String(port),JAV_DOCS_DIR:docs,JAV_PRIVATE_DIR:join(dir,'private'),
    JAV_DIST_DIR:resolve('dist'),JAV_FONTS_OFFLINE:'1',JAV_FONTS_CACHE_DIR:join(dir,'fonts'),JAV_SPAWN:'0',JAV_MCP_AUTOSTART:'0',JAV_WEB_IMPORT:'0',
  }});
  for(let i=0;i<150;i++){
    if(proc.exitCode!==null)throw Error('Servidor detenido');
    if(await fetch(base+'/api/health').then(r=>r.ok).catch(()=>false))return base;
    await sleep(100);
  }
  throw Error('No responde el servidor aislado');
}
async function sample(base,i,compact) {
  const profile=join(dir,'profile.json');
  await rm(profile,{force:true});
  const tag='s16-'+i+'-'+Number(compact);
  const url=base+'/?view=editor&sample='+tag;
  const browser=await launchFirefox(profile);
  const errors=[];
  let data;
  try{
    report.version=browser.version();
    const p=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1,serviceWorkers:'block'});
    p.on('pageerror',e=>errors.push(e.message.slice(0,140)));
    await p.route('**/*',route=>{
      const target=new URL(route.request().url());
      if(target.origin===base||['data:','blob:','about:'].includes(target.protocol))return route.continue();
      errors.push('Solicitud ajena al servidor local');
      return route.abort();
    });
    await p.addInitScript(({tag,compact,url})=>{
      if(window!==window.top||location.href!==url)return;
      performance.mark(tag+'-begin');
      localStorage.setItem('jav.overviewDetail',compact?'on':'off');
      localStorage.setItem('jav.camera.qa.page-1',JSON.stringify({zoom:.05,x:230,y:-950}));
      const state=window.s16={};
      let count=0,stable=0;
      requestAnimationFrame(function tick(){
        const w=document.querySelector('[data-jav-world]');
        const now=performance.now();
        if(w?.childElementCount&&w.parentElement.clientHeight>0&&document.querySelector('[role=treeitem]')){
          state.first??=now;
          stable=count===w.childElementCount?stable+1:0;
          count=w.childElementCount;
          if(stable>=5&&now-state.first>=1000&&document.fonts.status==='loaded'){
            performance.mark(tag+'-end');
            state.end=now;
            return;
          }
        }
        requestAnimationFrame(tick);
      });
    },{tag,compact,url});
    await p.goto(url,{waitUntil:'commit'});
    await p.waitForFunction(()=>window.s16?.end,null,{timeout:45000,polling:100});
    data=await p.evaluate(()=>{
      const w=document.querySelector('[data-jav-world]');
      const rect=w.parentElement.getBoundingClientRect();
      return {...window.s16,roots:w.childElementCount,elements:w.getElementsByTagName('*').length,
        grouped:w.querySelectorAll('[data-jav-overview]').length,transform:w.style.transform,
        viewport:[rect.width,rect.height],rowCount:w.textContent.split('Fila ').length-1};
    });
    assert.ok(data.roots>0&&data.transform.includes('scale(0.05)')&&data.rowCount===9*data.roots);
    assert.equal(data.grouped,compact?data.roots:0);
    // Dos macrotareas aisladas después del fin. Comparar contra el reloj del mismo proceso.
    data.control=await p.evaluate(async tag=>{
      const times=[];
      for(const target of [80,140]){
        await new Promise(done=>setTimeout(done,80));
        performance.mark(tag+'-control-'+target);
        const start=performance.now();
        while(performance.now()-start<target){ /* carga de control acotada */ }
        times.push(performance.now()-start);
      }
      return times;
    },tag);
    await p.waitForTimeout(150);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
  const trace=JSON.parse(await readFile(profile,'utf8'));
  const task=extract(trace,url,tag,data.control);
  await rm(profile);
  return {i,compact,...data,...task};
}
try{
  const base=await start();
  for(let i=-1;i<pairs;i++){
    for(const compact of i%2?[true,false]:[false,true]){
      const row=await sample(base,i,compact);
      console.log(i,compact?'compact':'individual',row.maxMs,row.roots,row.elements);
      if(i>=0){samples.push(row);await save();}
    }
  }
  report.summary=summarize(samples,pairs);
  report.complete=true;
  if(pairs>=20&&!report.summary.pass)process.exitCode=1;
}finally{
  if(proc&&proc.exitCode===null&&!proc.signalCode){
    const closed=once(proc,'exit');
    proc.kill('SIGTERM');
    await Promise.race([closed,sleep(4500,undefined,{ref:false})]);
    if(proc.exitCode===null&&!proc.signalCode){proc.kill('SIGKILL');await closed;}
  }
  await save();
  await rm(dir,{recursive:true,force:true});
}
