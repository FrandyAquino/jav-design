/** Aceptación nativa del Sprint 8 sobre la app empaquetada, sin llamadas a proveedores.
 * npx tsx scripts/smoke-desktop-presentation.ts [--out <evidence-directory>]
 * Usa perfil, documentos y ajustes aislados, llavero simulado y puertos efímeros seguros.
 * CDP observa eventos reales de fullscreen y dimensiones, sin alterar las políticas de seguridad.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile, copyFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import WebSocket from "ws";
import { nativeSmokeArgs } from "./desktop-smoke-args.ts";
import { assertSafePorts } from "./safePorts.ts";
const freePort = () =>
  new Promise<number>((r, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => r(port));
    });
  });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, fn: () => Promise<T | undefined | null | false>, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (err) {
      last = err;
    }
    await sleep(100);
  }
  throw new Error(`tiempo agotado: ${what}${last ? ` (${String(last)})` : ""}`);
}

interface Target { id: string; type: string; url: string; webSocketDebuggerUrl: string }
class Cdp {
  readonly errors: string[] = [];
  readonly events: string[] = [];
  private next = 1;
  private pending = new Map<number, (v: { result?: unknown; error?: { message: string } }) => void>();
  private constructor(private ws: WebSocket) {
    ws.on("message", (raw) => {
      const msg = JSON.parse(String(raw)) as { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: { exceptionDetails?: { text?: string; exception?: { description?: string } } } };
      if (msg.id) { this.pending.get(msg.id)?.(msg); this.pending.delete(msg.id); }
      if (msg.method && /^(Page|Network)\./.test(msg.method)) this.events.push(`${msg.method} ${JSON.stringify(msg.params).slice(0, 300)}`);
      if (msg.method === "Runtime.exceptionThrown") this.errors.push(msg.params?.exceptionDetails?.exception?.description ?? msg.params?.exceptionDetails?.text ?? "error del renderer");
    });
  }
  static async open(url: string) {
    const ws = new WebSocket(url);
    await new Promise((r, j) => (ws.once("open", r), ws.once("error", j)));
    return new Cdp(ws);
  }
  send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.next++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((r, j) =>
      this.pending.set(id, (m) => (m.error ? j(new Error(`${method}: ${m.error.message}`)) : r(m.result as T))),
    );
  }
  async eval<T>(expression: string): Promise<T> {
    const out = await this.send<{ result: { value?: T }; exceptionDetails?: { exception?: { description?: string }; text: string } }>("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description ?? out.exceptionDetails.text);
    return out.result.value as T;
  }
  close() {
    if(this.ws.readyState === WebSocket.OPEN) this.ws.close();
    else this.ws.terminate();
  }
}
const targets = async (cdpPort: number) => (await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()) as Target[];

const argv = process.argv.slice(2);
const outIndex = argv.indexOf('--out');
const out = resolve(outIndex >= 0 ? argv[outIndex + 1]! : '.factory/shots/sprint8-desktop-presentation');
const exe = resolve('release/mac-arm64/Jav Design.app/Contents/MacOS/Jav Design');
assert.equal(process.platform, 'darwin', 'this acceptance runner targets native macOS arm64');
assert.equal(process.arch, 'arm64');
await mkdir(out, { recursive: true });
const tmp = await mkdtemp(join(tmpdir(), 'jav-s8-desktop-'));
const dirs = Object.fromEntries(['docs', 'userData', 'private', 'fonts', 'skills', 'models', 'downloads', 'home'].map(k => [k, join(tmp, k)]));
for (const dir of Object.values(dirs)) await mkdir(dir, { recursive: true });
const port = await freePort(), cdpPort = await freePort();
assertSafePorts({ port, cdpPort });
const origin = `http://127.0.0.1:${port}`;
const env: NodeJS.ProcessEnv = { ...process.env, HOME: dirs.home, SHELL: '/bin/sh', JAV_PORT: String(port), JAV_USER_DATA_DIR: dirs.userData,
  JAV_DOCS_DIR: dirs.docs, JAV_PRIVATE_DIR: dirs.private, JAV_SKILLS_DIR: dirs.skills, JAV_MODELS_DIR: dirs.models,
  JAV_FONTS_CACHE_DIR: dirs.fonts, JAV_FONTS_OFFLINE: '1', JAV_SMOKE_DOWNLOAD_DIR: dirs.downloads, JAV_ALLOW_DEBUG: '1' };
delete env.ELECTRON_RUN_AS_NODE;
let app: ChildProcess | undefined;
let output = '';
const connections: Cdp[] = [];
const report: Record<string, unknown> = { exe, port, cdpPort, tmp, nativeArtifact: true, providerCalls: 0, cases: {} };
const cases = report.cases as Record<string, unknown>;
async function rpc<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch(`${origin}/api/rpc`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jav-client': 'smoke' }, body: JSON.stringify({ method, params }), signal: AbortSignal.timeout(30000) });
  const body = await res.json() as { ok: boolean; result: T; error?: string };
  assert.ok(body.ok, `${method}: ${body.error}`);
  return body.result;
}
async function connect(url: string) { const c = await Cdp.open(url); connections.push(c); await c.send('Runtime.enable'); return c; }
async function screenshot(c: Cdp, name: string) {
  const r = await c.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(out, name + '.png'), Buffer.from(r.data, 'base64'));
}
async function click(c: Cdp, expression: string) {
  const rect = await c.eval<{ x: number; y: number }>(`(() => { const e = ${expression}; if (!e) throw new Error('missing UI control'); const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
  await c.send('Page.bringToFront');
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...rect, button: 'left', clickCount: 1 });
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...rect, button: 'left', clickCount: 1 });
}
async function key(c: Cdp, key: string, code: string, windowsVirtualKeyCode: number, modifiers = 0) {
  await c.send('Page.bringToFront');
  await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, modifiers });
  await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode, modifiers });
}
const button = (label: string) => `[...document.querySelectorAll('button')].find(e=>e.textContent.trim()===${JSON.stringify(label)} || e.getAttribute('aria-label')===${JSON.stringify(label)})`;
async function waitExpr(c: Cdp, expression: string, name: string) { return until(name, () => c.eval<boolean>(`!!(${expression})`)); }
async function stopped(c: ChildProcess) {
  if (c.exitCode !== null || c.signalCode !== null) return;
  await new Promise<void>((r, j) => { const timer = setTimeout(() => j(new Error('app shutdown timeout')), 12000); c.once('exit', () => { clearTimeout(timer); r(); }); });
}
try {
  app = spawn(exe, nativeSmokeArgs('mac', cdpPort), { env, stdio: ['ignore', 'pipe', 'pipe'] });
  app.stdout?.on('data', b => output += String(b)); app.stderr?.on('data', b => output += String(b));
  const editorTarget = await until('packaged editor', async () => (await targets(cdpPort)).find(t => t.type === 'page' && t.url.startsWith(origin)));
  const editor = await connect(editorTarget.webSocketDebuggerUrl);
  await editor.send('Page.enable');
  const browserVersion = await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json() as { webSocketDebuggerUrl: string };
  const browser = await Cdp.open(browserVersion.webSocketDebuggerUrl);
  connections.push(browser);
  await waitExpr(editor, `document.querySelector('header button')`, 'editor loaded');
  report.runtime = await browser.send('Browser.getVersion');
  const doc = await rpc<{ id: string }>('createDocument', { name: 'Sprint8 desktop synthetic', template: 'blank' });
  await rpc('batch', { agent: 'Tú', docId: doc.id, ops: [0,1].map(i => ({ op: 'insert', node: { id: `desktop-slide-${i}`, type: 'frame', name: `Native slide ${i+1}`, x: i*1360, y: 0, width: 1280, height: 720, fill: i ? '#002B49' : '#FFFFFF', speakerNotes: 'DESKTOP-NOTE-CANARY', children: [{ id: `desktop-text-${i}`, type:'text', text: `PACKAGED SLIDE ${i+1}`, x:80,y:80,fontSize:48,fontFamily:'Arial',color:i?'#FFFFFF':'#002B49' },{ id:`desktop-rect-${i}`,type:'rect',x:80,y:220,width:400,height:200,fill:'#0057D9'}] } })) });
  await editor.send('Page.reload');
  await waitExpr(editor, `document.querySelector('[data-jav-id="desktop-slide-0"]')`, 'synthetic fixture');
  await click(editor, button('Diapositivas'));
  await waitExpr(editor, `document.querySelector('[aria-label="Más formas de presentar"]')`, 'slides panel');
  // Rechazos antes de abrir el público válido, sin leer URLs externas ni archivos reales.
  const before = (await targets(cdpPort)).filter(t=>t.type==='page').length;
  report.deniedBefore = await editor.eval(`[['about:blank','wrong-name'],['about:blank#fragment','jav-audience'],['data:text/html,blocked','jav-audience']].map(([url,name])=>({url,name,blocked:window.open(url,name)===null}))`);
  await sleep(350);
  assert.equal((await targets(cdpPort)).filter(t=>t.type==='page').length,before);
  await click(editor, `document.querySelector('[aria-label="Más formas de presentar"]')`);
  await click(editor, `[...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent.includes('Con vista del presentador'))`);
  await waitExpr(editor, `document.querySelector('[data-jav-presenter-view]')`, 'presenter UI');
  const audienceTarget = await until('native audience', async () => (await targets(cdpPort)).find(t=>t.type==='page'&&t.url==='about:blank'));
  const audience = await connect(audienceTarget.webSocketDebuggerUrl);
  await waitExpr(audience, `document.querySelector('[data-jav-audience] [data-jav-id="desktop-slide-0"]')`, 'audience first slide');
  cases.audience = { status:'passed', url:await audience.eval('location.href'), name:await audience.eval('window.name'), nodeGlobals:await audience.eval('({require:typeof require,process:typeof process})') };
  assert.equal(await audience.eval('window.name'),'jav-audience');
  assert.equal(await audience.eval('typeof require'),'undefined');
  await screenshot(editor,'presenter'); await screenshot(audience,'audience-slide1');
  const audienceCount = (await targets(cdpPort)).filter(t=>t.type==='page').length;
  await editor.eval(`window.open('','jav-audience'); window.open('about:blank','jav-audience-extra'); true`);
  await audience.eval(`window.open('about:blank','jav-audience-child'); true`);
  await sleep(300);
  assert.equal((await targets(cdpPort)).filter(t=>t.type==='page').length,audienceCount);
  cases.singleAudience = 'passed';
  await editor.eval(`globalThis.__s8Keys=[]; window.addEventListener('keydown',e=>globalThis.__s8Keys.push({key:e.key,trusted:e.isTrusted,target:e.target.tagName}),true); true`);
  await click(editor,`document.querySelector('[data-jav-presenter-view] header')`);
  await key(editor,'ArrowRight','ArrowRight',39);
  report.keyDiagnostics = await editor.eval(`({keys:globalThis.__s8Keys,focus:document.hasFocus(),text:document.querySelector('[data-jav-presenter-view]').textContent.slice(0,250)})`);
  report.audienceAfterNav=await audience.eval(`({html:document.body.innerHTML.slice(0,400),focus:document.hasFocus()})`);
  await waitExpr(audience, `document.querySelector('[data-jav-audience] [data-jav-id="desktop-slide-1"]')`, 'synchronized second slide');
  assert.ok(await editor.eval(`document.querySelector('[data-jav-presenter-view]').textContent.includes('2 / 2')`));
  cases.slideSync='passed'; await screenshot(audience,'audience-slide2');
  // Eventos fullscreenchange reales, sin sintetizar eventos ni sustituir permisos.
  for(const [label,c] of [['audience',audience]] as const) {
    await c.eval(`globalThis.__s8Fs=[]; document.addEventListener('fullscreenchange',()=>globalThis.__s8Fs.push({active:!!document.fullscreenElement,time:Date.now()})); true`);
    await click(c,label === 'audience' ? `document.querySelector('[data-jav-audience]')` : `document.querySelector('[data-jav-presenter-view] header')`);
    await key(c,'f','KeyF',70);
    await waitExpr(c,'document.fullscreenElement',`${label} enter fullscreen`);
    const nativeEnter = await c.eval(`({fullscreen:!!document.fullscreenElement,inner:[innerWidth,innerHeight],outer:[outerWidth,outerHeight],screen:[screen.width,screen.height]})`);
    await sleep(800); // Let macOS finish its fullscreen animation before recording pixels.
    await screenshot(c,`${label}-fullscreen`);
    await key(c,'f','KeyF',70);
    await waitExpr(c,'!document.fullscreenElement',`${label} exit fullscreen`);
    const events = await c.eval<{active:boolean;time:number}[]>('globalThis.__s8Fs');
    assert.deepEqual(events.map(e=>e.active),[true,false]);
    const nativeExit = await c.eval(`({fullscreen:!!document.fullscreenElement,inner:[innerWidth,innerHeight],outer:[outerWidth,outerHeight],screen:[screen.width,screen.height]})`);
    cases[`${label}Fullscreen`]={status:'passed',events,nativeEnter,nativeExit};
  }
  await click(editor,button('Terminar'));
  await until('audience closed on finish',async()=>!(await targets(cdpPort)).some(t=>t.id===audienceTarget.id));
  cases.audienceClose='passed';
  // Prueba la presentación normal de una ventana después de terminar la vista del presentador.
  await editor.eval(`globalThis.__s8Fs=[]; document.addEventListener('fullscreenchange',()=>globalThis.__s8Fs.push({active:!!document.fullscreenElement,time:Date.now()})); true`);
  await click(editor,button('Presentar'));
  await waitExpr(editor,'document.fullscreenElement','single-window editor enter fullscreen');
  const editorEnter=await editor.eval(`({fullscreen:!!document.fullscreenElement,inner:[innerWidth,innerHeight],outer:[outerWidth,outerHeight],screen:[screen.width,screen.height]})`);
  await sleep(800);
  await screenshot(editor,'editor-fullscreen');
  await key(editor,'f','KeyF',70);
  await waitExpr(editor,'!document.fullscreenElement','single-window editor exit fullscreen');
  const editorEvents=await editor.eval<{active:boolean;time:number}[]>('globalThis.__s8Fs');
  assert.deepEqual(editorEvents.map(e=>e.active),[true,false]);
  cases.editorFullscreen={status:'passed',mode:'single-window',events:editorEvents,enter:editorEnter,stillPresenting:await editor.eval(`!!document.querySelector('[data-jav-presenter]')`)};
  await click(editor,button('Terminar'));

  await waitExpr(editor,button('Descargar PPTX editable'),'PPTX UI');
  await click(editor,button('Descargar PPTX editable'));
  const pptx = join(dirs.downloads!,'presentacion.pptx');
  const data = await until('packaged PPTX download',async()=>{try {const b=await readFile(pptx);return b.length>100?b:null;}catch{return null;}},40000);
  await copyFile(pptx,join(out,'packaged-default.pptx'));
  await click(editor,`[...document.querySelectorAll('label')].find(e=>e.textContent.includes('Incluir notas del orador')).querySelector('input')`);
  await rm(pptx);
  await click(editor,button('Descargar PPTX editable'));
  await until('packaged notes PPTX',async()=>{try {return (await readFile(pptx)).length>100;}catch{return false;}},40000);
  await copyFile(pptx,join(out,'packaged-notes.pptx'));
  cases.pptx={status:'downloaded',defaultBytes:data.length};
  await screenshot(editor,'pptx-downloaded');
  report.editorEvents=editor.events;
  report.audienceEvents=audience.events;
  report.errors=connections.flatMap(c=>c.errors);
  assert.deepEqual(report.errors,[]);
  report.status='passed';
} catch(error) { report.status='failed'; report.failure=String(error); console.error(error); process.exitCode=1; }
finally {
  for(const c of connections)c.close();
  if(app && app.exitCode===null && app.signalCode===null) {app.kill('SIGTERM');await stopped(app).catch(()=>app?.kill('SIGKILL'));}
  report.exit={code:app?.exitCode,signal:app?.signalCode};
  await copyFile(join(dirs.userData!,'server.log'),join(out,'server.log')).catch(()=>{});
  await writeFile(join(out,'app.log'),output);
  report.cleanup={serverStopped:await fetch(origin+'/api/health',{signal:AbortSignal.timeout(1000)}).then(()=>false,()=>true)};
  await writeFile(join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
  await rm(tmp,{recursive:true,force:true});
  console.log(JSON.stringify(report,null,2));
}
