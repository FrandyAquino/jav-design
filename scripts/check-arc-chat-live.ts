/** One opt-in real Codex turn, isolated document and read-only permissions. No image attachments. */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { blankDocument } from '../src/core/library/starter.ts';
import { defaultSettings } from '../src/core/agents/settings.ts';
import type { ChatThread } from '../src/core/agents/chat.ts';
import { startSession, until, sleep } from './benchmark/harness.ts';

if (!process.argv.includes('--live')) throw new Error('Use --live for the one real Codex conversation.');
const distIndex = process.argv.indexOf('--dist');
const distDir = distIndex < 0 ? 'dist' : process.argv[distIndex + 1];
if (!distDir) throw new Error('--dist requires a directory');
const doc = blankDocument('Arc chat read-only acceptance');
doc.pages[0]!.children = [{ id: 'reference', type: 'frame', width: 200, height: 100, fill: '#ffffff' }];
const settings = { ...defaultSettings('codex'), permissions: { level: 'read', export: false, remoteImages: false }, plan: false };
const s = await startSession({ docs: { chat: doc }, distDir });
const p = s.page;
const report: Record<string, unknown> = { runtime: s.runtime, provider: 'codex', requestedModel: settings.model || '(repository default)', permissions: settings.permissions };
async function click(selector: string) {
  const point = await p.evaluate<{x: number; y: number}>(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw Error('Missing control');const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
  for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
  await sleep(100);
}
try {
  await s.open(`(()=>{const Native=window.WebSocket;window.__liveEvents=[];window.__liveThreads={};window.WebSocket=class extends Native{constructor(...args){super(...args);if(String(args[0]).endsWith('/ws')){window.__liveSocket=this;this.addEventListener('message',event=>{const message=JSON.parse(event.data);if(message.type.startsWith('agent:'))window.__liveEvents.push({type:message.type,status:message.thread?.status,at:performance.now(),ref:message.ref,message:message.type==='agent:error'?message.message:undefined});if(message.type==='agents')window.__liveProviders=message.providers;if(message.type==='agent:thread')window.__liveThreads[message.thread.id]=message.thread;if(message.type==='agent:started')window.__liveThreadId=message.threadId;});}}};localStorage.setItem('jav.agent.prefs',JSON.stringify({provider:'codex',role:'designer',review:0,withSelection:false,captureSelection:false,settings:{codex:${JSON.stringify(settings)}}}));})();`);
  await until(() => p.evaluate('!!window.__liveProviders'));
  const available = await p.evaluate<boolean>(`window.__liveProviders.some(provider=>provider.id==='codex'&&provider.available)`);
  assert.ok(available, 'Codex is unavailable in the isolated server provider discovery');
  const before = await readFile(join(s.docsDir, 'chat.jav'), 'utf8');
  await click('#inspector-tab-agent');
  await until(() => p.evaluate(`!!document.querySelector('[aria-label^="Esfuerzo:"]')`));
  await click('[aria-label^="Esfuerzo:"]');
  await p.evaluate(`[...document.querySelectorAll('[aria-label="Niveles de esfuerzo"] button')].find(button=>button.textContent==='Medio').click()`);
  report.effortVisible = await p.evaluate(`document.querySelector('[aria-label^="Esfuerzo:"]').textContent`);
  const prompt = 'Responde una frase breve en español confirmando que puedes responder. No uses herramientas, no leas archivos, no tomes ni envíes capturas y no modifiques el documento.';
  await p.evaluate(`window.dispatchEvent(new CustomEvent('jav:prompt',{detail:${JSON.stringify(prompt)}}))`);
  await until(() => p.evaluate(`!document.querySelector('button[aria-label="Enviar"]').disabled`));
  const started = Date.now();
  await click('button[aria-label="Enviar"]');
  await until(() => p.evaluate('window.__liveThreadId || window.__liveEvents.find(event=>event.type===\'agent:error\')'), 30_000);
  assert.ok(await p.evaluate('window.__liveThreadId'), JSON.stringify(await p.evaluate('window.__liveEvents')));
  let thread: ChatThread | undefined;
  await until(async () => {
    await p.evaluate(`window.__liveSocket.send(JSON.stringify({type:'agent:resync',id:window.__liveThreadId}))`);
    await sleep(250);
    thread = await p.evaluate<ChatThread>('window.__liveThreads[window.__liveThreadId]');
    return thread && thread.status !== 'running';
  }, 120_000, 250);
  report.elapsedMs = Date.now() - started;
  report.thread = { id: thread!.id, provider: thread!.provider, model: thread!.model, settings: thread!.settings, status: thread!.status, items: thread!.items };
  report.events = await p.evaluate('window.__liveEvents');
  report.documentUnchanged = await readFile(join(s.docsDir, 'chat.jav'), 'utf8') === before;
  report.rendererErrors = p.errors;
  assert.equal(thread!.status, 'idle');
  assert.equal(thread!.settings?.effort, 'medium');
  assert.equal(thread!.settings?.permissions.level, 'read');
  assert.ok(thread!.items.some(item => item.kind === 'assistant' && item.text.trim()));
  assert.equal(thread!.items.some(item => item.kind === 'tool'), false, 'tiny acceptance must not use tools');
  assert.equal(report.documentUnchanged, true);
  assert.deepEqual(p.errors, []);
  report.outcome = 'passed';
} catch (error) {
  report.outcome = 'not-passed';
  report.error = error instanceof Error ? error.message : String(error);
  report.events = await p.evaluate('window.__liveEvents').catch(() => []);
  report.visible = await p.evaluate('document.body.innerText').catch(() => '');
  process.exitCode = 1;
} finally {
  await writeFile('.factory/arc-research/chat/live-codex.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await s.close();
}
