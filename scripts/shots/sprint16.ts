import type { S8Ctx,S8State } from './sprint8Present.ts';
import type { Page } from './page.ts';
async function evaluate<T>(p:Page,expression:string):Promise<T> {
  const response=await p.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true}) as {error?:{message:string};result?:{exceptionDetails?:{text:string;exception?:{description?:string}};result?:{value:T}}};
  if(response.error)throw new Error(response.error.message);
  const error=response.result?.exceptionDetails;
  if(error)throw new Error(error.exception?.description || error.text);
  return response.result?.result?.value as T;
}
/** UI fixtures only: no provider execution or claim of orchestration acceptance. */
export function statesSprint16({rpc,expect,shotAs}:S8Ctx):Record<string,S8State> {
  return {'s16-team-fixtures':{about:'Fixtures UI: destino, errores, presencia combinada, claro/oscuro y reducción de movimiento; no acredita proveedores',timeout:120000,run:async raw=>{
    const p:Page={...raw,eval:<T>(expression:string)=>evaluate<T>(raw,expression)};
    const oldPreferences=await p.eval<string|null>(`localStorage.getItem('jav.editorPrefs')`);
    const {id}=await rpc<{id:string}>('createDocument',{name:'Sprint 16 fixtures UI',template:'blank'});
    await rpc('batch',{docId:id,ops:[{op:'insert',node:{id:'s16-frame',type:'frame',name:'Destino compartido',width:620,height:380,fill:'#ffffff',rotation:8,children:[{id:'s16-title',type:'text',text:'Un objetivo, un frame',x:32,y:36,width:480,height:60,fontSize:32,fill:'#172554'}]}}]});
    await p.send('Page.enable',{});
    const hook=await p.send('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{const Native=window.WebSocket;window.WebSocket=class extends Native {constructor(...args){super(...args);if(String(args[0]).endsWith('/ws')){window.__s16Socket=this;this.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.type==='doc')window.__s16Doc=m;});}}send(data){const m=JSON.parse(data);if(m.type==='team:request'){window.__s16Requests=(window.__s16Requests||[]).concat(m);setTimeout(()=>this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(m.action==='status'?{type:'team:result',ref:m.ref,ok:true,result:{teams:[]}}:{type:'team:result',ref:m.ref,ok:false,error:'Fixture UI: proveedor sin cuota; borrador conservado'})})),150);return;}super.send(data);}};})()`}) as {result?:{identifier?:string}};
    if(!hook.result?.identifier)throw new Error('No se pudo instalar interceptor WS del fixture');
    try {
      await p.reload();await p.wait(900);
      if(!await p.eval<boolean>(`!!window.__s16Socket && !!window.__s16Doc && window.__s16Requests?.some(r=>r.action==='status')`))throw new Error('Interceptor WS no activo: no se permite lanzar ningún equipo desde el fixture');
      await p.tab('Capas');
      if(!await p.click('[data-layer-id="s16-frame"]'))throw new Error('No apareció el frame del fixture en Capas');
      await p.tab('Agente');await p.wait(250);
      await p.eval(`window.__s16Socket.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({type:'agent:providers',providers:[{id:'claude',label:'Claude Code (fixture)',agentName:'Claude',available:true,models:[]},{id:'codex',label:'Codex (fixture)',agentName:'Codex',available:true,models:[]}]})}))`);
      // Spec 065 · D7: el equipo se inicia desde «Ejecución › Mejorar el frame seleccionado».
      await p.click('button[aria-label="Nueva conversación"]');await p.wait(250);
      await p.click('button[aria-label^="Ejecución"]');await p.wait(250);
      await p.click('[role="radiogroup"][aria-label="Agentes en paralelo"] [data-chip="2"]');await p.wait(200);
      expect('s16-team-fixtures',await p.eval<boolean>(`!document.querySelector('[role="radio"][data-mode="team"]')?.hasAttribute('aria-disabled')`),'destino inferido de la selección: la opción de equipo está habilitada');
      await p.click('[role="radio"][data-mode="team"]');await p.wait(200);
      await p.eval(`(()=>{const el=document.querySelector('textarea[aria-label="Encargo para los agentes"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'Mejora la jerarquía del destino seleccionado');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await p.key('Escape','Escape',27);await p.wait(300);
      await p.click('button[aria-label^="Iniciar equipo"]');await p.wait(400);
      if(!await p.eval<boolean>(`window.__s16Requests.some(r=>r.action==='launch'&&r.spec?.options?.maxWorkers===2&&r.spec?.target?.frameId==='s16-frame')`))throw new Error('El fixture no interceptó el lanzamiento');
      expect('s16-team-fixtures',await p.eval<boolean>(`[...document.querySelectorAll('[role="alert"]')].some(a=>a.textContent.includes('Fixture UI'))`),'error de proveedor mostrado sin ejecución real');
      expect('s16-team-fixtures',await p.eval<boolean>(`document.querySelector('textarea[aria-label="Encargo para los agentes"]').value.includes('Mejora')`),'borrador conservado tras envío/error');
      await shotAs(p,'s16-launch-fixture');
      await p.eval(`(()=>{const doc=window.__s16Doc;if(!doc?.doc?.pages?.[0]?.id)throw Error('No se recibió snapshot doc real');const now=new Date().toISOString();const target={docId:doc.id,pageId:doc.doc.pages[0].id,frameId:'s16-frame'};const participants=[{id:'p1',name:'Luna',color:0,role:'worker',activity:'editing',provider:'codex'},{id:'p2',name:'Ciro',color:1,role:'coordinator',activity:'reading',provider:'codex'},{id:'p3',name:'Sol',color:2,role:'worker',activity:'waiting',provider:'codex'}];window.__s16Team={id:'team-ui-fixture',objective:'Fixture: mejorar jerarquía compartida',target,options:{maxWorkers:3,maxRounds:3,maxRetries:1,timeoutMs:1200000,maxTokens:300000,providers:['codex']},phase:'working',generation:1,round:1,tasks:[{id:'t1',title:'Revisar encabezado',brief:'Fixture de tarea',criteria:['Jerarquía legible'],dependencies:[],scope:{roots:['s16-title'],variables:[],components:[],themes:false},state:'running',attempts:1}],participants,decisions:['Conservar el frame existente'],messages:[{id:1,from:'p3',kind:'blocker',text:'Esperando contrato de tipografía',at:now}],createdAt:now,updatedAt:now,usage:{inputTokens:2400,outputTokens:320,costUsd:0,costKnown:false},checkpoint:{changed:0,reverted:false}};window.__s16Emit=()=>window.__s16Socket.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({type:'team:state',state:window.__s16Team,presence:window.__s16Team.phase==='working'?window.__s16Team.participants.map(p=>({teamId:window.__s16Team.id,participantId:p.id,name:p.name,color:p.color,target,activity:p.activity,expiresAt:Date.now()+15000})):[]})}));window.__s16Emit();})()`);
      await p.wait(600);
      await shotAs(p,'s16-plan-fixture');
      const withPresence=await rpc<{data:string}>('exportImage',{docId:id,id:'s16-frame',format:'png',scale:1});
      expect('s16-team-fixtures',await p.eval<boolean>(`document.querySelector('[data-team-presence]')?.textContent.includes('Luna')&&document.querySelector('[data-team-presence]')?.textContent.includes('Ciro')&&document.querySelector('[data-team-presence]')?.textContent.includes('Esperando')`),'presencia combinada con actividades distintas');
      expect('s16-team-fixtures',await p.eval<boolean>(`!document.querySelector('[data-jav-world] [data-team-presence]')&&getComputedStyle(document.querySelector('[data-team-presence]')).pointerEvents==='none'`),'overlay fuera del mundo exportable y sin eventos');
      await p.eval(`localStorage.setItem('jav.editorPrefs',JSON.stringify({v:1,theme:'light',motion:'system'}));window.dispatchEvent(new StorageEvent('storage',{key:'jav.editorPrefs'}))`);
      expect('s16-team-fixtures',await p.eval<boolean>(`document.body.dataset.javTheme==='light'`),'preferencias aplican tema claro real');await shotAs(p,'s16-light-fixture');
      await p.eval(`localStorage.setItem('jav.editorPrefs',JSON.stringify({v:1,theme:'dark',motion:'system'}));window.dispatchEvent(new StorageEvent('storage',{key:'jav.editorPrefs'}))`);
      expect('s16-team-fixtures',await p.eval<boolean>(`document.body.dataset.javTheme==='dark'`),'preferencias aplican tema oscuro real');await shotAs(p,'s16-dark-fixture');
      await p.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});await p.wait(100);
      expect('s16-team-fixtures',await p.eval<boolean>(`document.body.dataset.javMotion==='reduce'`),'movimiento reducido real');await shotAs(p,'s16-reduced-fixture');
      await p.eval(`window.__s16Team={...window.__s16Team,phase:'stopped',updatedAt:new Date().toISOString()};window.__s16Emit()`);await p.wait(200);
      expect('s16-team-fixtures',await p.eval<boolean>(`!document.querySelector('[data-team-presence]')?.textContent.includes('Luna')&&!document.querySelector('[data-team-presence]')?.textContent.includes('Ciro')&&!document.querySelector('[data-team-presence]')?.textContent.includes('Sol')`),'parada retira participantes del equipo aunque haya presencia externa de exportación');
      await shotAs(p,'s16-stopped-fixture');
      await p.eval(`window.__s16Socket.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({type:'presence',entry:{agent:'Codex externo fixture',action:'Mirando',nodeIds:['s16-title'],docId:window.__s16Doc.id,pageId:window.__s16Doc.doc.pages[0].id,frameId:'s16-frame',expiresAt:Date.now()+1600}})}))`);
      await p.wait(300);
      expect('s16-team-fixtures',await p.eval<boolean>(`document.querySelector('[data-team-presence]')?.textContent.includes('Codex externo fixture')&&document.querySelector('[data-team-presence]')?.textContent.includes('Mirando')`),'evento externo real muestra frame y actividad');
      await shotAs(p,'s16-external-fixture');
      await p.wait(1600);
      expect('s16-team-fixtures',await p.eval<boolean>(`!document.querySelector('[data-team-presence]')?.textContent.includes('Codex externo fixture')`),'TTL externo retira presencia sin otro evento');
      await shotAs(p,'s16-external-expired-fixture');
      const withoutPresence=await rpc<{data:string}>('exportImage',{docId:id,id:'s16-frame',format:'png',scale:1});
      expect('s16-team-fixtures',withPresence.data===withoutPresence.data,'PNG real idéntico con presencia y sin presencia');
      await p.eval(`window.__s16All=window.__s16Team.participants;window.__s16Team={...window.__s16Team,phase:'working',participants:[window.__s16All[0]],updatedAt:new Date().toISOString()};window.__s16Emit()`);
      await p.wait(250);
      expect('s16-team-fixtures',await p.eval<boolean>(`document.querySelector('[data-team-presence]')?.textContent.includes('Luna')&&!document.querySelector('[data-team-presence]')?.textContent.includes('Ciro')`),'un trabajador muestra su identidad sin participantes ficticios');
      await shotAs(p,'s16-single-fixture');
      await p.eval(`window.__s16Team={...window.__s16Team,participants:window.__s16All,updatedAt:new Date().toISOString()};window.__s16Emit()`);
      await rpc('batch',{docId:id,ops:[{op:'addPage',name:'Otra página'}]});await p.wait(250);
      const originalPage=await p.eval<string>(`window.__s16Team.target.pageId`);
      const otherPage=await p.eval<string>(`[...document.querySelectorAll('[data-page-id]')].find(e=>e.dataset.pageId!==window.__s16Team.target.pageId)?.dataset.pageId`);
      if(!otherPage)throw new Error('No se creó la segunda página real');
      await p.click(`[data-page-id="${otherPage}"]`);await p.wait(300);
      expect('s16-team-fixtures',await p.eval<boolean>(`!document.querySelector('[data-team-presence]')?.textContent.includes('Luna')`),'cambiar de página oculta presencia del destino original');
      await shotAs(p,'s16-other-page-fixture');
      await p.click(`[data-page-id="${originalPage}"]`);await p.wait(300);
      expect('s16-team-fixtures',await p.eval<boolean>(`document.querySelector('[data-team-presence]')?.textContent.includes('Luna')`),'volver a la página restaura presencia sin cambiar destino');
      await p.viewport(760,850);await p.wait(250);await shotAs(p,'s16-narrow-fixture');await p.viewport();
      const wheel=await p.eval<{x:number;y:number;scale:number}>(`(()=>{const el=document.querySelector('[data-jav-id="s16-frame"]'),r=el.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2,scale:new DOMMatrix(getComputedStyle(document.querySelector('[data-jav-world]')).transform).a};})()`);
      await p.send('Input.dispatchMouseEvent',{type:'mouseWheel',x:wheel.x,y:wheel.y,deltaX:0,deltaY:160,modifiers:2});await p.wait(250);
      expect('s16-team-fixtures',await p.eval<number>(`new DOMMatrix(getComputedStyle(document.querySelector('[data-jav-world]')).transform).a`)<wheel.scale,'zoom real reduce escala sin perder presencia');
      await shotAs(p,'s16-zoom-fixture');
      await rpc('batch',{docId:id,ops:[{op:'insert',node:{id:'s16-clip',type:'frame',name:'Recorte',width:420,height:260,clip:true,fill:'#f5f5f5'}},{op:'move',id:'s16-frame',parent:'s16-clip'}]});
      await p.wait(350);
      expect('s16-team-fixtures',await p.eval<boolean>(`(()=>{const el=document.querySelector('[data-jav-id="s16-clip"]'),svg=document.querySelector('[data-team-presence] svg');if(!el||!svg)return false;const r=el.getBoundingClientRect(),s=svg.getBoundingClientRect(),polys=[...svg.querySelectorAll('polygon')];return polys.length>0&&polys.every(poly=>poly.getAttribute('points').split(' ').every(point=>{const [x,y]=point.split(',').map(Number);return x+s.left>=r.left-2&&x+s.left<=r.right+2&&y+s.top>=r.top-2&&y+s.top<=r.bottom+2;}));})()`),'contorno girado respeta el recorte real del ancestro');
      await shotAs(p,'s16-clipped-fixture');
    } finally {
      await p.eval(`(()=>{const old=${JSON.stringify(oldPreferences)};if(old===null)localStorage.removeItem('jav.editorPrefs');else localStorage.setItem('jav.editorPrefs',old);window.dispatchEvent(new StorageEvent('storage',{key:'jav.editorPrefs'}));})()`);
      await p.send('Page.removeScriptToEvaluateOnNewDocument',{identifier:hook.result.identifier});
      await p.send('Emulation.setEmulatedMedia',{features:[]});
      await p.reload();
    }
  }}};
}
