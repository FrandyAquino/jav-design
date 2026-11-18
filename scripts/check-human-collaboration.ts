/** Dos editores reales sobre documentos temporales; no ejecuta proveedores ni toca la sesión de la persona. */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Readable, Writable } from 'node:stream';
import { createCdp } from '../src/server/web/cdp.ts';
import { findChrome } from '../src/server/web/chrome.ts';
import { assertSafePorts } from './safePorts.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = 4934, origin = `http://127.0.0.1:${port}`, instance = `human-qa-${process.pid}`;
assertSafePorts({ 'QA dos editores': port });
await access(join(root, 'dist/index.html'));
const probe = createServer();
await new Promise<void>((done, fail) => { probe.once('error', fail); probe.listen(port, '127.0.0.1', done); });
await new Promise<void>(done => probe.close(() => done()));
const chromePath = findChrome(process.env, process.platform);
if (!chromePath) throw new Error('Chrome no está disponible; QA no ejecutada.');
const tmp = await mkdtemp(join(tmpdir(), 'jav-human-browser-'));
const out = resolve('.factory/shots/sprint13-two-editors');
await mkdir(out, { recursive: true });
const env: NodeJS.ProcessEnv = { ...process.env, JAV_PORT: String(port), JAV_DOCS_DIR: join(tmp, 'documents'), JAV_PRIVATE_DIR: join(tmp, 'private'), JAV_SHARES_DIR: join(tmp, 'shares'), JAV_SKILLS_DIR: join(tmp, 'skills'), JAV_FONTS_CACHE_DIR: join(tmp, 'fonts'), JAV_MODELS_DIR: join(tmp, 'models'), JAV_FONTS_OFFLINE: '1', JAV_SPAWN: '0', JAV_INSTANCE_ID: instance, JAV_DIST_DIR: join(root, 'dist') };
delete env.JAV_DEV;
delete env.JAV_IDE_DOC;
delete env.JAV_IDE_HISTORY_DIR;
const server = spawn(join(root, 'node_modules/.bin/tsx'), ['src/server/main.ts'], { cwd: root, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
for (const stream of [server.stdout, server.stderr]) stream?.on('data', chunk => { log = (log + String(chunk)).slice(-64_000); });
let browser: ChildProcess | undefined;
let cdp: ReturnType<typeof createCdp> | undefined;
const delay = (ms: number) => new Promise<void>(done => setTimeout(done, ms));
const kill = (child?: ChildProcess, signal: NodeJS.Signals = 'SIGTERM') => { if (!child?.pid) return; try { process.kill(-child.pid, signal); } catch { child.kill(signal); } };
const stop = async (child?: ChildProcess) => {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  kill(child);
  await Promise.race([new Promise<void>(done => child.once('exit', () => done())), delay(2000)]);
  if (child.exitCode === null && child.signalCode === null) kill(child, 'SIGKILL');
};
const deadline = setTimeout(() => { kill(browser, 'SIGKILL'); kill(server, 'SIGKILL'); }, 120_000);
const until = async (check: () => Promise<boolean>, what: string, timeout = 12_000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await check()) return; await delay(75); }
  throw new Error(`No se cumplió: ${what}`);
};
const rpc = async <T>(method: string, params: Record<string, unknown>): Promise<T> => {
  const response = await fetch(`${origin}/api/rpc`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jav-client': 'human-qa' }, body: JSON.stringify({ method, params }), signal: AbortSignal.timeout(15_000) });
  const body = await response.json() as { ok: boolean; result: T; error?: string };
  if (!body.ok) throw new Error(`${method}: ${body.error}`);
  return body.result;
};
try {
  await until(async () => {
    if (server.exitCode !== null) throw new Error(`El servidor terminó: ${log}`);
    const health = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(1000) }).then(r => r.json(), () => null) as { instance?: string } | null;
    if (health && health.instance !== instance) throw new Error('El puerto pertenece a otra instancia.');
    return health?.instance === instance;
  }, 'servidor temporal', 20_000);
  const { id } = await rpc<{ id: string }>('createDocument', { name: 'Equipo en dos ventanas', template: 'blank' });
  await rpc('batch', { docId: id, ops: [{ op: 'addPage', name: 'Segunda página' }] });
  const state = await rpc<{ pages: { id: string; name: string }[] }>('getState', { docId: id });
  const first = state.pages[0].id, second = state.pages.find(p => p.name === 'Segunda página')!.id;
  const frame = (id: string, x: number, title: string, fill: string) => ({ id, type: 'frame', name: title, x, y: 0, width: 360, height: 240, fill, children: [{ id: `${id}-title`, type: 'text', text: title, x: 24, y: 28, width: 310, height: 70, fontSize: 28, fill: '#172554' }] });
  await rpc('batch', { docId: id, page: first, ops: [{ op: 'insert', node: frame('qa-a', 0, 'Propuesta de Ana', '#e4ebff') }, { op: 'insert', node: frame('qa-c', 420, 'Propuesta de Luis', '#e1f2e6') }] });
  await rpc('batch', { docId: id, page: second, ops: [{ op: 'insert', node: frame('qa-b', 0, 'Página independiente', '#fff0da') }] });
  browser = spawn(chromePath, ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${join(tmp, 'chrome')}`, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-extensions', '--window-size=1600,1000', 'about:blank'], { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  cdp = createCdp(browser.stdio[3] as Writable, browser.stdio[4] as Readable);
  const client = cdp;
  const errors: string[] = [];
  client.on('Runtime.exceptionThrown', p => errors.push(JSON.stringify(p)));
  const tab = async () => {
    const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method: string, params: Record<string, unknown> = {}) => client.send(method, params, String(sessionId));
    const evaluate = async <T>(expression: string): Promise<T> => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
      return (r.result as { value: T }).value;
    };
    const click = async (selector: string) => {
      await send('Page.bringToFront');
      const p = await evaluate<{ x: number; y: number }>(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw Error('Falta '+${JSON.stringify(selector)});el.scrollIntoView({block:'nearest'});const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...p });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...p });
    };
    const key = async (key: string, code: string, vk: number) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk }); };
    const shot = async (name: string) => { const { data } = await send('Page.captureScreenshot', { format: 'png' }); await writeFile(join(out, `${name}.png`), Buffer.from(String(data), 'base64')); };
    await send('Page.enable'); await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: origin });
    await until(() => evaluate<boolean>(`!!document.querySelector('[data-page-id="${first}"]') && !!document.querySelector('[data-jav-id="qa-a"]') && !!document.querySelector('[aria-label="Colaboración"]')`), 'editor cargado');
    return { id: String(targetId), send, evaluate, click, key, shot };
  };
  const a = await tab(), b = await tab();
  const name = async (t: typeof a, value: string) => {
    await t.click('[aria-label="Colaboración"]');
    await until(() => t.evaluate<boolean>(`Array.from(document.querySelectorAll('[role=menuitem]')).some(e=>e.textContent==='Personas')`), 'menú Personas');
    await t.evaluate(`Array.from(document.querySelectorAll('[role=menuitem]')).find(e=>e.textContent==='Personas').click()`);
    await until(() => t.evaluate<boolean>(`!!document.querySelector('[aria-label="Tu nombre"]')`), 'diálogo Personas');
    await t.click('[aria-label="Tu nombre"]');
    await t.evaluate(`document.querySelector('[aria-label="Tu nombre"]').select()`);
    await t.send('Input.insertText', { text: value });
    await delay(100);
    await t.click('[aria-label="Personas"] button[type=submit]');
    await t.shot(`name-${value}`);
    await until(() => t.evaluate<boolean>(`document.querySelector('[aria-label="Personas"]').textContent.includes(${JSON.stringify(`${value} (tú)`)})`), 'nombre confirmado');
    await t.click('[aria-label="Cerrar personas"]');
  };
  await name(a, 'Ana'); await name(b, 'Luis');
  await b.click(`[data-page-id="${second}"]`);
  await until(() => b.evaluate<boolean>(`document.querySelector('[data-page-id="${second}"]').getAttribute('aria-selected')==='true' && !!document.querySelector('[data-jav-id="qa-b"]')`), 'segunda página de Luis');
  assert.equal(await a.evaluate(`document.querySelector('[data-page-id="${first}"]').getAttribute('aria-selected')`), 'true');
  assert.equal(await a.evaluate(`!!document.querySelector('[data-jav-id="qa-a"]')`), true);
  await a.click('[data-layer-id="qa-a"]'); await b.click('[data-layer-id="qa-b"]');
  assert.equal(await a.evaluate(`document.querySelector('[data-layer-id="qa-a"]').getAttribute('aria-selected')`), 'true');
  assert.equal(await b.evaluate(`document.querySelector('[data-layer-id="qa-b"]').getAttribute('aria-selected')`), 'true');
  await a.shot('ana-first-page'); await b.shot('luis-second-page');
  await b.click(`[data-page-id="${first}"]`);
  await until(() => b.evaluate<boolean>(`!!document.querySelector('[data-layer-id="qa-c"]')`), 'Luis vuelve a primera página');
  await b.click('[data-layer-id="qa-c"]');
  const rename = async (t: typeof a, node: string, value: string) => {
    await t.click(`[data-layer-id="${node}"]`); await t.key('F2', 'F2', 113);
    await until(() => t.evaluate<boolean>(`!!document.querySelector('[aria-label="Renombrar capa"]')`), 'campo renombrar');
    await t.send('Input.insertText', { text: value }); await t.key('Enter', 'Enter', 13);
  };
  await rename(a, 'qa-a', 'Ana · edición compartida');
  await until(() => b.evaluate<boolean>(`document.querySelector('[data-layer-id="qa-a"]').textContent.includes('Ana · edición compartida')`), 'edición de Ana recibida por Luis');
  assert.equal(await b.evaluate(`document.querySelector('[data-layer-id="qa-c"]').getAttribute('aria-selected')`), 'true');
  await rename(b, 'qa-c', 'Luis · edición compartida');
  await until(() => a.evaluate<boolean>(`document.querySelector('[data-layer-id="qa-c"]').textContent.includes('Luis · edición compartida')`), 'edición de Luis recibida por Ana');
  assert.equal(await a.evaluate(`document.querySelector('[data-layer-id="qa-a"]').getAttribute('aria-selected')`), 'true');
  await a.shot('ana-shared-edits'); await b.shot('luis-shared-edits');
  await a.send('Page.bringToFront');
  const point = await a.evaluate<{ x: number; y: number; worldX: number; worldY: number }>(`(()=>{const r=document.querySelector('[aria-label="Canvas de diseño"]').getBoundingClientRect(),m=new DOMMatrix(getComputedStyle(document.querySelector('[data-jav-world]')).transform);const x=r.left+220,y=r.top+180;return {x,y,worldX:(x-r.left-m.e)/m.a,worldY:(y-r.top-m.f)/m.d}})()`);
  await Promise.all([a.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x - 70, y: point.y - 50 }), a.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y })]);
  const cursorDelta = async () => b.evaluate<number>(`(()=>{const span=Array.from(document.querySelectorAll('[aria-label="Presencia de personas"] span')).find(e=>e.textContent==='Ana');if(!span)return 1e9;const cursor=span.parentElement,m=new DOMMatrix(getComputedStyle(document.querySelector('[data-jav-world]')).transform);return Math.max(Math.abs(parseFloat(cursor.style.left)-(${point.worldX}*m.a+m.e)),Math.abs(parseFloat(cursor.style.top)-(${point.worldY}*m.d+m.f)))})()`);
  await until(async () => await cursorDelta() < 2, 'posición final del cursor recibida');
  const finalCursorError = await cursorDelta();
  await b.shot('luis-final-cursor');
  await client.send('Target.closeTarget', { targetId: a.id });
  await until(() => b.evaluate<boolean>(`!Array.from(document.querySelectorAll('[aria-label="Presencia de personas"] span')).some(e=>e.textContent==='Ana')`), 'cursor retirado al desconectar');
  await b.click('[aria-label="Colaboración"]');
  await b.evaluate(`Array.from(document.querySelectorAll('[role=menuitem]')).find(e=>e.textContent==='Personas').click()`);
  await until(() => b.evaluate<boolean>(`!!document.querySelector('[aria-label="Personas"]') && !document.querySelector('[aria-label="Personas"] ul').textContent.includes('Ana')`), 'persona retirada de lista');
  await b.shot('luis-after-disconnect');
  assert.deepEqual(errors, [], 'sin errores de JavaScript');
  const result = { passed: true, scope: 'Dos targets reales de Chrome; servidor y documentos aislados; sin proveedores de IA', independentPages: true, independentSelections: true, bidirectionalUiEdits: true, finalCursorErrorPx: finalCursorError, disconnectCleanup: true, screenshots: out };
  await writeFile(join(out, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  clearTimeout(deadline); cdp?.close();
  await stop(browser); await stop(server);
  await writeFile(join(out, 'server.log'), log);
  await rm(tmp, { recursive: true, force: true });
}
