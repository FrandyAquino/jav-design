import type { S8Ctx, S8State } from './sprint8Present.ts';
import type { Page } from './page.ts';
import { blankDocument } from '../../src/core/library/starter.ts';
import type { RegistryPreviewView } from '../../src/core/registries/protocol.ts';

async function checked<T>(p: Page, expression: string): Promise<T> {
  const response = await p.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }) as { error?: { message: string }; result?: { exceptionDetails?: { text: string; exception?: { description?: string } }; result?: { value: T } } };
  if (response.error) throw new Error(response.error.message);
  if (response.result?.exceptionDetails) throw new Error(response.result.exceptionDetails.exception?.description ?? response.result.exceptionDetails.text);
  return response.result?.result?.value as T;
}
async function enter(p: Page, selector: string, value: string) {
  await p.eval(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw Error('Campo no encontrado');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
}
/** Solo estados UI: el interceptor no ejecuta código remoto ni acredita conversión/fidelidad. */
export function statesSprint15({ rpc, expect, shotAs }: S8Ctx): Record<string, S8State> {
  return { 's15-registry-fixtures': { about: 'Fixtures UI de catálogo, parciales, conflictos, error, cancelación, ajustes y viewport estrecho', timeout: 100_000, run: async raw => {
    const p: Page = { ...raw, eval: <T>(expression: string) => checked<T>(raw, expression) };
    await rpc('createDocument', { name: 'Sprint 15 fixtures UI', template: 'blank' });
    const document = blankDocument('Kit fixture UI');
    document.pages[0]!.children = [{ id: 'fixture-card', type: 'frame', reusable: true, width: 320, height: 160, fill: '#eff6ff', radius: 12, children: [{ id: 'fixture-title', type: 'text', text: 'Tarjeta editable', x: 20, y: 24, width: 270, height: 36, fontSize: 24, fill: '#1e3a8a' }] }];
    const preview: RegistryPreviewView = { token: 'fixture-preview', hash: 'a'.repeat(64), name: 'Kit fixture UI', document, changed: true, warnings: ['Fixture visual: no acredita la conversión de un proveedor.'], conflicts: [], consumers: [], items: [{ name: 'card', url: 'https://fixture.example/r/card.json', componentId: 'fixture-card', compatibility: 'partial', reasons: ['La animación no se traslada al canvas.'], nodes: 2, license: 'MIT', author: 'Fixture QA', dependencies: ['react'] }] };
    await p.send('Page.enable', {});
    const hook = await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const Native=window.WebSocket;const preview=${JSON.stringify(preview)};window.__s15Mode='normal';window.__s15Requests=[];window.WebSocket=class extends Native{constructor(...args){super(...args);if(String(args[0]).endsWith('/ws'))window.__s15Socket=this;}send(data){const m=JSON.parse(data);if(m.type!=='registry:request'){super.send(data);return;}window.__s15Requests.push(m);let result={};let ok=true,error;const catalog={name:'Registry fixture',url:'https://fixture.example/r/registry.json',individual:false,itemUrls:{card:'https://fixture.example/r/card.json',helper:'https://fixture.example/r/helper.json'},items:[{name:'card',title:'Tarjeta',type:'registry:ui',description:'Componente editable de muestra',author:'Fixture QA',categories:['Contenido'],dependencies:['react'],files:[{path:'card.tsx'}]},{name:'helper',type:'registry:lib',description:'Utilidad sin interfaz'}]};switch(m.action){case'list':result={subscriptions:[],origins:[]};break;case'poll':case'cancel':result={ok:true};break;case'catalog':case'prepare':window.__s15JobAction=m.action;result={jobId:'fixture-job'};break;case'job':result=window.__s15Mode==='loading'?{state:'running'}:window.__s15Mode==='error'?{state:'error',error:'Fixture: origen no disponible; reintenta'}:{state:'done',result:window.__s15JobAction==='catalog'?catalog:window.__s15Mode==='conflict'?{...preview,subscriptionId:'fixture-sub',conflicts:[{id:'fixture-conflict',kind:'component',name:'Tarjeta',reason:'Texto editado localmente y en el origen'}],consumers:[{docId:'consumer',name:'Diseño consumidor',changed:true,conflicts:[]}]}:preview};break;case'resolve':result={...preview,subscriptionId:'fixture-sub',conflicts:[]};break;case'install':ok=false;error='Fixture: la escritura no se ejecuta en esta captura';break;case'settings':result={origins:[{id:'fixture-origin',name:m.settings.name,url:m.settings.url,policy:'notify',configured:!!m.settings.token,credentialOrigin:'https://fixture.example'}]};break;default:ok=false;error='Acción fixture no implementada';}setTimeout(()=>this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({type:'registry:result',ref:m.ref,ok,result,error})})),80);}};})()` }) as { result?: { identifier?: string } };
    if (!hook.result?.identifier) throw new Error('No se instaló el interceptor explícito de registry');
    try {
      await p.reload(); await p.wait(700); await p.tab('Librerías'); await p.wait(300); await p.clickText('Importar registry de shadcn…'); await p.wait(350);
      expect('s15-registry-fixtures', await p.eval<boolean>(`!!document.querySelector('[data-jav-registries][open]')&&!!window.__s15Socket`), 'diálogo diferido abierto con interceptor fixture');
      await enter(p, '[data-jav-registries] input', 'https://fixture.example/r/registry.json'); await p.clickText('Explorar registry'); await p.wait(900);
      expect('s15-registry-fixtures', await p.eval<boolean>(`document.querySelector('[aria-label="Catálogo del registry"]')?.textContent.includes('2 elementos encontrados')`), 'catálogo y estimación visibles');
      await shotAs(p, 's15-catalog-fixture'); await p.clickText('Seleccionar todo'); await p.clickText('Convertir y previsualizar'); await p.wait(1100);
      expect('s15-registry-fixtures', await p.eval<boolean>(`document.querySelector('[aria-label="Vista previa del registry"]')?.textContent.includes('Parcial')`), 'compatibilidad parcial explícita');
      expect('s15-registry-fixtures', await p.eval<boolean>(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Importar kit editable')?.disabled===true`), 'parcial exige revisión antes de importar');
      expect('s15-registry-fixtures', await p.eval<boolean>(`document.querySelector('iframe[title="Capas editables de card"]')?.getAttribute('sandbox')===''`), 'resultado nativo en iframe sin scripts');
      await p.eval(`document.querySelector('[aria-label="Vista previa del registry"]')?.scrollIntoView({block:'start'})`); await p.wait(200); await shotAs(p, 's15-partial-fixture');
      await enter(p, '[data-jav-registries] input[maxlength="100"]', 'Kit ajustado');
      expect('s15-registry-fixtures', await p.eval<boolean>(`!document.querySelector('[aria-label="Vista previa del registry"]')`), 'cambiar nombre invalida candidato previo');
      await p.clickText('Convertir y previsualizar'); await p.wait(900);
      await p.eval(`document.querySelector('[aria-label="Catálogo del registry"] input[type="checkbox"]')?.click()`);
      expect('s15-registry-fixtures', await p.eval<boolean>(`!document.querySelector('[aria-label="Vista previa del registry"]')`), 'cambiar selección invalida candidato previo');
      await p.clickText('Seleccionar todo');
      await p.eval(`window.__s15Mode='conflict'`); await p.clickText('Convertir y previsualizar'); await p.wait(900);
      expect('s15-registry-fixtures', await p.eval<boolean>(`!!document.querySelector('[aria-label="Resolver Tarjeta"]')`), 'conflicto con elección explícita'); await p.eval(`document.querySelector('[aria-label="Resolver Tarjeta"]')?.scrollIntoView({block:'center'})`); await p.wait(200); await shotAs(p, 's15-conflict-fixture');
      await p.eval(`(()=>{const e=document.querySelector('[aria-label="Resolver Tarjeta"]');e.value='both';e.dispatchEvent(new Event('change',{bubbles:true}));})()`); await p.clickText('Revisar combinación'); await p.wait(250);
      expect('s15-registry-fixtures', await p.eval<boolean>(`window.__s15Requests.some(r=>r.action==='resolve'&&r.resolutions['fixture-conflict']==='both')`), 'mantener ambas transmite la resolución sin aplicar');
      await p.viewport(600, 850); await p.eval(`document.querySelector('[aria-label="Vista previa del registry"]')?.scrollIntoView({block:'start'})`); await p.wait(200); await shotAs(p, 's15-narrow-fixture');
      await p.eval(`document.querySelector('iframe[title="Capas editables de card"]')?.scrollIntoView({block:'center'})`); await p.wait(150); await shotAs(p, 's15-narrow-native-fixture');
      expect('s15-registry-fixtures', await p.eval<boolean>(`(()=>{const r=document.querySelector('[data-jav-registries]').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.height<=innerHeight;})()`), 'diálogo cabe en viewport estrecho'); await p.viewport();
      await p.clickText('Orígenes y tokens'); await p.wait(200); await shotAs(p, 's15-settings-fixture');
      expect('s15-registry-fixtures', await p.eval<boolean>(`document.querySelector('input[type="password"]')?.value===''`), 'credenciales no se precargan');
      await p.clickText('Importar y revisar'); await p.eval(`window.__s15Mode='error'`); await p.clickText('Explorar registry'); await p.wait(900);
      expect('s15-registry-fixtures', await p.eval<boolean>(`document.querySelector('[data-jav-registries] [role="alert"]')?.textContent.includes('origen no disponible')`), 'error con borrador conservado'); await shotAs(p, 's15-error-fixture');
      await p.eval(`window.__s15Mode='loading'`); await p.clickText('Explorar registry'); await p.wait(200); await shotAs(p, 's15-loading-fixture'); await p.clickText('Cancelar trabajo'); await p.wait(250);
      expect('s15-registry-fixtures', await p.eval<boolean>(`window.__s15Requests.some(r=>r.action==='cancel')&&!window.__s15Requests.some(r=>r.action==='install')`), 'cancelar no instala ni repite escrituras'); await shotAs(p, 's15-cancelled-fixture');
      await p.key('Escape', 'Escape', 27); await p.wait(100);
      expect('s15-registry-fixtures', await p.eval<boolean>(`!document.querySelector('[data-jav-registries]')`), 'Escape cierra sin instalar');
    } finally { await p.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: hook.result.identifier }); await p.viewport(); await p.reload(); }
  } } };
}
