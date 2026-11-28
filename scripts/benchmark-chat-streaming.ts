/** Snapshots sintéticos inyectados al manejador WS conectado; no mide publicación/red ni ejecuta proveedores. */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { blankDocument } from '../src/core/library/starter.ts';
import type { ChatItem, ChatThread } from '../src/core/agents/chat.ts';
import { defaultSettings } from '../src/core/agents/settings.ts';
import { startSession, until, sleep, type SessionRuntime } from './benchmark/harness.ts';
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
const textRepeats = Number(arg('text-repeats') ?? 8);
assert.ok(Number.isInteger(textRepeats) && textRepeats >= 1 && textRepeats <= 20);
const count = Number(arg('items') ?? 400), events = Number(arg('events') ?? 60), runs = Number(arg('runs') ?? 3);
const canvasNodes = Number(arg('nodes') ?? 1000);
assert.ok(Number.isInteger(canvasNodes) && canvasNodes >= 1000 && canvasNodes <= 19000);
assert.ok(Number.isInteger(count) && count >= 10 && count <= 3000);
assert.ok(Number.isInteger(events) && events >= 2 && events <= 240);
assert.ok(Number.isInteger(runs) && runs > 0 && runs <= 10);
const doc = blankDocument('Chat performance');
doc.pages[0]!.children = [{ id: 'work-frame', type: 'frame', name: 'Diseño en curso', width: 1000, height: 700,
  children: Array.from({ length: canvasNodes }, (_, i) => ({ id: `shape-${i}`, type: 'rect' as const, x: i % 40 * 20, y: Math.floor(i / 40) * 20, width: 18, height: 18, fill: '#6366f1' })) }];
