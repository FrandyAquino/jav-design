/** Benchmarks en el artefacto macOS real: perfil y servidor empaquetado propios, sin tocar instancias abiertas. */
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { DOCUMENT_FILE_ID_RE } from '../../src/core/model/documentName.ts';
import { nativeSmokeArgs } from '../desktop-smoke-args.ts';
import { assertSafePorts } from '../safePorts.ts';
import { freePort, sleep, until, type Page, type Session, type SessionOptions, type SessionRuntime } from './harness.ts';

export interface DesktopProcess { pid: number; parent: number; group: number; executable: string }
/** `comm` contiene solo el ejecutable, no argumentos: una shell que menciona la app no es una instancia. */
export function parseDesktopProcesses(output: string): DesktopProcess[] {
  return output.split('\n').flatMap(line => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    return m ? [{ pid: Number(m[1]), parent: Number(m[2]), group: Number(m[3]), executable: m[4] }] : [];
  });
}
export function isArtifactProcess(row: DesktopProcess, appRoot: string): boolean {
  return row.executable.startsWith(`${appRoot}/`);
}
export function ownedArtifactGroups(rows: DesktopProcess[], rootPid: number | undefined, appRoot: string, previous: ReadonlySet<number>): Set<number> {
  const groups=new Set(previous), owned=new Set(rows.filter(row=>groups.has(row.group)).map(row=>row.pid));
  if(rootPid && rows.some(row=>row.pid===rootPid && isArtifactProcess(row,appRoot)))owned.add(rootPid);
  let changed=true;
  // El servidor también puede crear Chrome o un CLI fuera del bundle: la ascendencia, no el nombre, acredita propiedad.
  while(changed){changed=false;for(const row of rows)if(owned.has(row.parent)&&!owned.has(row.pid)){owned.add(row.pid);changed=true;}}
  for(const row of rows)if(owned.has(row.pid)&&(row.group===rootPid || owned.has(row.group)))groups.add(row.group);
  return groups;
}
const processes = () => parseDesktopProcesses(execFileSync('ps', ['-axo', 'pid=,ppid=,pgid=,comm='], { encoding:'utf8' })).map(row => {
  try { return {...row,executable:realpathSync(row.executable)}; } catch { return row; }
});

// CDP es JSON externo. Se conserva la interfaz usada por los benchmarks de Chrome.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
async function connectPage(url: string): Promise<{ page: Page; close: () => void }> {
  const ws = new WebSocket(url);
  await new Promise<void>((ok, fail) => {
    const timer = setTimeout(() => { ws.close(); fail(new Error('desktop: CDP no abrió')); }, 15000);
    ws.onopen = () => { clearTimeout(timer); ok(); };
    ws.onerror = () => { clearTimeout(timer); fail(new Error('desktop: error de conexión CDP')); };
  });
  let sequence = 0;
  const errors: string[] = [], consoleLines: string[] = [];
  const waiting = new Map<number, { ok: (value: Json) => void; fail: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  ws.onmessage = event => {
    const m = JSON.parse(String(event.data));
    if (m.id && waiting.has(m.id)) { const pending = waiting.get(m.id)!; waiting.delete(m.id); clearTimeout(pending.timer); pending.ok(m); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(m.params.exceptionDetails?.exception?.description ?? m.params).slice(0, 2000));
    if (m.method === 'Runtime.consoleAPICalled' && ['error','warning'].includes(m.params.type)) consoleLines.push(`${m.params.type}: ${m.params.args?.map((a:Json)=>a.value??a.description).join(' ')}`.slice(0,500));
  };
  const close = () => {
    for (const pending of waiting.values()) { clearTimeout(pending.timer); pending.fail(new Error('desktop: sesión CDP cerrada')); }
    waiting.clear(); ws.close();
  };
  ws.onclose = close;
  const send = async (method: string, params: Record<string,unknown> = {}, timeoutMs = 120000): Promise<Json> => {
    const id = ++sequence;
    const response = await new Promise<Json>((ok,fail) => {
      const timer = setTimeout(()=>{waiting.delete(id);fail(new Error(`CDP timeout: ${method}`));},timeoutMs);
      waiting.set(id,{ok,fail,timer});
      try { ws.send(JSON.stringify({id,method,params})); } catch(error) { clearTimeout(timer);waiting.delete(id);fail(error instanceof Error?error:new Error(String(error))); }
    });
    if(response.error)throw new Error(JSON.stringify(response.error));
    return response.result;
  };
  const evaluate = async <T,>(expression:string,timeoutMs?:number):Promise<T> => {
    const response = await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},timeoutMs);
    if(response.exceptionDetails)throw new Error(JSON.stringify(response.exceptionDetails).slice(0,2000));
    return response.result.value as T;
  };
  try { await send('Runtime.enable');await send('Page.enable');await send('Performance.enable'); }
  catch(error){close();throw error;}
  return {page:{send,evaluate,errors,console:consoleLines},close};
}

