/**
 * Proveedor fixture + conversor, sandbox, editor, WS, MCP y persistencia reales.
 * No ejecuta modelos ni acredita un proveedor de Internet o Electron.
 * Requiere rebuild explícito: npm run build && npx tsx scripts/check-sprint15.ts --port 4994
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { assertSafePorts } from './safePorts.ts';
import { findChrome } from './benchmark/chrome.ts';
import { LiveBrowser, until } from './sprint16/liveBrowser.ts';
import { clickText as clickTextNow } from './sprint16/teamUi.ts';
import type { JavDocument, JavNode } from '../src/core/model/types.ts';
import type { RegistryPreviewView, RegistrySubscriptionView } from '../src/core/registries/protocol.ts';

const root = resolve(import.meta.dirname, '..');
const portAt = process.argv.indexOf('--port'), port = portAt < 0 ? 4994 : Number(process.argv[portAt + 1]), debugPort = port + 1000;
assertSafePorts({ server: port, chrome: debugPort });
assert.ok(existsSync(join(root, 'dist/index.html')), 'Compila explícitamente el editor actual antes de la aceptación.');
const out = join(root, '.factory/sprint15-acceptance', new Date().toISOString().replace(/[:.]/g, '-')); mkdirSync(out, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'jav-s15-acceptance-')), docs = join(temp, 'documents'), fixture = join(temp, 'provider.json'); mkdirSync(docs);
writeFileSync(fixture, JSON.stringify({ revision: 1 }));
const base = `http://127.0.0.1:${port}`, url = 'https://registry-fixture.example/r/registry.json';
const children: ChildProcess[] = [];
let browser: LiveBrowser | undefined, client: Client | undefined, transport: StdioClientTransport | undefined, server: ChildProcess | undefined;
const evidence: { name: string; passed: boolean; detail?: string }[] = [];
const check = (name: string, value: unknown, detail?: string) => { assert.ok(value, name); evidence.push({ name, passed: true, ...(detail ? { detail } : {}) }); };
const env: Record<string, string> = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: temp, TMPDIR: temp, LANG: 'es_ES.UTF-8', JAV_PORT: String(port), JAV_DOCS_DIR: docs, JAV_PRIVATE_DIR: join(temp, 'private'), JAV_SKILLS_DIR: join(temp, 'skills'), JAV_FONTS_OFFLINE: '1', JAV_SPAWN: '0', JAV_S15_FIXTURE_FILE: fixture, CHROME_PATH: findChrome(), JAV_INSTANCE_ID: `s15-${process.pid}` };
function kill(child: ChildProcess | undefined) { if (!child || child.exitCode !== null || child.signalCode !== null) return; try { if (child.pid) process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } }
async function freePort(value: number) { const probe = createServer(); probe.listen(value, '127.0.0.1'); await once(probe, 'listening'); await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve())); }
async function rpc<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const response = await fetch(base + '/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jav-client': 'sprint15-acceptance' }, body: JSON.stringify({ method, params }), signal: AbortSignal.timeout(30_000) });
  const data = await response.json() as { ok: boolean; result: T; error?: string }; assert.ok(data.ok, `${method}: ${data.error}`); return data.result;
}
function spawnServer() {
  const child = spawn(process.execPath, ['--import', 'tsx', '--import', './scripts/sprint15/fixture-loader.mjs', 'src/server/main.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  children.push(child); for (const stream of [child.stdout!, child.stderr!]) stream.on('data', data => appendFileSync(join(out, 'server.log'), String(data)));
  return child;
}
async function ready(child: ChildProcess) {
  await until(async () => { if (child.exitCode !== null || child.signalCode !== null) throw new Error('Servidor terminó: consulta server.log'); return fetch(base + '/api/health', { signal: AbortSignal.timeout(1000) }).then(r => r.ok, () => false); }, 25_000, 'servidor aislado');
}
async function tool<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const response = await client!.callTool({ name, arguments: args }, undefined, { timeout: 45_000 });
  const content = response.content as { type: string; text?: string }[];
  const text = content.filter(c => c.type === 'text').map(c => c.text ?? '').join('\n');
  assert.ok(!response.isError, `${name}: ${text}`);
  return JSON.parse(text) as T;
}
async function textTool(name: string, args: Record<string, unknown>): Promise<string> {
  const response = await client!.callTool({ name, arguments: args }, undefined, { timeout: 45_000 });
  assert.ok(!response.isError, name);
  return (response.content as { type: string; text?: string }[]).filter(c => c.type === 'text').map(c => c.text ?? '').join('\n');
}
async function pngTool(args: Record<string, unknown>): Promise<string> {
  const response = await client!.callTool({ name: 'jav_export_image', arguments: args }, undefined, { timeout: 45_000 });
  const content = response.content as { type: string; text?: string; data?: string; mimeType?: string }[];
  assert.ok(!response.isError, content.map(c => c.text).join(' '));
  const png = content.find(c => c.type === 'image' && c.mimeType === 'image/png'); assert.ok(png?.data); return png.data;
}
async function pngMetrics(data: string) {
  return browser!.evaluate<{ width: number; height: number; background: number[]; titleBox: number[] }>(`(async()=>{const image=new Image();image.src='data:image/png;base64,'+${JSON.stringify(data)};await image.decode();const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;const index=(80*canvas.width+10)*4;let left=Infinity,top=Infinity,right=-1,bottom=-1;for(let y=0;y<Math.min(60,canvas.height);y++)for(let x=0;x<canvas.width;x++){const i=(y*canvas.width+x)*4;if(pixels[i]<80&&pixels[i+1]<110&&pixels[i+2]>80&&pixels[i+2]<190&&pixels[i+3]>240){left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);}}return {width:canvas.width,height:canvas.height,background:[...pixels.slice(index,index+4)],titleBox:[left,top,right,bottom]};})()`);
}
async function job(action: string, params: Record<string, unknown>): Promise<RegistryPreviewView> {
  const start = await tool<{ jobId: string }>('jav_registry', { action, ...params });
  let result: RegistryPreviewView | undefined;
  await until(async () => { const value = await tool<{ state: string; result?: RegistryPreviewView; error?: string }>('jav_registry', { action: 'job', jobId: start.jobId }); if (value.state === 'error' || value.state === 'cancelled') throw Error(value.error ?? value.state); result = value.result; return value.state === 'done'; }, 185_000, `registry ${action}`);
  assert.ok(result); return result;
}
async function screen(name: string) {
  if (['02-preview', '03-conflict', '04-resolved'].includes(name)) await browser!.evaluate(`document.querySelector('[aria-label="Vista previa del registry"]')?.scrollIntoView({block:'start'})`);
  const shot = await browser!.send('Page.captureScreenshot', { format: 'png' }) as { data: string }; writeFileSync(join(out, `${name}.png`), Buffer.from(shot.data, 'base64'));
}
async function clickText(page: LiveBrowser, text: string) {
  await until(() => page.evaluate<boolean>(`(()=>{const e=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()===${JSON.stringify(text)});return !!e&&!e.disabled&&e.getClientRects().length>0;})()`), 5000, `control ${text}`);
  await clickTextNow(page, text);
}
async function input(selector: string, value: string) { await browser!.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Campo ausente');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`); }
async function waitUi(expression: string, name: string, timeout = 20_000) {
  await until(async () => {
    const error = await browser!.evaluate<string | null>(`document.querySelector('[data-jav-registries] [role="alert"]')?.textContent??null`);
    if (error) throw Error(`UI ${name}: ${error}`);
    return browser!.evaluate<boolean>(expression);
  }, timeout, name);
}
async function openDialog() {
  await browser!.evaluate(`(()=>{const e=[...document.querySelectorAll('[role="tab"],button')].find(e=>e.textContent.trim()==='Librerías');if(!e)throw Error('Tab Librerías ausente');e.click();})()`);
  await until(() => browser!.evaluate<boolean>(`[...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='Importar registry de shadcn…')`), 5000, 'Librerías');
  await clickText(browser!, 'Importar registry de shadcn…'); await waitUi(`!!document.querySelector('[data-jav-registries][open]')`, 'diálogo registry');
}
async function acceptPartial() { await browser!.evaluate(`(()=>{const e=document.querySelector('[aria-label="Vista previa del registry"] input[type="checkbox"]');if(e&&!e.checked)e.click();})()`); }
function flatten(nodes: JavNode[]): JavNode[] { return nodes.flatMap(n => [n, ...flatten(n.children ?? [])]); }
async function nodes(docId: string, ids?: string[]): Promise<JavNode[]> { return (await tool<{ nodes: JavNode[] }>('jav_get_nodes', { docId, ...(ids ? { ids } : {}), depth: 12 })).nodes; }
async function stopServer() {
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  server.kill('SIGTERM'); let timer: ReturnType<typeof setTimeout> | undefined;
  try { await Promise.race([once(server, 'exit'), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Servidor no cerró limpiamente')), 15_000); })]); }
  finally { clearTimeout(timer); }
}
try {
  await Promise.all([freePort(port), freePort(debugPort)]);
  server = spawnServer(); await ready(server);
  const consumer = await rpc<{ id: string }>('createDocument', { name: 'Consumidor Sprint 15', template: 'blank' });
  const chrome = spawn(env.CHROME_PATH!, ['--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${join(temp, 'chrome')}`, '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', '--window-size=1440,1000', base], { env, stdio: 'ignore', detached: true }); children.push(chrome);
  browser = await LiveBrowser.connect(debugPort);
  await until(async () => (await rpc<{ editorConnected: boolean }>('health')).editorConnected, 20_000, 'editor conectado');
  client = new Client({ name: 'sprint15-acceptance', version: '1' });
  transport = new StdioClientTransport({ command: process.execPath, args: ['--import', 'tsx', 'src/server/mcp.ts'], cwd: root, env: { ...env, JAV_MCP_AUTOSTART: '0', JAV_AGENT_NAME: 'Sprint15 Acceptance' }, stderr: 'pipe' });
  transport.stderr?.on('data', data => appendFileSync(join(out, 'mcp.log'), String(data))); await client.connect(transport);
  const listed = await client.listTools(); check('MCP anuncia lectura y gestión de registries', listed.tools.some(t => t.name === 'jav_registry') && listed.tools.some(t => t.name === 'jav_list_registries'));
  await openDialog(); await input('[data-jav-registries] input', url); await clickText(browser, 'Explorar registry');
  await waitUi(`!!document.querySelector('[aria-label="Catálogo del registry"]')`, 'catálogo real'); await screen('01-catalog');
  await clickText(browser, 'Seleccionar todo'); await clickText(browser, 'Convertir y previsualizar');
  await waitUi(`!!document.querySelector('[aria-label="Vista previa del registry"] iframe')`, 'conversión React real a capas', 185_000); await screen('02-preview');
  const sourcePreview = await browser.evaluate<string>(`document.querySelector('[aria-label="Vista previa del registry"] img').src.split(',')[1]`);
  const sourceMetrics = await pngMetrics(sourcePreview); writeFileSync(join(out, 'source.png'), Buffer.from(sourcePreview, 'base64'));
  check('UI muestra resultado nativo aislado', await browser.evaluate<boolean>(`document.querySelector('[aria-label="Vista previa del registry"] iframe')?.getAttribute('sandbox')===''`));
  await acceptPartial(); await clickText(browser, 'Importar kit editable'); await waitUi(`document.querySelector('[data-jav-registries]')?.textContent.includes('Kit guardado.')===true`, 'kit guardado');
  const listing = await tool<{ subscriptions: RegistrySubscriptionView[] }>('jav_list_registries'); assert.equal(listing.subscriptions.length, 1); const subscription = listing.subscriptions[0]!;
  await tool('jav_registry', { action: 'configure', id: subscription.id, revision: subscription.revision, patch: { policy: 'paused' } });
  await clickText(browser, 'Cerrar');
  const kitNodes = flatten(await nodes(subscription.docId)); const component = kitNodes.find(n => n.reusable); const title = kitNodes.find(n => n.type === 'text' && n.text === 'Registry revisión 1');
  check('Conversión produjo componentes y texto editables, no una captura', component && title && !kitNodes.some(n => n.type === 'image')); assert.ok(component && title);
  check('Dimensiones fuente y capas coinciden a un píxel', Math.abs(sourceMetrics.width - Number(component.width)) <= 1 && Math.abs(sourceMetrics.height - Number(component.height)) <= 1 && sourceMetrics.width === 320 && sourceMetrics.height === 160);
  check('Tipografía y pintura conservan valores declarados', title.fontFamily === 'Inter' && title.fontSize === 24 && kitNodes.some(n => typeof n.fill === 'string' && n.fill.toLowerCase() === '#eff6ff'));
  const html = await textTool('jav_export_html', { docId: subscription.docId, id: component.id });
  const react = await textTool('jav_export_react', { docId: subscription.docId, id: component.id });
  check('Exportación HTML y React real conserva texto nativo sin código del registry', html.includes('Registry revisión 1') && react.includes('Registry revisión 1') && !html.includes('registry-fixture.example') && !html.includes('__JAV_MODULE__') && !react.includes('__JAV_MODULE__'));
  writeFileSync(join(out, 'component.html'), html); writeFileSync(join(out, 'component-react.txt'), react);
  const libraries = await tool<{ units: { id: string }[] }>('jav_list_libraries', { docId: consumer.id, library: subscription.libraryId }); check('Kit integra catálogo de librerías existente', libraries.units.some(u => u.id === component.id));
  const used = await tool<{ added: { id: string; original: string }[] }>('jav_library', { docId: consumer.id, action: 'use', library: subscription.libraryId, components: [component.id] }); const copyId = used.added.find(a => a.original === component.id)?.id ?? used.added[0]?.id; assert.ok(copyId);
  await tool('jav_batch_design', { docId: consumer.id, ops: [{ op: 'insert', node: { id: 's15-instance', type: 'instance', ref: copyId, width: 320, height: 160, x: 60, y: 60 } }] });
  const exported = await pngTool({ id: 's15-instance', format: 'png', scale: 1 }); writeFileSync(join(out, 'export.png'), Buffer.from(exported, 'base64'));
  const exportMetrics = await pngMetrics(exported);
  check('Export PNG coincide con dimensiones y color de origen', exportMetrics.width === sourceMetrics.width && exportMetrics.height === sourceMetrics.height && exportMetrics.background.every((v,i) => Math.abs(v-sourceMetrics.background[i]!) <= 1));
  check('Geometría de texto en export PNG coincide a un píxel', sourceMetrics.titleBox.every((v,i) => Number.isFinite(v) && Math.abs(v-exportMetrics.titleBox[i]!) <= 1), JSON.stringify({source:sourceMetrics.titleBox,export:exportMetrics.titleBox}));
  writeFileSync(join(out, 'fidelity.json'), JSON.stringify({ source: sourceMetrics, exported: exportMetrics }, null, 2));
  const copied = flatten(await nodes(consumer.id, [copyId])); const copyTitle = copied.find(n => n.type === 'text' && n.text === 'Registry revisión 1'); assert.ok(copyTitle);
  await tool('jav_batch_design', { docId: consumer.id, ops: [{ op: 'update', id: `s15-instance/${copyTitle.id}`, props: { text: 'Personalización de instancia' } }] });
  await tool('jav_batch_design', { docId: subscription.docId, ops: [{ op: 'update', id: title.id, props: { text: 'Texto local del kit' } }] });
  writeFileSync(fixture, JSON.stringify({ revision: 2 }));
  await openDialog(); await clickText(browser, 'Kits sincronizados'); await clickText(browser, 'Sincronizar ahora');
  await waitUi(`!!document.querySelector('[aria-label="Vista previa del registry"] select')`, 'conflicto real de tres versiones', 185_000); await screen('03-conflict');
  await browser.evaluate(`(()=>{for(const e of document.querySelectorAll('[aria-label="Vista previa del registry"] select')){e.value='remote';e.dispatchEvent(new Event('change',{bubbles:true}));}})()`); await clickText(browser, 'Revisar combinación');
  await waitUi(`document.querySelector('[aria-label="Vista previa del registry"]')&&!document.querySelector('[aria-label="Vista previa del registry"] select')`, 'conflicto resuelto'); await acceptPartial(); await screen('04-resolved');
  await clickText(browser, 'Aplicar actualización'); await waitUi(`document.querySelector('[data-jav-registries]')?.textContent.includes('Kit guardado.')===true`, 'actualización aplicada'); await clickText(browser, 'Cerrar');
  check('Sincronización actualiza el componente consumidor', flatten(await nodes(consumer.id, [copyId])).some(n => n.text === 'Registry revisión 2'));
  const instance = (await nodes(consumer.id, ['s15-instance']))[0]!;
  check('Override de instancia se conserva', Object.values(instance.overrides ?? {}).some(p => p.text === 'Personalización de instancia'));
  await screen('05-consumer');
  await tool('jav_undo', { docId: consumer.id });
  check('Un undo revierte actualización del consumidor', flatten(await nodes(consumer.id, [copyId])).some(n => n.text === 'Registry revisión 1'));
  check('Undo conserva override anterior', Object.values((await nodes(consumer.id, ['s15-instance']))[0]!.overrides ?? {}).some(p => p.text === 'Personalización de instancia'));
  const redoPreview = await job('check', { id: subscription.id }); check('Paridad MCP prepara actualización tras undo', redoPreview.consumers.some(c => c.docId === consumer.id && c.changed && !c.error));
  assert.equal(redoPreview.conflicts.length, 0); await tool('jav_registry', { action: 'install', token: redoPreview.token, acceptPartial: true });
  const beforeRestart = JSON.stringify(await nodes(consumer.id, ['s15-instance', copyId]));
  const firstPid = server.pid; await stopServer(); server = spawnServer(); await ready(server);
  await browser.send('Page.reload'); await until(async () => (await rpc<{ editorConnected: boolean }>('health')).editorConnected, 20_000, 'editor después de reiniciar');
  check('Reinicio usa nuevo proceso y conserva capas/overrides', firstPid !== server.pid && JSON.stringify(await nodes(consumer.id, ['s15-instance', copyId])) === beforeRestart);
  const afterRestart = await job('check', { id: subscription.id }); check('Reinicio conserva la base efectiva de sincronización', afterRestart.conflicts.length === 0 && afterRestart.consumers.every(c => !c.error && !c.conflicts.length));
  const count = (await tool<{ subscriptions: RegistrySubscriptionView[] }>('jav_list_registries')).subscriptions.length;
  const same = await job('prepare', { references: ['https://registry-fixture.example/r/card.json'] }); await tool('jav_registry', { action: 'install', token: same.token, acceptPartial: true });
  check('Reimportación idéntica no duplica suscripciones', (await tool<{ subscriptions: RegistrySubscriptionView[] }>('jav_list_registries')).subscriptions.length === count);
  writeFileSync(fixture, JSON.stringify({ revision: 2, unavailable: true }));
  const failed = await tool<{ jobId: string }>('jav_registry', { action: 'check', id: subscription.id });
  let failedState = ''; await until(async () => { failedState = (await tool<{ state: string }>('jav_registry', { action: 'job', jobId: failed.jobId })).state; return failedState !== 'running'; }, 30_000, 'fallo proveedor');
  check('Caída del proveedor conserva kit utilizable', failedState === 'error' && flatten(await nodes(subscription.docId)).some(n => n.text === 'Registry revisión 2'));
  await screen('06-persisted'); await stopServer();
  const persisted = JSON.parse(readFileSync(join(docs, `${consumer.id}.jav`), 'utf8')) as JavDocument;
  check('Persistencia final contiene instancia nativa', flatten(persisted.pages.flatMap(p => p.children)).some(n => n.id === 's15-instance' && n.type === 'instance'));
  writeFileSync(join(out, 'result.json'), JSON.stringify({ ok: true, provider: 'fixture HTTP exclusivamente en harness', converter: 'React/Chrome real', modelExecution: 'ninguna', nativeAcceptance: false, evidence, subscriptionId: subscription.id, docId: consumer.id, screenshotFiles: ['01-catalog.png','02-preview.png','03-conflict.png','04-resolved.png','05-consumer.png','06-persisted.png'] }, null, 2));
  console.log(JSON.stringify({ ok: true, checks: evidence.length, out }));
} catch (error) {
  writeFileSync(join(out, 'result.json'), JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error), evidence }, null, 2));
  await screen('failure').catch(() => {});
  cpSync(docs, join(out, 'failure-documents'), { recursive: true });
  throw error;
} finally {
  await client?.close().catch(() => {}); browser?.close();
  if (transport?.pid) { try { process.kill(transport.pid, 'SIGKILL'); } catch {} }
  for (const child of children.toReversed()) kill(child);
  rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