doc.pages[0]!.children.push(...Array.from({ length: 199 }, (_, i) => ({ id: `selected-${i}`, type: 'rect' as const, x: 1400 + i * 24, y: 0, width: 20, height: 20, fill: '#0f766e' })));
const at = '2026-01-01T00:00:00.000Z';
function fixture(index: number): ChatThread {
  return { id: `thread-${index}`, agentName: `Agent ${index}`, title: `Conversación ${index}`, provider: 'codex', model: 'gpt-6.1-sol', status: 'running', sessions: {}, createdAt: at, updatedAt: at,
    items: Array.from({ length: count }, (_, i): ChatItem => ({ id: i, kind: i % 4 === 0 ? 'user' : i % 4 === 2 ? 'tool' : 'assistant', role: 'designer', at, text: i % 4 === 2 ? 'Lote aplicado' : `Historial ${index}-${i}. **Diseño consistente** con jerarquía y espaciado. Se revisó jav_get_nodes y jav_screenshot para comprobar la propuesta.\n\n- Tipografía legible\n- Componentes reutilizables\n- Contenido conservado`.repeat(textRepeats), ...(i % 4 === 2 ? { tool: 'jav_batch_design', status: 'done' as const } : {}) })) };
}
const report = [];
const runtimes: SessionRuntime[] = [];
for (let run = 0; run < runs; run++) {
  const s = await startSession({ docs: { chat: doc }, distDir: arg('dist') });
  try {
    runtimes.push(s.runtime);
    const p = s.page;
    // Radix Tabs activates on pointerdown; use the same real pointer gesture for both frozen builds.
    const click = async (expression: string) => {
      const point = await p.evaluate<{ x: number; y: number }>(`(()=>{const el=${expression};if(!el)throw Error('Benchmark control missing');el.scrollIntoView({block:'nearest'});const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
      for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    };
    await s.open(`(()=>{const Native=window.WebSocket;window.WebSocket=class extends Native{constructor(...args){super(...args);if(String(args[0]).endsWith('/ws')){window.__chatSocket=this;this.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.type==='doc')window.__chatDoc=m;});}}send(data){const m=JSON.parse(data);if(m.type==='selection')window.__chatSelection=m.ids;if(m.type==='agent:send'||m.type==='agent:launch'||(m.type==='team:request'&&m.action!=='status'))throw Error('El benchmark nunca lanza agentes');super.send(data);}};})();`);
    await until(() => p.evaluate('!!window.__chatSocket && !!window.__chatDoc'));
    const threads = Array.from({ length: 6 }, (_, i) => fixture(i));
    await p.evaluate(`window.__chatThreads=${JSON.stringify(threads)};window.__emitChat=m=>window.__chatSocket.dispatchEvent(new MessageEvent('message',{data:typeof m==='string'?m:JSON.stringify(m)}));window.__emitChat({type:'agents',providers:[],threads:window.__chatThreads});`);
    await click(`[...document.querySelectorAll('[role="tab"]')].find(e=>e.textContent==='Agente')`);
    await until(() => p.evaluate('!!document.querySelector(\'button[aria-label="Cambiar de conversación"]\')'));
    await p.evaluate(`document.querySelector('button[aria-label="Cambiar de conversación"]').click()`);
    await until(() => p.evaluate(`!![...document.querySelectorAll('[role="menuitemradio"]')].find(e=>e.textContent.includes('Conversación 0'))`));
    await p.evaluate(`[...document.querySelectorAll('[role="menuitemradio"]')].find(e=>e.textContent.includes('Conversación 0')).click()`);
    await until(() => p.evaluate(`document.querySelector('[data-text-region]')?.textContent.includes('Historial 0-0')`));
    await p.evaluate(`for(let i=0;i<6;i++)window.__emitChat({type:'presence',entry:{agent:'Agent '+i+' · Diseñador',action:'Editando',nodeIds:['work-frame'],docId:window.__chatDoc.id,pageId:window.__chatDoc.doc.pages[0].id,frameId:'work-frame',expiresAt:Date.now()+120000}});`);
    await until(() => p.evaluate(`document.querySelector('[data-team-presence]')?.textContent.includes('Agent 0')`));
    await sleep(300);
    const metrics = async () => Object.fromEntries(((await p.send('Performance.getMetrics')).metrics as { name: string; value: number }[]).map(m => [m.name, m.value]));
    const samples: Record<string, unknown> = {};
    for (const mode of ['background', 'active', 'six-agents'] as const) {
      await p.evaluate(`window.__chatPayloads=Array.from({length:${events}},(_,i)=>{const index=${mode === 'active' ? '0' : mode === 'background' ? '1+i%5' : 'i%6'};const t=window.__chatThreads[index];t.items[t.items.length-1]={...t.items.at(-1),text:t.items.at(-1).text+' token-'+i};t.updatedAt=new Date().toISOString();return JSON.stringify({type:'agent:thread',thread:t});});window.__presenceClears=0;window.__presenceVisibleFrames=0;window.__historyMutations=0;window.__presenceObserver=new MutationObserver(rs=>{window.__presenceClears+=rs.filter(r=>r.type==='childList'&&r.removedNodes.length).length;});window.__presenceObserver.observe(document.querySelector('[data-team-presence]'),{childList:true,subtree:true});window.__historyObserver=new MutationObserver(rs=>window.__historyMutations+=rs.length);window.__historyObserver.observe(document.querySelector('[data-text-region]'),{childList:true,subtree:true,characterData:true,attributes:true});`);
      const before = await metrics();
      await p.evaluate(`new Promise(resolve=>{let i=0;const tick=()=>{if(document.querySelector('[data-team-presence]')?.textContent.includes('Agent 0'))window.__presenceVisibleFrames++;window.__emitChat(window.__chatPayloads[i++]);if(i<window.__chatPayloads.length)requestAnimationFrame(tick);else requestAnimationFrame(()=>requestAnimationFrame(resolve));};requestAnimationFrame(tick);})`, 120000);
      const after = await metrics();
      const state = await p.evaluate<{ text: string; activeTitle: string; presenceClears: number; presenceVisibleFrames: number; historyMutations: number; domNodes: number }>(`(()=>{window.__presenceObserver.disconnect();window.__historyObserver.disconnect();return {text:document.querySelector('[data-text-region]').textContent,activeTitle:document.querySelector('button[aria-label="Cambiar de conversación"]').textContent,presenceClears:window.__presenceClears,presenceVisibleFrames:window.__presenceVisibleFrames,historyMutations:window.__historyMutations,domNodes:document.querySelector('[data-text-region]').querySelectorAll('*').length};})()`);
      assert.ok(state.text.includes('Historial 0-0') && state.text.includes(`Historial 0-${count - 1}`));
      assert.ok(state.activeTitle.includes('Conversación 0'));
      if (mode !== 'background') assert.ok(state.text.includes('token-'));
      assert.ok(await p.evaluate(`document.querySelector('[data-team-presence]').textContent.includes('Agent 0')`));
      samples[mode] = { taskMs: (after.TaskDuration! - before.TaskDuration!) * 1000, scriptMs: (after.ScriptDuration! - before.ScriptDuration!) * 1000, layoutMs: (after.LayoutDuration! - before.LayoutDuration!) * 1000, presenceClears: state.presenceClears, presenceVisibleFrames: state.presenceVisibleFrames, historyMutations: state.historyMutations, domNodes: state.domNodes };
      process.stderr.write(`${run + 1}/${runs} ${mode}: ${JSON.stringify(samples[mode])}\n`);
    }
    // Una selección grande permanece idéntica mientras se escribe un prompt largo.
    await p.evaluate(`document.querySelector('[aria-label="Canvas de diseño"]').focus();window.dispatchEvent(new KeyboardEvent('keydown',{key:'a',code:'KeyA',ctrlKey:true,metaKey:true,bubbles:true}));`);
    await sleep(100);
    assert.equal(await p.evaluate('window.__chatSelection.length'), 200, 'selección real de 200 raíces');
    await p.evaluate(`(()=>{window.__textareaHeightReads=0;const descriptor=Object.getOwnPropertyDescriptor(Element.prototype,'scrollHeight');if(!descriptor?.get)throw Error('scrollHeight getter missing');Object.defineProperty(Element.prototype,'scrollHeight',{configurable:true,get(){if(this.matches('textarea[aria-label="Mensaje para el agente"]'))window.__textareaHeightReads++;return descriptor.get.call(this);}});})()`);
    const typingBefore = await metrics();
    const typing = await p.evaluate<{ value: string; latency: number[] }>(`new Promise(resolve=>{
      const input=document.querySelector('textarea[aria-label="Mensaje para el agente"]');input.focus();
      const set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;
      let value='Plan detallado '.repeat(800),i=0;const latency=[];
      const tick=()=>{const start=performance.now();value+=' '+i;set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));requestAnimationFrame(()=>{latency.push(performance.now()-start);if(++i<${events})tick();else resolve({value:input.value,latency});});};tick();
    })`,120000);
    const typingAfter = await metrics();
    assert.ok(typing.value.startsWith('Plan detallado ') && typing.value.endsWith(' '+(events-1)));
    const sizing = await p.evaluate<{height:number;reads:number;nativeSupported:boolean}>(`(()=>{const input=document.querySelector('textarea[aria-label="Mensaje para el agente"]');return {height:input.getBoundingClientRect().height,reads:window.__textareaHeightReads,nativeSupported:CSS.supports('field-sizing','content')};})()`);
    assert.ok(sizing.height >= 64 && sizing.height <= 201, 'el compositor conserva sus límites de tamaño');
    samples.typing = { taskMs:(typingAfter.TaskDuration!-typingBefore.TaskDuration!)*1000, layoutMs:(typingAfter.LayoutDuration!-typingBefore.LayoutDuration!)*1000, inputCharacters:typing.value.length, latencyMs:typing.latency, sizing };
    await p.evaluate(`window.__chatPayloads=Array.from({length:${events}},(_,i)=>{const t=window.__chatThreads[i%6];t.items[t.items.length-1]={...t.items.at(-1),text:t.items.at(-1).text+' combinado-'+i};return JSON.stringify({type:'agent:thread',thread:t});});`);
    const combinedBefore=await metrics(), rpcMs:number[]=[];
    await Promise.all([
      p.evaluate(`new Promise(resolve=>{let i=0;const tick=()=>{window.__emitChat(window.__chatPayloads[i++]);if(i<window.__chatPayloads.length)requestAnimationFrame(tick);else requestAnimationFrame(()=>requestAnimationFrame(resolve));};requestAnimationFrame(tick);})`,120000),
      (async()=>{for(let i=0;i<10;i++){const start=performance.now();await s.rpc('batch',{ops:[{op:'update',id:'shape-999',props:{x:30+i,fill:i%2?'#059669':'#6366f1'}}]});rpcMs.push(performance.now()-start);await sleep(60);}})(),
    ]);
    await until(()=>p.evaluate(`document.querySelector('[data-jav-world] [data-jav-id="shape-999"]').style.left==='39px'`));
    const combinedAfter=await metrics();
    assert.ok(await p.evaluate(`document.querySelector('[data-text-region]').textContent.includes('combinado-')`));
    assert.equal(await p.evaluate(`document.querySelector('textarea[aria-label="Mensaje para el agente"]').value`),typing.value);
    samples.combined={taskMs:(combinedAfter.TaskDuration!-combinedBefore.TaskDuration!)*1000,layoutMs:(combinedAfter.LayoutDuration!-combinedBefore.LayoutDuration!)*1000,rpcMs,edits:10};
    // El cambio de hilo conserva historial y borradores; cambios operativos sí llegan al compositor memoizado.
    const switchThread=async(index:number)=>{
      await p.evaluate(`document.querySelector('button[aria-label="Cambiar de conversación"]').click()`);
      await until(()=>p.evaluate(`!![...document.querySelectorAll('[role="menuitemradio"]')].find(e=>e.textContent.includes('Conversación ${index}'))`));
      await p.evaluate(`[...document.querySelectorAll('[role="menuitemradio"]')].find(e=>e.textContent.includes('Conversación ${index}')).click()`);
      await until(()=>p.evaluate(`document.querySelector('[data-text-region]').textContent.includes('Historial ${index}-0')`));
    };
    await switchThread(1);await switchThread(0);
    assert.equal(await p.evaluate(`document.querySelector('textarea[aria-label="Mensaje para el agente"]').value`),typing.value);
    await p.evaluate(`window.__chatThreads[0].status='idle';window.__chatThreads[0].queue=[{id:'q1',text:'Mensaje en cola conservado',role:'designer',review:0,withSelection:false,settings:${JSON.stringify(defaultSettings('codex'))},at:new Date().toISOString()}];window.__chatThreads[0].queuePaused=true;window.__emitChat({type:'agent:thread',thread:window.__chatThreads[0]});`);
    await until(()=>p.evaluate(`document.querySelector('[role="list"][aria-label="En pausa · 1"]')?.textContent.includes('Mensaje en cola conservado')`));
    assert.equal(await p.evaluate(`!!document.querySelector('button[aria-label="Detener"]')`),false);
    samples.acceptance={historyPreserved:true,draftRestored:true,queueUpdated:true,statusUpdated:true};
    assert.deepEqual(p.errors, []);
    report.push(samples);
  } finally { await s.close(); }
}
const result = { dist: runtimes[0]?.editorDir ?? resolve(arg('dist') ?? 'dist'), runtimes, canvasNodes, itemsPerThread: count, textRepeats, threads: 6, eventsPerCase: events, runs, mode: 'synthetic full snapshots injected into connected client message handler; no server publication or provider execution', samples: report };
if (arg('out')) await writeFile(resolve(arg('out')!), JSON.stringify(result, null, 2)+'\n');
console.log(JSON.stringify(result, null, 2));
