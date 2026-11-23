import { nativeOwnedProcesses, type NativeProcessRow } from './sprint15/nativeProcesses.ts';
/** Aceptación acotada de la app macOS real: HTTPS público, UI/MCP empaquetados y datos temporales. */
import assert from 'node:assert/strict';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { assertSafePorts } from './safePorts.ts';
import { nativeSmokeArgs } from './desktop-smoke-args.ts';
import { LiveBrowser, until } from './sprint16/liveBrowser.ts';
import type { JavDocument, JavNode } from '../src/core/model/types.ts';
import type { RegistryPreviewView, RegistrySubscriptionView } from '../src/core/registries/protocol.ts';

const root = resolve(import.meta.dirname, '..');
const option = (name: string) => { const i = process.argv.indexOf('--' + name); return i < 0 ? undefined : process.argv[i + 1]; };
assert.equal(process.platform, 'darwin', 'Esta aceptación requiere macOS nativo.');
assert.equal(process.arch, 'arm64', 'Esta aceptación corresponde a macOS arm64.');
const appPath = resolve(option('app') ?? join(root, 'release/mac-arm64/Jav Design.app'));
const executable = join(appPath, 'Contents/MacOS/Jav Design'), resources = join(appPath, 'Contents/Resources');
for (const file of [executable, join(resources, 'app.asar'), join(resources, 'server/server.mjs'), join(resources, 'server/mcp.mjs'), join(resources, 'editor/index.html'), join(resources, 'server/node_modules/esbuild-wasm/esbuild.wasm'), join(resources, 'server/node_modules/esbuild-wasm/lib/browser.js'), join(resources, 'server/node_modules/tailwindcss/dist/lib.js')]) assert.ok(existsSync(file), `Falta artefacto: ${file}`);
const port = Number(option('port') ?? 5014), debugPort = port + 1000;
assertSafePorts({ server: port, electron: debugPort });
const base = `http://127.0.0.1:${port}`, registryUrl = option('registry') ?? 'https://ui.shadcn.com/r/styles/new-york-v4/badge.json';
const temp = mkdtempSync(join(tmpdir(), 'jav-s15-native-'));
const out = join(root, '.factory/sprint15-desktop', new Date().toISOString().replace(/[:.]/g, '-')); mkdirSync(out, { recursive: true });
const dirs = Object.fromEntries(['documents', 'user-data', 'private', 'fonts', 'skills', 'models', 'downloads', 'exports'].map(name => { const path = join(temp, name); mkdirSync(path); return [name, path]; }));
const env: Record<string, string> = {
  PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: temp, TMPDIR: temp, LANG: 'es_ES.UTF-8', SHELL: '/bin/zsh',
  JAV_PORT: String(port), JAV_DOCS_DIR: dirs.documents!, JAV_USER_DATA_DIR: dirs['user-data']!, JAV_PRIVATE_DIR: dirs.private!,
  JAV_FONTS_CACHE_DIR: dirs.fonts!, JAV_FONTS_OFFLINE: '1', JAV_SKILLS_DIR: dirs.skills!, JAV_MODELS_DIR: dirs.models!,
  JAV_SMOKE_DOWNLOAD_DIR: dirs.downloads!, JAV_EXPORT_SANDBOX: dirs.exports!, JAV_ALLOW_DEBUG: '1', JAV_REUSE: '0', JAV_SPAWN: '0',
};
function processes(): NativeProcessRow[] {
  return execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,lstart=,command='], { encoding: 'utf8' }).trim().split('\n').flatMap(line => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\w+\s+\w+\s+\d+\s+[\d:]+\s+\d{4})\s+(.+)$/.exec(line); return m ? [{ pid: Number(m[1]), parent: Number(m[2]), started: m[3]!, command: m[4]! }] : [];
  });
}
const artifactProcesses = () => processes().filter(p => p.pid !== process.pid && p.command.includes(appPath + '/Contents/'));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function assertFree(value: number) { const server = createServer(); server.listen(value, '127.0.0.1'); await once(server, 'listening'); await new Promise<void>((done, reject) => server.close(error => error ? reject(error) : done())); }
let app: ChildProcess | undefined, browser: LiveBrowser | undefined, client: Client | undefined, transport: StdioClientTransport | undefined;
const knownProcesses = new Map<number, NativeProcessRow>();
const remember = (pid: number) => { const row = processes().find(p => p.pid === pid); if (row) knownProcesses.set(pid, row); };
const ownedProcesses = () => { const rows = nativeOwnedProcesses(processes(), knownProcesses, temp); for (const row of rows) knownProcesses.set(row.pid, row); return rows; };
const checks: { name: string; passed: true; detail?: unknown }[] = [];
let cleanStart = false;
const check = (name: string, condition: unknown, detail?: unknown) => { assert.ok(condition, name); checks.push({ name, passed: true, ...(detail !== undefined ? { detail } : {}) }); };
const hashFile = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const report: Record<string, unknown> = { provider: 'live public HTTPS registry', registryUrl, platform: process.platform, arch: process.arch, executable, packagedArtifact: true, serverSha256: hashFile(join(resources, 'server/server.mjs')), editorSha256: hashFile(join(resources, 'editor/index.html')), modelsExecuted: [], checks };
async function rpc<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const response = await fetch(base + '/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jav-client': 's15-native' }, body: JSON.stringify({ method, params }), signal: AbortSignal.timeout(30_000) });
  const body = await response.json() as { ok: boolean; result: T; error?: string }; assert.ok(body.ok, `${method}: ${body.error}`); return body.result;
}
async function launch() {
  app = spawn(executable, nativeSmokeArgs('mac', debugPort), { env, stdio: ['ignore', 'pipe', 'pipe'] }); assert.ok(app.pid); remember(app.pid);
  for (const stream of [app.stdout!, app.stderr!]) stream.on('data', data => appendFileSync(join(out, 'app.log'), String(data)));
  await until(async () => { if (app!.exitCode !== null || app!.signalCode !== null) throw Error('La app terminó antes de estar lista.'); return fetch(base + '/api/health', { signal: AbortSignal.timeout(1000) }).then(r => r.ok, () => false); }, 30_000, 'servidor empaquetado');
  await until(async () => (await rpc<{ editorConnected: boolean }>('health')).editorConnected, 20_000, 'renderer Electron');
  browser = await LiveBrowser.connect(debugPort);
  const health = await rpc<{ instance: string; active: string }>('health'); assert.ok(health.instance);
  const server = artifactProcesses().find(p => p.parent === app!.pid && p.command.includes(join(resources, 'server/server.mjs')));
  check('Servidor pertenece al ejecutable y recursos empaquetados', server); remember(server!.pid);
  const html = await (await fetch(base)).text(); check('HTML servido coincide con editor distribuido', createHash('sha256').update(html).digest('hex') === report.editorSha256);
  const ua = await browser.evaluate<string>('navigator.userAgent'); check('Renderer es Electron nativo', /Electron\//.test(ua), ua);
  report.browserVersion = await browser.send('Browser.getVersion');
  report.healthInstance = health.instance; return { pid: app.pid!, instance: health.instance };
}
async function stop() {
  ownedProcesses();
  await client?.close(); client = undefined; transport = undefined; browser?.close(); browser = undefined;
  if (app && app.exitCode === null && app.signalCode === null) {
    app.kill('SIGTERM');
    await until(async () => app!.exitCode !== null || app!.signalCode !== null, 15_000, 'cierre app');
    assert.equal(app.exitCode, 0, 'La app debe confirmar un cierre limpio.');
  }
  await until(async () => !await fetch(base + '/api/health', { signal: AbortSignal.timeout(500) }).then(r => r.ok, () => false), 10_000, 'servidor cerrado con app');
}
async function connectMcp() {
  client = new Client({ name: 'sprint15-native-acceptance', version: '1' });
  transport = new StdioClientTransport({ command: executable, args: [join(resources, 'server/mcp.mjs')], cwd: temp, env: { ...env, ELECTRON_RUN_AS_NODE: '1', JAV_MCP_AUTOSTART: '0', JAV_AGENT_NAME: 'Sprint15 Native Acceptance' }, stderr: 'pipe' });
  transport.stderr?.on('data', data => appendFileSync(join(out, 'mcp.log'), String(data))); await client.connect(transport); if (transport.pid) remember(transport.pid);
}
async function tool<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const response = await client!.callTool({ name, arguments: args }, undefined, { timeout: 45_000 });
  const text = (response.content as { type: string; text?: string }[]).find(c => c.type === 'text')?.text ?? '';
  assert.ok(!response.isError, `${name}: ${text}`); return JSON.parse(text) as T;
}
async function click(text: string) { await until(() => browser!.evaluate<boolean>(`(()=>{const e=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()===${JSON.stringify(text)});if(!e||e.disabled||!e.getClientRects().length)return false;e.click();return true;})()`), 5000, `botón ${text}`); }
async function input(selector: string, value: string) { await browser!.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Campo ausente');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`); }
async function waitUi(expression: string, name: string, timeout = 20_000) {
  await until(async () => { const error = await browser!.evaluate<string | null>(`document.querySelector('[data-jav-registries] [role="alert"]')?.textContent??null`); if (error) throw Error(`UI ${name}: ${error}`); return browser!.evaluate<boolean>(expression); }, timeout, name);
}
async function screen(name: string) {
  await browser!.evaluate(`document.querySelector('[aria-label="Vista previa del registry"]')?.scrollIntoView({block:'start'})`);
  const png = await browser!.send('Page.captureScreenshot', { format: 'png' }) as { data: string }; writeFileSync(join(out, name + '.png'), Buffer.from(png.data, 'base64'));
}
function flatten(nodes: JavNode[]): JavNode[] { return nodes.flatMap(node => [node, ...flatten(node.children ?? [])]); }
async function nodes(docId: string, ids?: string[]): Promise<JavNode[]> { return (await tool<{ nodes: JavNode[] }>('jav_get_nodes', { docId, ...(ids ? { ids } : {}), depth: 12 })).nodes; }
async function registryJob(action: string, args: Record<string, unknown>): Promise<RegistryPreviewView> {
  const { jobId } = await tool<{ jobId: string }>('jav_registry', { action, ...args }); let view: RegistryPreviewView | undefined;
  await until(async () => { const status = await tool<{ state: string; result?: RegistryPreviewView; error?: string }>('jav_registry', { action: 'job', jobId }); if (status.state === 'error' || status.state === 'cancelled') throw Error(status.error ?? status.state); view = status.result; return status.state === 'done'; }, 185_000, `registry ${action}`); assert.ok(view); return view;
}
try {
  assert.deepEqual(artifactProcesses(), [], 'No se toma control de una app de este artefacto ya abierta.');
  await Promise.all([assertFree(port), assertFree(debugPort)]); cleanStart = true;
  const embeddedRuntime = JSON.parse(execFileSync(executable, ['-e', 'console.log(JSON.stringify({versions:process.versions,platform:process.platform,arch:process.arch}))'], { env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 10_000 })) as { versions: Record<string,string>; platform: string; arch: string };
  check('Binario ejecuta macOS arm64 sin emulación', embeddedRuntime.platform === 'darwin' && embeddedRuntime.arch === 'arm64'); report.embeddedRuntime = embeddedRuntime;
  const first = await launch(); await connectMcp();
  const consumer = await rpc<{ id: string }>('createDocument', { name: 'Aceptación nativa Sprint 15', template: 'blank' });
  const tools = await client!.listTools(); check('MCP empaquetado expone registries', tools.tools.some(t => t.name === 'jav_registry') && tools.tools.some(t => t.name === 'jav_list_registries'));
  await browser!.evaluate(`(()=>{const e=[...document.querySelectorAll('[role="tab"],button')].find(e=>e.textContent.trim()==='Librerías');if(!e)throw Error('Librerías ausentes');e.click();})()`);
  await click('Importar registry de shadcn…'); await waitUi(`!!document.querySelector('[data-jav-registries][open]')`, 'diálogo');
  await input('[data-jav-registries] input', registryUrl); await click('Explorar registry'); await waitUi(`!!document.querySelector('[aria-label="Catálogo del registry"]')`, 'catálogo HTTPS'); await screen('01-catalog');
  await click('Seleccionar todo'); await click('Convertir y previsualizar');
  await waitUi(`!!document.querySelector('[aria-label="Vista previa del registry"] iframe')`, 'conversión empaquetada', 185_000); await screen('02-preview');
  check('Original y resultado nativo aparecen sin ejecutar scripts en el editor', await browser!.evaluate<boolean>(`!!document.querySelector('[aria-label="Vista previa del registry"] img')&&document.querySelector('[aria-label="Vista previa del registry"] iframe')?.getAttribute('sandbox')===''`));
  await browser!.evaluate(`document.querySelector('[aria-label="Vista previa del registry"] input[type="checkbox"]')?.click()`); await click('Importar kit editable'); await waitUi(`document.querySelector('[data-jav-registries]')?.textContent.includes('Kit guardado.')`, 'kit guardado'); await click('Cerrar');
  const subscriptions = await tool<{ subscriptions: RegistrySubscriptionView[] }>('jav_list_registries'); assert.equal(subscriptions.subscriptions.length, 1); const subscription = subscriptions.subscriptions[0]!; report.subscription = subscription;
  await tool('jav_registry', { action: 'configure', id: subscription.id, revision: subscription.revision, patch: { policy: 'paused' } });
  const source = flatten(await nodes(subscription.docId)); check('Kit conserva componentes nativos editables', source.some(n => n.reusable) && !source.some(n => n.type === 'image'));
  const libraries = await tool<{ units: { id: string }[] }>('jav_list_libraries', { docId: consumer.id, library: subscription.libraryId }); assert.ok(libraries.units.length);
  const used = await tool<{ added: { id: string }[] }>('jav_library', { docId: consumer.id, action: 'use', library: subscription.libraryId, components: [libraries.units[0]!.id] }); const copyId = used.added[0]?.id; assert.ok(copyId);
  const copied = flatten(await nodes(consumer.id, [copyId])), component = copied[0]!, slot = copied.find(n => n.slot);
  const width = Math.max(120, typeof component.width === 'number' ? component.width : 120), height = Math.max(40, typeof component.height === 'number' ? component.height : 40);
  const instance: JavNode = { id: 's15-native-instance', type: 'instance', ref: copyId, x: 60, y: 60, width, height, ...(slot ? { children: [{ id: 's15-native-content', type: 'text', text: 'Jav', color: '#ffffff', slotOf: slot.id, width: 'hug', height: 'hug', fontFamily: 'Inter', fontSize: 13 }] } : {}) };
  await tool('jav_batch_design', { docId: consumer.id, ops: [{ op: 'insert', node: instance }] });
  if (slot) {
    await tool('jav_batch_design', { docId: consumer.id, ops: [{ op: 'update', id: 's15-native-content', props: { text: 'UI' } }] });
    check('Contenido del slot es texto editable nativo', (await nodes(consumer.id, ['s15-native-content']))[0]?.text === 'UI');
  }
  await tool('jav_batch_design', { docId: consumer.id, ops: [{ op: 'update', id: instance.id, props: { width: width + 24 } }] });
  check('Instancia importada se edita por MCP empaquetado', (await nodes(consumer.id, [instance.id]))[0]?.width === width + 24);
  await tool('jav_undo', { docId: consumer.id }); check('Undo recupera dimensión original', (await nodes(consumer.id, [instance.id]))[0]?.width === width);
  await tool('jav_redo', { docId: consumer.id }); check('Redo recupera edición', (await nodes(consumer.id, [instance.id]))[0]?.width === width + 24);
  const exported = await client!.callTool({ name: 'jav_export_image', arguments: { id: instance.id, format: 'png', scale: 1 } }, undefined, { timeout: 45_000 });
  const png = (exported.content as { type: string; data?: string; mimeType?: string }[]).find(c => c.type === 'image' && c.mimeType === 'image/png'); check('Exportación PNG funciona desde Electron', !exported.isError && png?.data); writeFileSync(join(out, 'export.png'), Buffer.from(png!.data!, 'base64')); await screen('03-edited');
  const checkView = await registryJob('check', { id: subscription.id }); check('Consulta HTTPS repetida es no-op sin conflictos', !checkView.changed && checkView.conflicts.length === 0 && checkView.consumers.every(c => !c.changed && !c.error));
  await tool('jav_registry', { action: 'install', token: checkView.token, acceptPartial: true });
  const beforeRestart = JSON.stringify(await nodes(consumer.id, [instance.id, copyId])); await stop();
  const persisted = JSON.parse(readFileSync(join(dirs.documents!, consumer.id + '.jav'), 'utf8')) as JavDocument;
  check('Cierre guarda la instancia en disco', flatten(persisted.pages.flatMap(p => p.children)).some(n => n.id === instance.id && n.type === 'instance'));
  const second = await launch(); await connectMcp();
  check('Reinicio usa nueva app y servidor propio', first.pid !== second.pid && first.instance !== second.instance);
  check('Reabrir conserva componentes y edición', beforeRestart === JSON.stringify(await nodes(consumer.id, [instance.id, copyId])));
  const reopened = await registryJob('check', { id: subscription.id }); check('Base de sincronización sobrevive al reinicio', !reopened.changed && reopened.conflicts.length === 0 && reopened.consumers.every(c => !c.error)); await screen('04-reopened');
  await stop(); await until(async () => ownedProcesses().length === 0, 10_000, 'procesos propios cerrados');
  await Promise.all([assertFree(port), assertFree(debugPort)]); check('App, MCP, servidor y puertos se liberan', ownedProcesses().length === 0);
  report.ok = true; report.scope = 'Native macOS arm64 app + packaged server/MCP + public HTTPS registry; no remote revision mutation, crash or other-platform certification';
  writeFileSync(join(out, 'result.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ ok: true, checks: checks.length, out }));
} catch (error) {
  report.ok = false; report.error = error instanceof Error ? error.message : String(error); writeFileSync(join(out, 'result.json'), JSON.stringify(report, null, 2));
  await screen('failure').catch(() => {}); throw error;
} finally {
  ownedProcesses();
  await client?.close().catch(() => {}); browser?.close();
  if (transport?.pid && alive(transport.pid)) { try { process.kill(transport.pid, 'SIGKILL'); } catch {} }
  if (app && app.exitCode === null && app.signalCode === null) { app.kill('SIGTERM'); await until(async () => app!.exitCode !== null || app!.signalCode !== null, 8000, 'cierre final').catch(() => app!.kill('SIGKILL')); }
  if (cleanStart) for (const p of ownedProcesses()) { try { process.kill(p.pid, 'SIGKILL'); } catch {} }
  rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