export async function startDesktopSession(opts: SessionOptions, requestedExecutable: string): Promise<Session> {
  if(process.platform!=='darwin')throw new Error('JAV_BENCH_DESKTOP requiere un artefacto .app en macOS; no acredita otras plataformas.');
  if(!isAbsolute(requestedExecutable))throw new Error('JAV_BENCH_DESKTOP debe ser la ruta absoluta del ejecutable empaquetado.');
  const executable = await realpath(requestedExecutable), contents=dirname(dirname(executable)), appRoot=dirname(contents);
  assert.ok(basename(dirname(executable))==='MacOS' && basename(contents)==='Contents' && appRoot.endsWith('.app'), 'Se requiere el ejecutable dentro de .app/Contents/MacOS');
  const resources=join(contents,'Resources'), editorDir=join(resources,'editor');
  if(opts.distDir && resolve(opts.distDir)!==editorDir)throw new Error('El benchmark nativo usa el editor incluido en la app; elimina --dist.');
  for(const file of [join(resources,'app.asar'),join(editorDir,'index.html'),join(resources,'server/server.mjs')])await access(file);
  const binaryArchitectures=execFileSync('lipo',['-archs',executable],{encoding:'utf8'}).trim().split(/\s+/);
  assert.ok(binaryArchitectures.includes(process.arch==='arm64'?'arm64':'x86_64'),'El artefacto no contiene la arquitectura nativa de esta máquina.');
  const busy=processes().filter(row=>isArtifactProcess(row,appRoot));
  assert.equal(busy.length,0,`El artefacto ya está en uso (PID ${busy.map(p=>p.pid).join(', ')}); no se cerrará ninguna app del usuario.`);
  const tmp=await mkdtemp(join(tmpdir(),'jav-bench-desktop-'));
  const dirs=Object.fromEntries(['documents','userData','private','fonts','skills','models','downloads','exports'].map(name=>[name,join(tmp,name)]));
  let ownedGroups=new Set<number>();
  let app:ChildProcess|undefined, connection:Awaited<ReturnType<typeof connectPage>>|undefined, closing:Promise<void>|undefined, output='';
  const captureOwned = () => {
    const rows=processes();
    ownedGroups=ownedArtifactGroups(rows,app?.pid,appRoot,ownedGroups);
    return rows.filter(row=>ownedGroups.has(row.group));
  };
  const stopGroups = (signal:NodeJS.Signals) => {
    for(const group of new Set(captureOwned().map(row=>row.group))) { try{process.kill(-group,signal);}catch(error){if((error as NodeJS.ErrnoException).code!=='ESRCH')throw error;} }
  };
  const dispose = async () => {
    connection?.close();
    captureOwned();
    if(app?.exitCode===null && app.signalCode===null){
      const exit=new Promise<void>(ok=>app!.once('exit',()=>ok()));
      app.kill('SIGTERM');await Promise.race([exit,sleep(8000)]);
    }
    stopGroups('SIGTERM');
    if(captureOwned().length){await sleep(500);stopGroups('SIGKILL');}
    for(let i=0;i<20&&captureOwned().length;i++)await sleep(100);
    const leftovers=captureOwned();
    if(leftovers.length)throw new Error(`No se cerraron los procesos del benchmark: ${leftovers.map(p=>p.pid)}. Perfil conservado: ${tmp}`);
    await rm(tmp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  };
  const close = () => closing ??= dispose();
  try {
    for(const dir of Object.values(dirs))await mkdir(dir,{recursive:true});
    for(const [id,doc] of Object.entries(opts.docs)){
      assert.ok(DOCUMENT_FILE_ID_RE.test(id),'ID de fixture inválido');
      await writeFile(join(dirs.documents,`${id}.jav`),JSON.stringify(doc));
    }
    assert.ok(Object.keys(opts.docs).length,'Se requiere un documento de fixture.');
    await writeFile(join(dirs.userData,'window.json'),JSON.stringify({x:80,y:80,width:opts.width??1440,height:opts.height??900}));
    const port=await freePort();let debugPort=await freePort();while(debugPort===port)debugPort=await freePort();
    assertSafePorts({server:port, browser:debugPort});
    const origin=`http://127.0.0.1:${port}`;
    const env:NodeJS.ProcessEnv={...process.env,JAV_PORT:String(port),JAV_DOCS_DIR:dirs.documents,JAV_USER_DATA_DIR:dirs.userData,JAV_PRIVATE_DIR:dirs.private,JAV_FONTS_CACHE_DIR:dirs.fonts,JAV_FONTS_OFFLINE:'1',JAV_SKILLS_DIR:dirs.skills,JAV_MODELS_DIR:dirs.models,JAV_SMOKE_DOWNLOAD_DIR:dirs.downloads,JAV_ALLOW_DEBUG:'1',JAV_REUSE:'0',JAV_SPAWN:'0',JAV_WEB_IMPORT:'0'};
    for(const key of ['ELECTRON_RUN_AS_NODE','JAV_DIST_DIR','JAV_MCP_BUNDLE','NODE_OPTIONS','JAV_DEV'])delete env[key];
    app=spawn(executable,nativeSmokeArgs('mac',debugPort),{env,detached:true,stdio:['ignore','pipe','pipe']});
    let failure:Error|undefined;app.once('error',error=>{failure=error;});
    app.stdout?.on('data',chunk=>{output=(output+String(chunk)).slice(-4000);});app.stderr?.on('data',chunk=>{output=(output+String(chunk)).slice(-4000);});
    if(app.pid)ownedGroups.add(app.pid);
    await until(async()=>{
      captureOwned();if(failure)throw failure;
      if(app!.exitCode!==null || app!.signalCode!==null)throw new Error('La app terminó antes de abrir el editor.');
      const health=await fetch(`${origin}/api/health`,{signal:AbortSignal.timeout(1000)}).then(r=>r.json()) as {app?:string;instance?:string};
      return health.app==='Jav Design' && !!health.instance;
    },40000,100);
    const server=captureOwned().find(row=>row.pid!==app!.pid && row.executable===executable);
    assert.ok(server,'No se encontró el proceso servidor hijo del artefacto.');
    const listeners=execFileSync('lsof',['-nP','-a','-p',String(server.pid),`-iTCP:${port}`,'-sTCP:LISTEN','-Fp'],{encoding:'utf8'});
    assert.ok(listeners.split('\n').includes(`p${server.pid}`),'El puerto no pertenece al servidor empaquetado propio.');
    const debuggerListener=execFileSync('lsof',['-nP','-a','-p',String(app.pid),`-iTCP:${debugPort}`,'-sTCP:LISTEN','-Fp'],{encoding:'utf8'});
    assert.ok(debuggerListener.split('\n').includes(`p${app.pid}`),'El depurador no pertenece a la app propia.');
    const served=await fetch(origin).then(r=>r.text());assert.equal(served,await readFile(join(editorDir,'index.html'),'utf8'),'El servidor debe servir el editor empaquetado.');
    const target=await until(async()=>{
      const list=await fetch(`http://127.0.0.1:${debugPort}/json/list`).then(r=>r.json()) as {type:string;url:string;webSocketDebuggerUrl:string}[];
      return list.find(t=>t.type==='page'&&t.url.startsWith(`${origin}/`)&&new URL(t.url).pathname==='/');
    },30000,100);
    connection=await connectPage(target.webSocketDebuggerUrl);const page=connection.page;
    // El destino CDP existe antes de que termine loadURL. Interrumpirlo hace fallar el arranque de Electron.
    await until(()=>page.evaluate<boolean>("document.readyState === 'complete' && !!document.querySelector('#root > *')"),30000,50);
    const version=await page.evaluate<string>('navigator.userAgent');assert.match(version,/Electron\//,'La sesión debe ser Electron, no Chrome externo.');
    assert.deepEqual(await page.evaluate('({node:typeof process,require:typeof require})'),{node:'undefined',require:'undefined'},'El renderer debe conservar su sandbox.');
    const runtime:SessionRuntime={kind:'electron',executable,editorDir,packaged:true,version,platform:process.platform,arch:process.arch,binaryArchitectures,
      viewport:await page.evaluate('({width:innerWidth,height:innerHeight,devicePixelRatio})'),processIds:{app:app.pid!,server:server.pid}};
    const rpc=async(method:string,params:Record<string,unknown>={})=>{
      const res=await fetch(`${origin}/api/rpc`,{method:'POST',headers:{'content-type':'application/json','x-jav-client':'benchmark'},body:JSON.stringify({method,params}),signal:AbortSignal.timeout(120000)});
      const body=await res.json() as {ok:boolean;result?:Json;error?:string};if(!body.ok)throw new Error(body.error??`rpc ${method} falló`);return body.result;
    };
    const open=async(initScript?:string)=>{
      if(initScript)await page.send('Page.addScriptToEvaluateOnNewDocument',{source:initScript});
      const url = new URL(target.url);
      url.searchParams.set('view','editor');
      const navigation = await page.send('Page.navigate',{url:url.href});
      if(navigation.errorText)throw new Error(`No se pudo abrir el editor: ${navigation.errorText}`);
      return until(()=>page.evaluate<number|null>(`(()=>{const world=document.querySelector('[data-jav-world]');return location.href===${JSON.stringify(url.href)}&&!document.querySelector('[data-jav-home]')&&world&&world.children.length>0&&document.querySelector('[role="treeitem"]')?performance.now():null;})()`),180000,25);
    };
    return {runtime,port,debugPort,docsDir:dirs.documents,page,rpc,open,close};
  } catch(error) {
    await close();
    throw new Error(`desktop benchmark: ${error instanceof Error?error.message:String(error)}\n${output}`,{cause:error});
  }
}
