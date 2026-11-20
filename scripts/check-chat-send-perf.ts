/** Envíos reales de UI, respuestas WS sintéticas: nunca reenvía agent:send a un proveedor. */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { blankDocument } from '../src/core/library/starter.ts';
import { PROVIDERS, type ChatAttachment, type ChatItem, type ChatThread } from '../src/core/agents/chat.ts';
import { defaultSettings } from '../src/core/agents/settings.ts';
import { createThreadDelta } from '../src/core/agents/threadDelta.ts';
import { startSession, until, type SessionRuntime } from './benchmark/harness.ts';

const arg=(name:string)=>{const i=process.argv.indexOf(`--${name}`);return i<0?undefined:process.argv[i+1];};
const settings={...defaultSettings('codex'),model:'gpt-6.1-sol',plan:false};
const preferences={provider:'codex',role:'designer',review:0,withSelection:false,captureSelection:false,notify:false,settings:{codex:settings}};
const initialTime=new Date().toISOString();
const makeThread=(id:string,title:string):ChatThread=>({id,title,agentName:title,provider:'codex',model:'gpt-6.1-sol',status:'idle',items:[],sessions:{},settings,createdAt:initialTime,updatedAt:initialTime});
const threads=new Map(['a','b','background'].map(id=>[id,makeThread(id,`QA ${id}`)]));
const revisions=new Map([...threads.keys()].map(id=>[id,1]));
const doc=blankDocument('QA envíos');doc.pages[0]!.children=[{id:'frame',type:'frame',width:500,height:400,fill:'#fff'}];
const session=await startSession({docs:{'send-qa':doc},distDir:arg('dist')});
const page=session.page;
interface Sent { type:string;ref:string;threadId?:string;provider:string;prompt:string;skill?:string;attachments?:{id:string;name:string;source:string}[] }
const inputSelector='textarea[aria-label="Mensaje para el agente"]';
const accepted:string[]=[];
const check=(name:string,value:unknown)=>{assert.ok(value,name);accepted.push(name);};
const wait=(expression:string)=>until(()=>page.evaluate<boolean>(expression),10000);
const evalJson=(expression:string,value:unknown)=>page.evaluate(expression.replace('__VALUE__',JSON.stringify(value)));
const emit=async(message:unknown)=>{await evalJson(`new Promise(resolve=>setTimeout(()=>{window.__sendQaEmit(__VALUE__);resolve(true);},25))`,message);};
async function delta(id:string,change:Partial<ChatThread>) {
  const before=threads.get(id)!;const after={...before,...change,updatedAt:new Date().toISOString()};
  const baseRevision=revisions.get(id)!;
  await emit({type:'agent:thread-delta',id,baseRevision,revision:baseRevision+1,delta:createThreadDelta(before,after)});
  threads.set(id,after);revisions.set(id,baseRevision+1);
}
async function switchThread(id:string) {
  await page.evaluate(`document.querySelector('button[aria-label="Cambiar de conversación"]').click()`);
  await wait(`!![...document.querySelectorAll('[role="menuitemradio"]')].find(e=>e.querySelector('.truncate')?.textContent==='QA ${id}')`);
  await page.evaluate(`[...document.querySelectorAll('[role="menuitemradio"]')].find(e=>e.querySelector('.truncate')?.textContent==='QA ${id}').click()`);
  await wait(`document.querySelector('button[aria-label="Cambiar de conversación"]').textContent.trim()==='QA ${id}'`);
}
async function type(value:string) {
  await evalJson(`(()=>{const el=document.querySelector('${inputSelector}');el.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,__VALUE__);el.setSelectionRange(el.value.length,el.value.length);el.dispatchEvent(new Event('input',{bubbles:true}));})()`,value);
  await wait(`document.querySelector('${inputSelector}').value===${JSON.stringify(value)}`);
}
async function skill() {
  await type('/esta');
  await wait(`!!document.querySelector('[role="listbox"][aria-label="Skills"] [role="option"]')`);
  await page.evaluate(`document.querySelector('[role="listbox"][aria-label="Skills"] [role="option"]').click()`);
  await wait(`!!document.querySelector('[aria-label="Quitar la skill estados"]')`);
}
async function upload(name:string,color:string):Promise<ChatAttachment> {
  const previous=await page.evaluate<number>('window.__sendQaUploads.length');
  await page.evaluate(`(async()=>{const canvas=document.createElement('canvas');canvas.width=32;canvas.height=24;const ctx=canvas.getContext('2d');ctx.fillStyle=${JSON.stringify(color)};ctx.fillRect(0,0,32,24);const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));const dt=new DataTransfer();dt.items.add(new File([blob],${JSON.stringify(name)},{type:'image/png'}));const el=document.querySelector('${inputSelector}');el.focus();el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));})()`);
  await wait(`window.__sendQaUploads.length===${previous+1} && !!document.querySelector('[aria-label="Imágenes adjuntas"] img[src*="/api/attachments/"]') && !document.querySelector('[aria-label="Imágenes adjuntas"] [aria-busy="true"]')`);
  return page.evaluate<ChatAttachment>('window.__sendQaUploads.at(-1)');
}
async function send(index:number):Promise<Sent> {
  await wait(`!!document.querySelector('button[aria-label="Enviar"]:not(:disabled)')`);
  await page.evaluate(`document.querySelector('button[aria-label="Enviar"]').click()`);
  await wait(`window.__sendQaSent.length===${index}`);
  await wait(`document.querySelector('${inputSelector}').value==='' && !document.querySelector('[aria-label="Imágenes adjuntas"]') && !document.querySelector('[aria-label^="Quitar la skill"]')`);
  return page.evaluate<Sent>('window.__sendQaSent.at(-1)');
}
async function streamBackground() {
  for(let i=0;i<4;i++)await delta('background',{status:'running',items:[{id:1,kind:'assistant',role:'designer',at:initialTime,text:`Actividad de fondo ${i}`},...threads.get('background')!.items.filter(item=>item.id!==1)]});
}
async function ack(sent:Sent,attachment:ChatAttachment) {
  const thread=threads.get('a')!;
  const item:ChatItem={id:thread.items.length+1,kind:'user',role:'designer',text:sent.prompt,skill:sent.skill,attachments:[attachment],at:new Date().toISOString()};
  await delta('a',{status:'idle',items:[...thread.items,item]});
  await emit({type:'agent:started',ref:sent.ref,threadId:'a'});
}
try {
  await session.open(`(()=>{
    localStorage.setItem('jav.agent.prefs',${JSON.stringify(JSON.stringify(preferences))});
    window.__sendQaSent=[];window.__sendQaUploads=[];window.__sendQaResync=[];
    const originalFetch=window.fetch.bind(window);window.fetch=async(input,init)=>{const res=await originalFetch(input,init);if(String(input).includes('/api/attachments')&&init?.method==='POST'){const body=await res.clone().json();if(body.attachment)window.__sendQaUploads.push(body.attachment);}return res;};
    const Native=window.WebSocket;window.__sendQaNative=Native;window.WebSocket=class extends Native{
      constructor(...args){super(...args);if(String(args[0]).endsWith('/ws')){window.__sendQaSocket=this;window.__sendQaEmit=m=>this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(m)}));}}
      send(data){const m=JSON.parse(data);if(m.type==='agent:send'){window.__sendQaSent.push(m);return;}if(m.type==='agent:resync'){window.__sendQaResync.push(m);return;}
        if(m.type==='agent:skills'){setTimeout(()=>window.__sendQaEmit({type:'agent:skills',skills:[{name:'estados',description:'Fixture de estados',source:'jav'}],dir:'',errors:[]}),0);return;}
        if(m.type==='agent:launch'||(m.type==='team:request'&&m.action!=='status'))throw Error('QA prohíbe ejecución de proveedores');
        super.send(data);
      }
    };
  })()`);
  await wait('!!window.__sendQaSocket');
  await emit({type:'agents',providers:PROVIDERS.filter(p=>p.id==='codex').map(p=>({...p,available:true})),threads:[...threads.values()],threadRevisions:Object.fromEntries(revisions)});
  await page.evaluate(`[...document.querySelectorAll('[role="tab"]')].find(e=>e.textContent==='Agente').click()`);
  await wait(`!!document.querySelector('button[aria-label="Cambiar de conversación"]')`);
  await switchThread('a');

  await skill();await type('Primer envío confirmado');const firstImage=await upload('manual-primera.png','#0f766e');
  const first=await send(1);
  check('payload de envío conserva proveedor, skill y PNG manual',first.provider==='codex'&&first.threadId==='a'&&first.skill==='estados'&&first.attachments?.length===1&&first.attachments[0]?.id===firstImage.id&&first.attachments[0].source==='upload');
  await switchThread('b');await type('Borrador separado B');await streamBackground();await ack(first,firstImage);
  await switchThread('b');
  check('ack conserva el borrador independiente B',await page.evaluate(`document.querySelector('button[aria-label="Cambiar de conversación"]').textContent.trim()==='QA b' && document.querySelector('${inputSelector}').value==='Borrador separado B'`));
  await switchThread('a');
  await wait(`document.querySelector('[data-text-region]').textContent.includes('Primer envío confirmado')`);
  check('recibo por ref y delta liberan borrador, skill y bandeja',await page.evaluate(`document.querySelector('${inputSelector}').value==='' && !document.querySelector('[aria-label="Imágenes adjuntas"]') && !document.querySelector('[aria-label^="Quitar la skill"]')`));
  await emit({type:'agent:error',ref:first.ref,message:'Respuesta antigua del fixture'});
  check('error tardío tras ack no restaura un envío confirmado',await page.evaluate(`document.querySelector('${inputSelector}').value==='' && !document.querySelector('[aria-label="Imágenes adjuntas"]')`));

  await skill();await type('Primer envío confirmado');const retryImage=await upload('manual-reintento.png','#6366f1');
  await delta('a',{items:threads.get('a')!.items.map(item=>({...item,at:new Date().toISOString()}))});
  const failed=await send(2);await switchThread('b');
  check('borrador B sigue separado antes del rechazo',await page.evaluate(`document.querySelector('${inputSelector}').value==='Borrador separado B'`));
  await type('Borrador B ampliado');await streamBackground();
  await delta('background',{items:[...threads.get('background')!.items,{id:2,kind:'user',role:'designer',text:failed.prompt,skill:failed.skill,at:new Date().toISOString()}]});
  // Otra ventana puede enviar el mismo texto al mismo hilo: el mensaje no identifica nuestro ref.
  await delta('a',{items:[...threads.get('a')!.items,{id:2,kind:'user',role:'designer',text:failed.prompt,skill:failed.skill,at:new Date().toISOString()}]});
  await emit({type:'agent:error',ref:failed.ref,message:'Rechazo controlado de QA'});
  check('rechazo de A no contamina B',await page.evaluate(`document.querySelector('${inputSelector}').value==='Borrador B ampliado' && !document.querySelector('[aria-label="Imágenes adjuntas"]') && !document.querySelector('[aria-label^="Quitar la skill"]')`));
  await switchThread('a');
  await wait(`document.querySelector('${inputSelector}').value==='Primer envío confirmado' && !!document.querySelector('[aria-label="Quitar la skill estados"]') && !!document.querySelector('[aria-label="Imágenes adjuntas"] img[src*="${retryImage.id}"]')`);
  check('rechazo restaura prompt, skill e imagen en A',true);
  assert.equal(await page.evaluate('window.__sendQaUploads.length'),2,'restaurar no vuelve a subir la imagen');
  const retry=await send(3);
  check('reintento conserva id de adjunto y crea un ref nuevo',retry.ref!==failed.ref&&retry.prompt===failed.prompt&&retry.skill===failed.skill&&retry.attachments?.[0]?.id===retryImage.id);
  await ack(retry,retryImage);
  await wait(`document.querySelector('[data-text-region]').textContent.split('Primer envío confirmado').length===4`);
  await emit({type:'agent:error',ref:failed.ref,message:'Rechazo duplicado antiguo'});
  check('ack del reintento mantiene compositor vacío',await page.evaluate(`document.querySelector('${inputSelector}').value==='' && !document.querySelector('[aria-label="Imágenes adjuntas"]') && !document.querySelector('[aria-label^="Quitar la skill"]')`));
  const body=await page.evaluate<string>(`document.querySelector('[data-text-region]').textContent`);
  check('historial conserva las tres entradas autoritativas sin duplicar el rechazo',body.split('Primer envío confirmado').length===4);
  const openNew=async()=>{await page.evaluate(`document.querySelector('button[aria-label="Nueva conversación"]').click()`);await wait(`document.querySelector('button[aria-label="Cambiar de conversación"]').textContent.trim()==='Nueva conversación'`);};
  const snapshotUser=async(id:string,sent:Sent,image?:ChatAttachment)=>{
    const thread=makeThread(id,`QA ${id}`);thread.items=[{id:1,kind:'user',role:'designer',text:sent.prompt,...(sent.skill?{skill:sent.skill}:{}),...(image?{attachments:[image]}:{}),at:new Date().toISOString()}];
    threads.set(id,thread);revisions.set(id,1);await emit({type:'agent:thread',thread,revision:1});
  };
  await openNew();await skill();await type('Nuevo encargo confirmado');const newImage=await upload('manual-hilo-nuevo.png','#e11d48');
  const newFailed=await send(4);assert.equal(newFailed.threadId,undefined);
  await switchThread('b');await streamBackground();
  await snapshotUser('unrelated-new',newFailed,newImage);
  await emit({type:'agent:started',ref:'otro-ref',threadId:'unrelated-new'});
  await emit({type:'agent:error',ref:newFailed.ref,message:'Nuevo hilo rechazado antes de asignar identidad'});
  await openNew();
  await wait(`document.querySelector('${inputSelector}').value==='Nuevo encargo confirmado' && !!document.querySelector('[aria-label="Quitar la skill estados"]') && !!document.querySelector('[aria-label="Imágenes adjuntas"] img[src*="${newImage.id}"]')`);
  check('un hilo nuevo ajeno con el mismo texto no confirma el envío pendiente',true);
  const newRetry=await send(5);assert.equal(newRetry.attachments?.[0]?.id,newImage.id);
  await switchThread('b');await snapshotUser('new-confirmed',newRetry,newImage);
  await emit({type:'agent:started',ref:newRetry.ref,threadId:'new-confirmed'});
  await wait(`document.querySelector('button[aria-label="Cambiar de conversación"]').textContent.trim()==='QA new-confirmed'`);
  await openNew();await emit({type:'agent:error',ref:newRetry.ref,message:'Error tardío tras confirmación de hilo nuevo'});
  check('snapshot anterior a started confirma solo al llegar el ref correcto',await page.evaluate(`document.querySelector('${inputSelector}').value==='' && !document.querySelector('[aria-label="Imágenes adjuntas"]') && !document.querySelector('[aria-label^="Quitar la skill"]')`));
  await type('Started antes del snapshot');const startedFirst=await send(6);
  await emit({type:'agent:started',ref:startedFirst.ref,threadId:'started-first'});
  await snapshotUser('started-first',startedFirst);
  await wait(`document.querySelector('[data-text-region]').textContent.includes('Started antes del snapshot')`);
  await openNew();await emit({type:'agent:error',ref:startedFirst.ref,message:'Error tardío del orden inverso'});
  check('started anterior al snapshot conserva su confirmación',await page.evaluate(`document.querySelector('${inputSelector}').value===''`));
  await switchThread('b');
  check('todos los envíos mantienen el borrador independiente B',await page.evaluate(`document.querySelector('${inputSelector}').value==='Borrador B ampliado'`));
  assert.deepEqual(await page.evaluate('window.__sendQaResync'),[],'los deltas tienen revisiones válidas');
  const backendThreads=await page.evaluate<number>(`new Promise((resolve,reject)=>{const ws=new window.__sendQaNative(location.origin.replace(/^http/,'ws')+'/ws');const timer=setTimeout(()=>{ws.close();reject(Error('No llegó el estado real del servidor'));},5000);ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.type==='agents'){clearTimeout(timer);ws.close();resolve(m.threads.length);}};ws.onerror=()=>{clearTimeout(timer);ws.close();reject(Error('WS de verificación falló'));};})`);
  check('el servidor real no recibió ningún encargo',backendThreads===0);
  assert.equal(await page.evaluate('window.__sendQaSent.length'),6);
  assert.deepEqual(page.errors,[]);
  const result:{runtime:SessionRuntime;checks:string[];providerExecution:false;manualUploads:number;capturedSends:number;attachmentIds:string[]}={runtime:session.runtime,checks:accepted,providerExecution:false,manualUploads:3,capturedSends:6,attachmentIds:[firstImage.id,retryImage.id,newImage.id]};
  if(arg('out'))await writeFile(resolve(arg('out')!),JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result,null,2));
} finally {await session.close();}
