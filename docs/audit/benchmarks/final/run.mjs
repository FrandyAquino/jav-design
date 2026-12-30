/* global AbortSignal, document */
// Ejecutar desde una copia desechable compilada. WebKit por defecto. Firefox solo para las comprobaciones locales de S16.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { blankDocument } from '../../../../src/core/library/starter.ts';
import { assertSafePorts } from '../../../../scripts/safePorts.ts';

const { webkit } = createRequire(import.meta.url)(process.env.PW_CORE || 'playwright-core');
const [mode, output, density='1',variant='candidate'] = process.argv.slice(2);
if (!/^[a-z]+$/.test(mode) || !output || process.env.JAV_BENCH_DESKTOP) throw Error('Indica escenario, salida y entorno web aislado');
const gecko=process.env.JAV_S16_FIREFOX==='1';
if(gecko && !['overview','scale','pan','exports','minimap','gesture'].includes(mode))throw Error('Escenario fuera de S16');
const out = resolve(output);
await mkdir(out,{recursive:true});
const scenario = await import('./'+mode+'.mjs');
function cards() {
  const doc=blankDocument('Validación');
  doc.pages[0].children=Array.from({length:12},(_,i)=>({
    id:'f'+i,type:'frame',name:(i<5?'Tarjeta ':'Pantalla ')+i,x:i%4*300,y:Math.floor(i/4)*260,width:240,height:170,fill:'#ffffff',clip:true,
    children:[{type:'text',id:'f'+i+'t',text:'Pantalla '+i,x:12,y:10,fontSize:17,color:'#151629'},
      ...Array.from({length:5},(_,j)=>({id:(i?'r'+i+'-':'qa')+j,type:'rect',x:8+j*45,y:85,width:38,height:32,fill:'#3344bb'}))],
  }));
  return doc;
}
const lab=await mkdtemp(join(tmpdir(),'jav-check-'));
const servers=[];
let browser;
async function serve(doc, root=process.cwd()){
  const dir=join(lab,'s'+servers.length);
  const docs=join(dir,'docs');
  await mkdir(docs,{recursive:true});
  await writeFile(join(docs,'qa.jav'),JSON.stringify(doc));
  const reservation=createServer().listen(0,'127.0.0.1');
  await once(reservation,'listening');
  const {port}=reservation.address();
  await new Promise(done=>reservation.close(done));
  assertSafePorts({qa:port});
  const base='http://127.0.0.1:'+port;
  const args=[process.execPath,'--import','tsx','src/server/main.ts'];
  if(gecko && process.env.JAV_QA_SERVER_GUARD)args.unshift(process.env.JAV_QA_SERVER_GUARD);
  const proc=spawn(args[0],args.slice(1),{cwd:root,stdio:['ignore','ignore','inherit'],env:{
    HOME:dir,PATH:process.env.PATH,TMPDIR:lab,JAV_PORT:String(port),JAV_DOCS_DIR:docs,JAV_PRIVATE_DIR:join(dir,'private'),
    JAV_DIST_DIR:join(root,'dist'),JAV_FONTS_OFFLINE:'1',JAV_FONTS_CACHE_DIR:join(dir,'fonts'),JAV_SPAWN:'0',JAV_MCP_AUTOSTART:'0',JAV_WEB_IMPORT:'0',
  }});
  servers.push(proc);
  for(let i=0;i<150;i++){
    if(proc.exitCode!==null)throw Error('Servidor detenido');
    if(await fetch(base+'/api/health').then(r=>r.ok).catch(()=>false))break;
    if(i===149)throw Error('No responde el servidor aislado');
    await sleep(100);
  }
  async function rpc(method,params={}){
    const r=await fetch(base+'/api/rpc',{method:'POST',headers:{'Content-Type':'application/json','x-jav-client':'benchmark'},
      body:JSON.stringify({method,params}),signal:AbortSignal.timeout(30000)});
    const data=await r.json();
    if(!data.ok)throw Error(data.error||method);
    return data.result;
  }
  return {base,rpc};
}
const report={mode,dpr:Number(density),errors:[],blocked:[]};
const file=join(out,(gecko?'firefox-':'')+mode+'-'+density+(variant==='base'?'-base':'')+'.json');
const save=()=>writeFile(file,JSON.stringify(report,null,2)+'\n');
async function makePage(base,options={}){
  const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:Number(density),serviceWorkers:'block',...options});
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>{report.errors.push(e.message.slice(0,260)); console.error(e.message.slice(0,260));});
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===base||['data:','blob:','about:'].includes(url.protocol))return route.continue();
    if(report.blocked.length<10)report.blocked.push(url.origin);
    return route.abort();
  });
  return page;
}
try{
  const {base,rpc}=await serve(scenario.fixture?.()??cards(),variant==='base'?resolve('../prior'):process.cwd());
  browser=gecko ? await (await import('../s16/firefox.mjs')).launchFirefox() : await webkit.launch({headless:true});
  report[gecko?'firefox':'webkit']=browser.version();
  const page=await makePage(base);
  async function open(init){
    if(init)await page.addInitScript(init);
    await page.goto(base+'/?view=editor',{waitUntil:'domcontentloaded'});
    await page.waitForSelector('[data-jav-world] [data-jav-id]',{state:'attached',timeout:30000});
    await page.evaluate(()=>document.fonts.ready.then(()=>true));
    await sleep(420);
  }
  report.result=await scenario.run({variant,browser,page,open,rpc,out,base,serve,makePage,save,report});
}catch(e){ report.failure=String(e.stack).split('\n').slice(0,4).join('\n');console.error(report.failure);process.exitCode=1; }
finally{
  await save();
  await browser?.close().catch(()=>{});
  for(const child of servers){
    if(child.exitCode!==null||child.signalCode)continue;
    const exit=once(child,'exit');
    child.kill('SIGTERM');
    await Promise.race([exit,sleep(4500,undefined,{ref:false})]);
    if(child.exitCode===null&&!child.signalCode){child.kill('SIGKILL');await exit;}
  }
  await rm(lab,{recursive:true,force:true});
}
