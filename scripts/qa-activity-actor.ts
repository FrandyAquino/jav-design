/**
 * QA de navegador del tipo de actor de la actividad: editor real con servidor, documentos y estado privado
 * temporales; sin proveedores de IA (los «agentes» son lotes por `POST /api/rpc`, como un MCP externo).
 * Comprueba que crear/renombrar como persona (local y con nombre de agente) no se anuncia como agente y que un
 * lote de agente sí, en Capas (texto accesible), lienzo, barra y filtro de Actividad; también tras recargar
 * (reconexión) y al cambiar de documento. Capturas claro/oscuro y ancho/estrecho en `.factory/shots/activity-actor`.
 */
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
import { HEADER_ACTIONS } from './shots/headerActions.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = 4937, origin = `http://127.0.0.1:${port}`, instance = `actor-qa-${process.pid}`;
assertSafePorts({ 'QA actor de actividad': port });
await access(join(root, 'dist/index.html'));
const probe = createServer();
await new Promise<void>((done, fail) => { probe.once('error', fail); probe.listen(port, '127.0.0.1', done); });
await new Promise<void>(done => probe.close(() => done()));
const chromePath = findChrome(process.env, process.platform);
if (!chromePath) throw new Error('Chrome no está disponible; QA no ejecutada.');
const tmp = await mkdtemp(join(tmpdir(), 'jav-actor-browser-'));
const out = resolve('.factory/shots/activity-actor');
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
const deadline = setTimeout(() => { kill(browser, 'SIGKILL'); kill(server, 'SIGKILL'); }, 180_000);
const until = async (check: () => Promise<boolean>, what: string, timeout = 12_000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await check()) return; await delay(75); }
  throw new Error(`No se cumplió: ${what}`);
};
const rpc = async <T>(method: string, params: Record<string, unknown>): Promise<T> => {
  const response = await fetch(`${origin}/api/rpc`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jav-client': 'actor-qa' }, body: JSON.stringify({ method, params }), signal: AbortSignal.timeout(15_000) });
  const body = await response.json() as { ok: boolean; result: T; error?: string };
  if (!body.ok) throw new Error(`${method}: ${body.error}`);
  return body.result;
};
const results: Record<string, unknown> = {};
try {
  await until(async () => {
    if (server.exitCode !== null) throw new Error(`El servidor terminó: ${log}`);
    const health = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(1000) }).then(r => r.json(), () => null) as { instance?: string } | null;
    if (health && health.instance !== instance) throw new Error('El puerto pertenece a otra instancia.');
    return health?.instance === instance;
  }, 'servidor temporal', 20_000);
  const frame = (id: string, x: number, title: string, fill: string) => ({ id, type: 'frame', name: title, x, y: 0, width: 360, height: 240, fill });
  const { id: docB } = await rpc<{ id: string }>('createDocument', { name: 'Documento B', template: 'blank' });
  await rpc('batch', { docId: docB, agent: 'Jav Design', ops: [{ op: 'insert', node: frame('qa-b', 0, 'Frame de B', '#fff0da') }] });
  const { id: docA } = await rpc<{ id: string }>('createDocument', { name: 'Documento A', template: 'blank' });
  await rpc('openDocument', { id: docA });
  // Preparación firmada como sistema: no cuenta como agente ni como persona.
  await rpc('batch', { docId: docA, agent: 'Jav Design', ops: [{ op: 'insert', node: frame('qa-a', 0, 'Reserva', '#e4ebff') }, { op: 'insert', node: frame('qa-c', 420, 'Confirmación', '#e1f2e6') }] });

  browser = spawn(chromePath, ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${join(tmp, 'chrome')}`, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-extensions', '--window-size=1600,1000', 'about:blank'], { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  cdp = createCdp(browser.stdio[3] as Writable, browser.stdio[4] as Readable);
  const client = cdp;
  const errors: string[] = [];
  client.on('Runtime.exceptionThrown', p => errors.push(JSON.stringify(p)));
  const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method: string, params: Record<string, unknown> = {}) => client.send(method, params, String(sessionId));
  const evaluate = async <T>(expression: string): Promise<T> => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return (r.result as { value: T }).value;
  };
  const click = async (selector: string) => {
    const p = await evaluate<{ x: number; y: number }>(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw Error('Falta '+${JSON.stringify(selector)});el.scrollIntoView({block:'nearest'});const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...p });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...p });
  };
  const key = async (key: string, code: string, vk: number) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk }); };
  const shot = async (name: string) => { const { data } = await send('Page.captureScreenshot', { format: 'png' }); await writeFile(join(out, `${name}.png`), Buffer.from(String(data), 'base64')); };
  const viewport = (width: number, height: number) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const theme = async (value: 'light' | 'dark') => {
    await evaluate(`(()=>{const k="jav.editorPrefs";const prev=JSON.parse(localStorage.getItem(k)??"{}")||{};localStorage.setItem(k,JSON.stringify({v:1,motion:"system",...prev,theme:${JSON.stringify(value)}}));window.dispatchEvent(new StorageEvent("storage",{key:k}));return true})()`);
    await delay(150);
  };
  const load = async (node: string) => {
    await send('Page.navigate', { url: origin + '/?view=editor' });
    await until(() => evaluate<boolean>(`!!document.querySelector('[data-layer-id="${node}"]') && !!document.querySelector('${HEADER_ACTIONS}')`), `editor cargado con ${node}`);
  };
  /** Estado visible del anuncio de agente para una capa: texto accesible de la fila, punto, destello en el lienzo y barra. */
  const announced = (node: string) => evaluate<{ label: string; dot: boolean; flash: boolean; toolbar: string | null }>(`(()=>{
    const row=document.querySelector('[data-layer-id="${node}"]');
    const label=row?Array.from(row.querySelectorAll('.sr-only')).map(e=>e.textContent).join(' '):'';
    const dot=!!row?.querySelector('[data-tip="Editado por un agente"]');
    const flash=document.querySelectorAll('.jav-flash').length>0;
    const status=document.querySelector('[aria-label="Agentes"]')?.parentElement?.querySelector('[role="img"]:not([hidden])');
    return {label,dot,flash,toolbar:status?status.getAttribute('aria-label'):null};
  })()`);
  const assertQuiet = async (node: string, what: string, agentOnToolbar: string | string[] | null = null) => {
    // El destello dura 2,6 s: se observa la ventana entera.
    for (let i = 0; i < 6; i++) {
      const s = await announced(node);
      assert.ok(!s.label.includes('editada por un agente') && !s.dot && !s.flash && (s.toolbar === null || [agentOnToolbar].flat().includes(s.toolbar)), `${what}: ${JSON.stringify(s)}`);
      await delay(150);
    }
    return announced(node);
  };
  const rename = async (node: string, value: string) => {
    await click(`[data-layer-id="${node}"]`); await key('F2', 'F2', 113);
    await until(() => evaluate<boolean>(`!!document.querySelector('[aria-label="Renombrar capa"]')`), 'campo renombrar');
    await evaluate(`document.querySelector('[aria-label="Renombrar capa"]').select()`);
    await send('Input.insertText', { text: value }); await key('Enter', 'Enter', 13);
    await until(() => evaluate<boolean>(`document.querySelector('[data-layer-id="${node}"]')?.textContent.includes(${JSON.stringify(value)})`), `renombrado ${value}`);
  };
  const openActivity = async () => {
    if (await evaluate<boolean>(`!!document.querySelector('[aria-label="Ver actividad del documento"]')`)) {
      await click('[aria-label="Ver actividad del documento"]');
    } else {
      await click('[aria-label="Agentes"]');
      await until(() => evaluate<boolean>(`Array.from(document.querySelectorAll('[role^="menuitem"]')).some(e=>e.textContent.includes('Abrir chat con agentes'))`), 'menú Agentes');
      await evaluate(`Array.from(document.querySelectorAll('[role^="menuitem"]')).find(e=>e.textContent.includes('Abrir chat con agentes')).click()`);
      await until(() => evaluate<boolean>(`!!document.querySelector('[aria-label="Ver actividad del documento"]')`), 'pestaña Agente');
      await click('[aria-label="Ver actividad del documento"]');
    }
    await until(() => evaluate<boolean>(`!!document.querySelector('.jav-activity')`), 'Actividad abierta');
  };
  const counts = () => evaluate<string>(`document.querySelector('.jav-activity-bar')?.textContent ?? ''`);
  const peopleCount = async () => Number(/Personas · (\d+)/.exec(await counts())?.[1] ?? NaN);
  const agentCount = async () => Number(/Agentes · (\d+)/.exec(await counts())?.[1] ?? NaN);
  const joinPeople = async (name: string) => {
    await click(HEADER_ACTIONS);
    for (const label of ['Colaboración', 'Personas']) {
      const selector = `[role="menuitem"][aria-label="${label}"]`;
      await until(() => evaluate<boolean>(`!!document.querySelector('${selector}')?.getClientRects().length`), label);
      await click(selector);
    }
    await until(() => evaluate<boolean>(`!!document.querySelector('[aria-label="Tu nombre"]')`), 'diálogo Personas');
    await click('[aria-label="Tu nombre"]');
    await evaluate(`document.querySelector('[aria-label="Tu nombre"]').select()`);
    await send('Input.insertText', { text: name });
    await delay(100);
    await click('[aria-label="Personas"] button[type=submit]');
    await until(() => evaluate<boolean>(`document.querySelector('[aria-label="Personas"]').textContent.includes(${JSON.stringify(`${name} (tú)`)})`), 'nombre confirmado');
    await click('[aria-label="Cerrar personas"]');
  };

  await send('Page.enable'); await send('Runtime.enable');
  await viewport(1600, 1000);
  await load('qa-a');
  await theme('light');

  // 1. Persona local («Tú»): renombrar y crear (duplicar con ⌘D crea una capa nueva).
  await rename('qa-a', 'Reserva revisada');
  results.localRename = await assertQuiet('qa-a', 'renombrar como persona local');
  await click('[data-layer-id="qa-c"]');
  const before = await evaluate<number>(`document.querySelectorAll('[data-layer-id]').length`);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68, modifiers: process.platform === 'darwin' ? 4 : 2 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68, modifiers: process.platform === 'darwin' ? 4 : 2 });
  await until(() => evaluate<boolean>(`document.querySelectorAll('[data-layer-id]').length > ${before}`), 'capa creada por la persona');
  const created = await evaluate<string>(`Array.from(document.querySelectorAll('[data-layer-id]')).map(e=>e.getAttribute('data-layer-id')).find(id=>!['qa-a','qa-c'].includes(id))`);
  results.localCreate = await assertQuiet(created, 'crear como persona local');
  await shot('light-wide-human-local');

  // 2. Persona con nombre de agente (remota en la presencia de personas).
  await joinPeople('Claude · Diseñador');
  await rename('qa-c', 'Confirmación revisada');
  results.namedHumanRename = await assertQuiet('qa-c', 'renombrar como persona llamada como un agente');

  // 3. Agente real por el RPC, firmando además como si fuera una persona.
  await rpc('batch', { docId: docA, agent: 'Persona: Claude · Diseñador', ops: [{ op: 'update', id: 'qa-c', props: { name: 'Confirmación (agente)' } }] });
  await until(async () => (await announced('qa-c')).label.includes('editada por un agente'), 'anuncio de agente en Capas', 4000);
  const agentState = await announced('qa-c');
  assert.ok(agentState.dot && agentState.flash, `anuncio visible del agente: ${JSON.stringify(agentState)}`);
  assert.equal(agentState.toolbar, 'Persona: Claude · Diseñador trabajando');
  results.agentCommit = agentState;
  await shot('light-wide-agent-flash');
  assert.ok(!(await announced('qa-a')).label.includes('editada por un agente'), 'la capa de la persona no se anuncia');

  // 4. Filtro de Actividad: 3 de la persona (renombrar, duplicar, renombrar) y 1 de agente; el sistema solo en Todo.
  await openActivity();
  await until(async () => await peopleCount() === 3 && await agentCount() === 1, `recuentos de Actividad (${await counts()})`);
  results.activityCounts = await counts();
  // «Actividad de agentes» (línea de tiempo de la sesión) solo lista el lote del agente.
  const timelineCount = () => evaluate<number>(`Number(/Actividad de agentes · (\\d+)/.exec(document.querySelector('.jav-activity')?.textContent ?? '')?.[1] ?? 0)`);
  await until(async () => await timelineCount() === 1, 'línea de tiempo con solo el agente');
  results.agentTimeline = await timelineCount();
  await shot('light-wide-activity');
  await theme('dark');
  await shot('dark-wide-activity');

  // 5. Reconexión: recargar repone el historial con su actor; nada destella de nuevo.
  await load('qa-a');
  await openActivity();
  await until(async () => await peopleCount() === 3 && await agentCount() === 1, `recuentos tras recargar (${await counts()})`);
  results.afterReload = await counts();
  // La barra puede seguir nombrando al agente real (su lote tiene menos de 8 s); nunca a la persona.
  for (const node of ['qa-a', 'qa-c', created]) await assertQuiet(node, `tras recargar ${node}`, 'Persona: Claude · Diseñador trabajando');
  await viewport(900, 900);
  await delay(300);
  await shot('dark-narrow-after-reload');

  // 6. Cambio de documento: el agente en B se anuncia en B; volver a A conserva los recuentos de A.
  await rpc('openDocument', { id: docB });
  await until(() => evaluate<boolean>(`!!document.querySelector('[data-layer-id="qa-b"]')`), 'documento B');
  await rename('qa-b', 'B por persona');
  await assertQuiet('qa-b', 'persona en B', 'Persona: Claude · Diseñador trabajando');
  await rpc('batch', { docId: docB, agent: 'Codex', ops: [{ op: 'update', id: 'qa-b', props: { name: 'B por agente' } }] });
  await until(async () => (await announced('qa-b')).label.includes('editada por un agente'), 'anuncio de agente en B', 4000);
  await until(async () => await peopleCount() === 1 && await agentCount() === 1, `recuentos de B (${await counts()})`);
  results.docB = { state: await announced('qa-b'), counts: await counts() };
  await theme('light');
  await shot('light-narrow-doc-b-agent');
  await rpc('openDocument', { id: docA });
  await until(() => evaluate<boolean>(`!!document.querySelector('[data-layer-id="qa-a"]')`), 'vuelta a A');
  await until(async () => await peopleCount() === 3 && await agentCount() === 1, `recuentos de A al volver (${await counts()})`);
  results.backToA = await counts();
  await assertQuiet('qa-a', 'volver a A', ['Codex trabajando', 'Persona: Claude · Diseñador trabajando']);
  await theme('dark');
  await viewport(1600, 1000);
  await delay(300);
  await shot('dark-wide-back-to-a');

  assert.deepEqual(errors, [], 'sin errores de JavaScript');
  const result = { passed: true, scope: 'Un target real de Chrome; servidor, documentos y estado privado temporales; agentes simulados por RPC, sin proveedores de IA', ...results, screenshots: out };
  await writeFile(join(out, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  clearTimeout(deadline); cdp?.close();
  await stop(browser); await stop(server);
  await writeFile(join(out, 'server.log'), log);
  await rm(tmp, { recursive: true, force: true });
}
