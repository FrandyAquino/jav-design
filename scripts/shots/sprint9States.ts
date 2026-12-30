import { clickHeaderAction } from "./headerActions.ts";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
/** Solo mediante ui-shots --blank-docs: servidor, documentos y Chrome privados. */
import type { S8Ctx, S8State } from './sprint8Present.ts';
import type { Page } from './page.ts';
const PLAYER='[aria-label="Reproducir prototipo"]', ACTIVE=`${PLAYER} [data-active="true"]`;
export function statesSprint9States(ctx:S8Ctx):Record<string,S8State> {
 const {rpc,expect,shotAs}=ctx;
 async function seed(p:Page) {
  const {id}=await rpc<{id:string}>('createDocument',{name:'S9 Estados aislados',template:'blank'});
  await rpc('batch',{docId:id,ops:[
   {op:'insert',node:{id:'states-set',name:'Botones',type:'frame',x:1200,width:1200,height:400,variantSet:{axes:[{id:'size',name:'Tamaño',values:['sm','lg']},{id:'state',name:'Estado',values:['base','hover','pressed','focus']}]},children:['sm','lg'].flatMap((size,j)=>['base','hover','pressed','focus'].map((state,i)=>({id:`states-${size}-${state}`,name:`${size} ${state}`,type:'frame',reusable:true,variant:{size,state},x:i*240,y:j*110,width:size==='sm'?160:240,height:80,fill:['#334155','#2563eb','#dc2626','#7c3aed'][i],radius:12,children:[{id:`states-${size}-${state}-label`,name:'Etiqueta',type:'text',text:`${size} interactivo`,x:16,y:24,fontSize:18,fill:'#ffffff'}]})))}},
   {op:'insert',node:{id:'states-wrapper',name:'Wrapper',type:'frame',reusable:true,x:1200,y:600,width:260,height:100,children:[{id:'states-inner',name:'Anidada',type:'instance',ref:'states-sm-base',x:10,y:10}]}},
   {op:'insert',node:{id:'states-screen',name:'Estados · inicio',type:'frame',width:800,height:600,fill:'#f8fafc',children:[
    {id:'states-title',type:'text',text:'Hover · pressed · focus',x:40,y:30,fontSize:30},
    {id:'states-one',name:'Pequeño',type:'instance',ref:'states-sm-base',x:60,y:130},
    {id:'states-two',name:'Grande',type:'instance',ref:'states-lg-base',x:360,y:130},
    {id:'states-nested-one',type:'instance',ref:'states-wrapper',x:60,y:320},
    {id:'states-nested-two',type:'instance',ref:'states-wrapper',x:360,y:320},
   ]}},
   {op:'insert',node:{id:'states-overlay',name:'Overlay estados',type:'frame',x:2300,width:400,height:240,fill:'#fef3c7',prototype:[{trigger:'click',action:'back'}],children:[{id:'states-overlay-instance',type:'instance',ref:'states-sm-base',x:80,y:80}]}},
  ]});
  await p.reload();await p.wait(450);await p.eval(ctx.watchOps);return id;
 }
 async function select(p:Page,label:string,value:string){await p.eval(`(()=>{const e=document.querySelector(${JSON.stringify(`select[aria-label="${label}"]`)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('change',{bubbles:true}));})()`);await p.wait(50);}
 const el=(id:string)=>`${ACTIVE} [data-jav-id="${id}"]`;
 async function color(p:Page,id:string){return p.eval<string>(`getComputedStyle(document.querySelector(${JSON.stringify(el(id))})).backgroundColor`);}
 async function point(p:Page,id:string){return p.eval<{x:number;y:number}>(`(()=>{const r=document.querySelector(${JSON.stringify(el(id))}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);}
 const base='rgb(51, 65, 85)',hover='rgb(37, 99, 235)',pressed='rgb(220, 38, 38)',focus='rgb(124, 58, 237)';
 return {
  'states-editor-player':{about:'UI config, real paints, two sizes, nested paths, outside up/cancel, keyboard repeat, overlay and zero ops',timeout:120000,run:async p=>{
   const name='states-editor-player',docId=await seed(p);
   await p.tab('Diseño');await p.click('[data-layer-id="states-set"]');await p.wait(350);
   await p.clickText('Configurar estados');
   for(const [label,state] of [['Al pasar','hover'],['Al pulsar','pressed'],['Con foco','focus']])await select(p,`${label} · Estado`,state!);
   await p.eval(`document.querySelector('select[aria-label="Con foco · Estado"]').scrollIntoView({block:'center'})`);
   await p.eval(`document.querySelector('[role="separator"][aria-label="Ancho del panel derecho"]').focus()`);await p.key('Home','Home',36);await p.wait(80);
   expect(name,await p.eval<boolean>(`(()=>{const panel=document.querySelector('aside[aria-label="Panel derecho"]'),selects=[...panel.querySelectorAll('select')];return Math.round(panel.getBoundingClientRect().width)===330&&selects.every(s=>s.getBoundingClientRect().right<=panel.getBoundingClientRect().right)})()`),'selectores caben en panel 320 px');
   await shotAs(p,'states-inspector-draft');await p.clickText('Guardar estados');await p.wait(300);
   const read=await rpc<{nodes:{variantSet:{states:unknown}}[]}>('getNodes',{docId,ids:['states-set'],depth:0});
   expect(name,!!read.nodes[0]?.variantSet?.states,'UI guarda mapping por WS/batch');
   await rpc('setPrototypeLinks',{docId,id:'states-one',links:[{trigger:'click',action:'overlay',targetId:'states-overlay'}]});await p.wait(200);
   const saved=await rpc<{nodes:unknown[]}>('getNodes',{docId,depth:20});writeFileSync(join(ctx.out,'states-fixture.jav'),JSON.stringify({format:'jav',version:2,name:'Estados QA privado',variables:{},pages:[{id:'qa',name:'QA',children:saved.nodes}]}));
   await p.click('[data-layer-id="states-screen"]');await clickHeaderAction(p,'Diseñar','Reproducir prototipo');await p.wait(350);await p.move(2,2);
   expect(name,await p.eval<boolean>(`document.activeElement?.dataset.javId==='states-one'`) && await color(p,'states-one')===focus,'el foco inicial pinta Focus antes de otra interacción');
   await shotAs(p,'states-initial-focus');
   // El foco en la barra deja una base limpia antes de enfocar componentes explícitamente.
   await p.eval(`document.querySelector('${PLAYER} button').focus()`);await p.wait(80);await ctx.takeOps(p);
   const before=JSON.stringify(await rpc('getNodes',{docId,ids:['states-screen','states-set'],depth:8}));
   expect(name,await color(p,'states-one')===base&&await color(p,'states-two')===base,'base pinta dos tamaños');
   expect(name,await p.eval<boolean>(`(()=>{const a=document.querySelector(${JSON.stringify(el('states-one'))}),b=document.querySelector(${JSON.stringify(el('states-two'))});return a.offsetWidth===160&&b.offsetWidth===240})()`),'tamaños conservados');
   await shotAs(p,'states-base');
   await p.hover(el('states-two'));await p.wait(80);expect(name,await color(p,'states-two')===hover&&await color(p,'states-one')===base,'hover independiente');
   await p.hover(`${el('states-two')} [data-jav-type="text"]`);await p.wait(60);expect(name,await color(p,'states-two')===hover,'mover entre hijos conserva hover');await shotAs(p,'states-hover');
   let q=await point(p,'states-two');await p.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...q});await p.wait(80);
   expect(name,await color(p,'states-two')===pressed,'pressed visual real');await shotAs(p,'states-pressed');
   await p.move(3,3);await p.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:3,y:3});await p.wait(80);
   expect(name,await color(p,'states-two')===focus,'up fuera termina pressed y conserva focus');
   q=await point(p,'states-two');await p.move(q.x,q.y);await p.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...q});await p.wait(50);
   await p.eval(`document.querySelector(${JSON.stringify(el('states-two'))}).dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:1,isPrimary:true}))`);await p.wait(70);
   expect(name,await color(p,'states-two')===hover,'pointercancel simulado libera pressed');await p.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...q});await p.move(3,3);
   await p.eval(`window.__statesFocused=document.querySelector(${JSON.stringify(el('states-two'))});window.__statesFocused.focus()`);await p.wait(80);
   expect(name,await color(p,'states-two')===focus,'focus visual sin hover');await shotAs(p,'states-focus');
   await p.send('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32});await p.wait(70);
   await p.send('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32,autoRepeat:true});await p.wait(70);
   expect(name,await color(p,'states-two')===pressed,'espacio mantenido pressed');
   expect(name,await p.eval<boolean>('document.activeElement===window.__statesFocused'),'foco DOM estable durante variante');
   await p.send('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});await p.wait(70);expect(name,await color(p,'states-two')===focus,'keyup vuelve a focus');
   await p.key('Tab','Tab',9);await p.wait(70);expect(name,await p.eval<boolean>(`document.activeElement?.dataset.javId==='states-nested-one/Anidada#0'`),'Tab alcanza instancia anidada sin enlace');
   expect(name,await color(p,'states-nested-one/Anidada#0')===focus&&await color(p,'states-nested-two/Anidada#0')===base,'nested independiente por ruta');await shotAs(p,'states-nested');
   await p.keyMod('Tab','Tab',9,8);await p.wait(50);expect(name,await p.eval<boolean>(`document.activeElement===window.__statesFocused`),'Shift Tab conserva orden');
   await p.hover(el('states-one'));await p.wait(50);expect(name,await color(p,'states-one')===hover,'hover tamaño pequeño');await p.move(3,3);
   await p.eval(`document.querySelector(${JSON.stringify(el('states-one'))}).focus()`);await p.wait(50);expect(name,await color(p,'states-one')===focus,'focus tamaño pequeño');
   await p.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
   await p.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,autoRepeat:true});await p.wait(50);
   expect(name,await color(p,'states-one')===pressed,'Enter mantenido no navega antes de soltar');
   await p.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await p.wait(120);
   expect(name,await p.eval<boolean>(`document.querySelectorAll('${PLAYER} [data-active]').length===2&&!!document.querySelector(${JSON.stringify(el('states-overlay'))})`),'una sola navegación overlay por teclado');
   expect(name,await p.eval<boolean>(`getComputedStyle(document.querySelector('${PLAYER} [data-active="false"] [data-jav-id="states-one"]')).backgroundColor==='${base}'`),'overlay limpia pressed en capa inactiva');
   await p.eval(`document.querySelector(${JSON.stringify(el('states-overlay'))}).dispatchEvent(new MouseEvent('click',{bubbles:true,detail:0}))`);await p.wait(20);
   expect(name,await p.eval<boolean>(`document.querySelectorAll('${PLAYER} [data-active]').length===2`),'clic sintético posterior a keyup no duplica navegación');
   await shotAs(p,'states-overlay');await p.key('Enter','Enter',13);await p.wait(100);
   expect(name,await p.eval<boolean>(`document.querySelectorAll('${PLAYER} [data-active]').length===1`),'volver una vez cierra overlay');
   await p.move(3,3);await p.clickText('Reiniciar');await p.wait(100);
   expect(name,await color(p,'states-one')===focus,'reiniciar sincroniza la variante del foco restaurado');
   await p.eval(`document.querySelector('${PLAYER} button').focus()`);await p.wait(50);
   expect(name,await color(p,'states-two')===base&&await color(p,'states-nested-one/Anidada#0')===base,'reiniciar limpia estados');
   await p.clickText('Salir');expect(name,(await ctx.takeOps(p)).length===0,'interacciones cero ops');
   expect(name,before===JSON.stringify(await rpc('getNodes',{docId,ids:['states-screen','states-set'],depth:8})),'documento sin cambios');
   ctx.notes[name]='CDP real mouse/keyboard; pointercancel es evento sintético explícito. Preview independiente y plataformas quedan al padre.';
  }},
  'states-cleanup':{about:'Touch/blur/lostcapture simulation, key cleanup on restart, frame/revision invalidation, incomplete mapping',timeout:90000,run:async p=>{
   const name='states-cleanup',docId=await seed(p);
   const read=await rpc<{nodes:{variantSet:unknown}[]}>('getNodes',{docId,ids:['states-set'],depth:0});
   await rpc('batch',{docId,ops:[{op:'update',id:'states-set',props:{variantSet:{...read.nodes[0].variantSet as object,states:{hover:{state:'hover'},pressed:{state:'pressed'},focus:{state:'focus'}}}}},{op:'delete',id:'states-lg-hover'}]});
   await rpc('setPrototypeLinks',{docId,id:'states-one',links:[{trigger:'click',action:'navigate',targetId:'states-overlay'}]});await p.wait(200);
   await p.tab('Diseño');await p.click('[data-layer-id="states-set"]');await p.wait(200);
   expect(name,await p.eval<boolean>(`document.body.textContent.includes('Configuración incompleta')`),'inspector avisa combinación ausente');await shotAs(p,'states-incomplete');
   await p.click('[data-layer-id="states-screen"]');await clickHeaderAction(p,'Diseñar','Reproducir prototipo');await p.wait(200);await p.move(3,3);await p.eval(`document.querySelector('${PLAYER} button').focus()`);await ctx.takeOps(p);
   await p.hover(el('states-two'));await p.wait(70);expect(name,await color(p,'states-two')===base,'combinación ausente conserva base sin cambiar tamaño');await p.move(3,3);
   await p.eval(`(()=>{const e=document.querySelector(${JSON.stringify(el('states-two'))});e.dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'touch',pointerId:8,isPrimary:true}));})()`);await p.wait(50);expect(name,await color(p,'states-two')===base,'touch simulado no activa hover');
   await p.eval(`(()=>{const e=document.querySelector(${JSON.stringify(el('states-two'))});e.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'touch',pointerId:8,isPrimary:true,button:0}));})()`);await p.wait(50);expect(name,await color(p,'states-two')===pressed,'touch simulado pressed');
   await p.eval(`document.querySelector(${JSON.stringify(el('states-two'))}).dispatchEvent(new PointerEvent('lostpointercapture',{bubbles:true,pointerId:8}))`);await p.wait(50);expect(name,await color(p,'states-two')===focus,'lostpointercapture simulado limpia pressed');
   await p.send('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32});await p.wait(50);expect(name,await color(p,'states-two')===pressed,'pressed antes de blur');
   await p.eval(`window.dispatchEvent(new Event('blur'))`);await p.wait(50);expect(name,await color(p,'states-two')===base,'blur simulado limpia todos los estados');
   await p.send('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});await p.wait(50);expect(name,await color(p,'states-two')===base,'keyup cancelado no reactiva');
   await p.eval(`document.querySelector(${JSON.stringify(el('states-one'))}).focus()`);await p.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await p.wait(50);
   await p.clickText('Reiniciar');await p.wait(50);await p.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await p.wait(50);
   expect(name,await p.eval<boolean>(`!!document.querySelector(${JSON.stringify(el('states-screen'))})`),'reiniciar cancela teclado pendiente sin navegación');
   await p.click(el('states-one'));await p.wait(70);expect(name,await p.eval<boolean>(`!!document.querySelector(${JSON.stringify(el('states-overlay'))})`),'clic navega frame una vez');
   await p.clickText('Volver');await p.wait(70);await p.eval(`document.querySelector('${PLAYER} button').focus()`);await p.move(3,3);await p.wait(50);
   expect(name,await color(p,'states-one')===base&&await color(p,'states-two')===base,'volver restaura base limpia');
   await p.eval(`document.querySelector(${JSON.stringify(el('states-two'))}).focus()`);await p.send('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32});await p.wait(50);
   await rpc('batch',{docId,ops:[{op:'update',id:'states-title',props:{text:'Nueva revisión'}}]});await p.wait(150);
   expect(name,!await p.eval<boolean>(`!!document.querySelector('${PLAYER}')`),'revisión cierra sesión con pressed pendiente');await p.send('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});
   expect(name,(await ctx.takeOps(p)).length===0,'limpieza/revisión/eventos no envían ops');
   ctx.notes[name]='Touch, blur y lostpointercapture son eventos SIMULADOS. Mouse/keyboard de los otros escenarios son CDP reales.';
  }},
  'states-focus-replacement':{about:'Focus survives variant renderer type replacement and held-key release resolves the current root',timeout:60000,run:async p=>{
   const name='states-focus-replacement',docId=await seed(p);
   const read=await rpc<{nodes:{variantSet:unknown}[]}>('getNodes',{docId,ids:['states-set'],depth:0});
   await rpc('batch',{docId,ops:[{op:'update',id:'states-set',props:{variantSet:{...read.nodes[0].variantSet as object,states:{focus:{state:'focus'},pressed:{state:'pressed'}}}}},{op:'replace',id:'states-lg-focus',node:{id:'states-lg-focus',type:'icon',reusable:true,variant:{size:'lg',state:'focus'},width:240,height:80,fill:'#7c3aed',icon:'circle'}}]});await p.wait(180);
   await p.tab('Diseño');await p.click('[data-layer-id="states-screen"]');await clickHeaderAction(p,'Diseñar','Reproducir prototipo');await p.wait(200);await ctx.takeOps(p);
   await p.eval(`window.__statesFocusEvents=[];for(const t of ['focusin','focusout','keydown','keyup'])document.addEventListener(t,e=>window.__statesFocusEvents.push({type:e.type,target:e.target?.dataset?.javId,kind:e.target?.dataset?.javType,related:e.relatedTarget?.dataset?.javId,key:e.key}),true);document.querySelector(${JSON.stringify(el('states-two'))}).focus()`);await p.wait(100);
   expect(name,await p.eval<boolean>(`document.activeElement?.dataset.javId==='states-two'&&document.activeElement.dataset.javType==='icon'`),'focus permanece en variante icon real');
   await p.send('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32});await p.wait(100);
   writeFileSync(join(ctx.out,'focus-replacement-dom.json'),JSON.stringify(await p.eval(`({active:document.activeElement?.outerHTML,node:document.querySelector(${JSON.stringify(el('states-two'))})?.outerHTML,events:window.__statesFocusEvents})`),null,2));
   expect(name,await color(p,'states-two')===pressed&&await p.eval<boolean>(`document.activeElement?.dataset.javId==='states-two'`),'pressed frame conserva foco tras reemplazar icon');
   await p.send('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32,autoRepeat:true});await p.send('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});await p.wait(100);
   expect(name,await p.eval<boolean>(`document.activeElement?.dataset.javId==='states-two'&&document.activeElement.dataset.javType==='icon'`),'keyup limpia pressed aunque su DOM original fue sustituido');
   await shotAs(p,'states-focus-renderer');await p.clickText('Salir');expect(name,(await ctx.takeOps(p)).length===0,'reemplazos de renderer sin ops');
  }},
  'states-slot-links':{about:'Real slot content keeps click/keyboard navigation through ephemeral ids',timeout:60000,run:async p=>{
   const name='states-slot-links',docId=await seed(p);
   const read=await rpc<{nodes:{variantSet:unknown}[]}>('getNodes',{docId,ids:['states-set'],depth:0});
   await rpc('batch',{docId,ops:[{op:'update',id:'states-set',props:{variantSet:{...read.nodes[0].variantSet as object,states:{hover:{state:'hover'},pressed:{state:'pressed'},focus:{state:'focus'}}}}},...['base','hover','pressed','focus'].map(state=>({op:'insert',parent:`states-lg-${state}`,node:{id:`slot-${state}`,name:'Slot',type:'frame',slot:{},x:10,y:50,width:200,height:25}})),{op:'insert',parent:'states-two/slot-base',node:{id:'slot-link',name:'Enlace propio',type:'text',text:'Abrir overlay desde slot',prototype:[{trigger:'click',action:'overlay',targetId:'states-overlay'}],fill:'#ffffff'}}]});await p.wait(200);
   await p.tab('Diseño');await p.click('[data-layer-id="states-screen"]');await clickHeaderAction(p,'Diseñar','Reproducir prototipo');await p.wait(250);await ctx.takeOps(p);
   await p.click(`${ACTIVE} [data-prototype-source="slot-link"]`);await p.wait(100);
   expect(name,await p.eval<boolean>(`!!document.querySelector(${JSON.stringify(el('states-overlay'))})`),'slot navega con su enlace propio tras cambiar variante hover');
   await p.clickText('Volver');await p.wait(80);await p.move(3,3);await p.eval(`document.querySelector('${ACTIVE} [data-prototype-source="slot-link"]').focus()`);await p.key('Enter','Enter',13);await p.wait(80);
   expect(name,await p.eval<boolean>(`!!document.querySelector(${JSON.stringify(el('states-overlay'))})`),'slot navega por teclado');await shotAs(p,'states-slot-overlay');await p.clickText('Salir');
   expect(name,(await ctx.takeOps(p)).length===0,'enlaces de slots sin ops');
  }},
  'states-draft-conflict':{about:'Concurrent mapping edit preserves draft and server data',timeout:60000,run:async p=>{
   const name='states-draft-conflict',docId=await seed(p);await p.tab('Diseño');await p.click('[data-layer-id="states-set"]');await p.wait(300);await p.clickText('Configurar estados');await select(p,'Al pasar · Estado','hover');
   const def={axes:[{id:'size',name:'Tamaño',values:['sm','lg']},{id:'state',name:'Estado',values:['base','hover','pressed','focus']}],states:{focus:{state:'focus'}}};
   await rpc('batch',{docId,ops:[{op:'update',id:'states-set',props:{variantSet:def}}]});await p.wait(180);await ctx.takeOps(p);await p.clickText('Guardar estados');await p.wait(120);
   expect(name,(await ctx.takeOps(p)).length===0,'borrador obsoleto no emite ops');
   expect(name,await p.eval<boolean>(`document.body.textContent.includes('Los estados cambiaron mientras editabas')&&!!document.querySelector('select[aria-label="Al pasar · Estado"]')`),'avisa y conserva borrador');await shotAs(p,name);
  }},
 };
}
