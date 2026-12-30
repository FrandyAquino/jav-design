import type { S8Ctx, S8State } from './sprint8Present.ts';
import type { Page } from './page.ts';
import { clickHeaderAction } from './headerActions.ts';

async function fill(p:Page,selector:string,value:string) {
  await p.eval(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'center'});Object.getOwnPropertyDescriptor(e instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await p.wait(80);
}
async function select(p:Page,label:string,value:string) {
  await p.eval(`(()=>{const e=document.querySelector(${JSON.stringify(`select[aria-label="${label}"]`)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('change',{bubbles:true}));})()`);await p.wait(100);
}
export function statesSprint11Handoff(ctx:S8Ctx):Record<string,S8State> {
  const {rpc,expect,shotAs}=ctx;
  async function seed(p:Page) {
    const {id}=await rpc<{id:string}>('createDocument',{name:'Sprint11 QA aislado',template:'blank'});
    await rpc('batch',{docId:id,variables:{brand:{type:'color',value:'#2563eb'},space:{type:'number',value:16}},ops:[
      {op:'insert',node:{id:'handoff-frame',name:'Checkout',type:'frame',width:640,height:480,fill:'#f8fafc',devReady:true,devAnnotation:'Usar landmarks y foco visible',children:[
        {id:'handoff-title',name:'Título',type:'text',x:32,y:40,width:560,text:'Tu próxima idea',fontSize:34,fill:'#172554',devAnnotation:'Un solo h1 por pantalla'},
        {id:'handoff-copy',name:'Descripción',type:'text',x:32,y:140,width:520,text:'Diseño, código y contexto en el mismo lugar.',fontSize:18,fill:'#475569'},
        {id:'handoff-button',name:'Continuar',type:'instance',ref:'handoff-component',x:32,y:200},
        {id:'handoff-material',name:'Material',type:'icon',icon:'arrow_forward',iconSet:'material',x:240,y:210,width:24,height:24},
        {id:'handoff-phosphor',name:'Phosphor',type:'icon',icon:'arrow-right',iconSet:'phosphor',x:290,y:210,width:24,height:24},
      ]}},
      {op:'insert',node:{id:'handoff-component',name:'Botón',type:'frame',reusable:true,x:800,width:180,height:48,fill:'$brand',radius:8,children:[{id:'handoff-label',type:'text',text:'Continuar',x:20,y:12,fill:'#fff',fontSize:16}]}},
    ]});
    await p.reload();await p.wait(550);await p.eval(ctx.watchOps);return id;
  }
  return {
    'handoff-dev':{about:'Dev hover, anotación con ack, movimiento/zoom, tokens y Code Connect',timeout:120000,run:async p=>{
      const name='handoff-dev',docId=await seed(p);
      await p.move(0,0);await p.tab('Dev');await p.click('[data-layer-id="handoff-frame"]');
      let codeReady=false;
      for(let i=0;i<40&&!codeReady;i++){await p.wait(100);codeReady=await p.eval<boolean>(`(()=>{const panel=document.querySelector('[data-jav-dev-panel]');return !!panel?.querySelector('pre')&&!panel.querySelector('[role="alert"]')&&panel.querySelector('pre').textContent.includes('svg')})()`);}
      const codeState=await p.eval<string>(`document.querySelector('[data-jav-dev-panel]')?.textContent.slice(-500)`);
      expect(name,codeReady,`código dev carga glifos Material y Phosphor (${codeReady?'ok':codeState})`);
      await p.clickText('Inspeccionar al pasar el cursor');
      await p.eval(`document.activeElement?.blur()`);await p.keyMod('0','Digit0',48,4);await p.wait(200);
      await ctx.takeOps(p);await p.hover('[data-jav-world] [data-jav-id="handoff-title"]');await p.wait(300);
      expect(name,await p.eval<boolean>(`!!document.querySelector('[data-jav-dev-measure]')`),'hover muestra medidas y specs');
      expect(name,(await ctx.takeOps(p)).length===0,'inspección sin operaciones');
      await shotAs(p,'handoff-dev-hover');
      await p.click('[data-layer-id="handoff-title"]');await fill(p,'textarea[aria-label="Anotación dev"]','H1 accesible con nombre claro');await p.clickText('Guardar entrega');await p.wait(250);
      await p.hover('[data-jav-world] [data-jav-id="handoff-copy"]');await p.wait(150);
      expect(name,await p.eval<boolean>(`document.querySelector('[data-jav-dev-panel]').textContent.includes('Título · Texto')`),'la selección fija código y entrega aunque cambie el hover');
      const read=await rpc<{nodes:{devAnnotation:string}[]}>('getNodes',{docId,ids:['handoff-title']});
      expect(name,read.nodes[0]?.devAnnotation==='H1 accesible con nombre claro','edición UI persistida por batch confirmado');
      await p.move(0,0);await p.click('[data-layer-id="handoff-component"]');
      const layoutMarker='[data-jav-dev-annotation="handoff-title"]';
      const layoutBefore=await p.eval<number>(`document.querySelector('${layoutMarker}').getBoundingClientRect().top`);
      await p.eval(`document.querySelector('[data-jav-world] [data-jav-id="handoff-title"]').style.top='55px'`);await p.wait(150);
      const layoutAfter=await p.eval<number>(`document.querySelector('${layoutMarker}').getBoundingClientRect().top`);
      expect(name,layoutAfter>layoutBefore,'remeasure de anotación no seleccionada tras cambio DOM sin ops');
      const marker='[data-jav-dev-annotation="handoff-title"]';
      const before=await p.eval<number>(`document.querySelector('${marker}').getBoundingClientRect().top`);
      await rpc('batch',{docId,ops:[{op:'update',id:'handoff-title',props:{y:70}}]});await p.wait(200);
      const after=await p.eval<number>(`document.querySelector('${marker}').getBoundingClientRect().top`);
      expect(name,after>before,'anotación se mueve con la capa');
      await p.eval(`document.activeElement?.blur()`);
      for(let i=0;i<7;i++)await p.keyMod('-','Minus',189,4);
      await p.wait(200);expect(name,await p.eval<boolean>(`document.querySelectorAll('[data-jav-dev-annotation]').length===0`),'anotaciones ocultas con zoom bajo');
      await p.keyMod('0','Digit0',48,4);await p.wait(200);
      await p.move(0,0);await p.click('[data-layer-id="handoff-component"]');await p.clickText('Conectar componente');
      await fill(p,'input[aria-label="Módulo del componente"]','@/components/button');await fill(p,'input[aria-label="Export del componente"]','Button');await p.clickText('Guardar conexión');await p.wait(200);
      const connected=await rpc<{nodes:{codeConnect?:{module:string}}[]}>('getNodes',{docId,ids:['handoff-component']});
      expect(name,connected.nodes[0]?.codeConnect?.module==='@/components/button','Code Connect se guarda desde UI');
      await shotAs(p,'handoff-code-connect');
      await p.click('[data-jav-tokens-disclosure] summary');
      await fill(p,'textarea[aria-label="Contenido de tokens"]',':root { --brand: #ff0000; --spacing: 24; }');await p.clickText('Revisar cambios');
      expect(name,await p.eval<boolean>(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Aplicar tokens')?.disabled===true`),'conflicto requiere confirmar reemplazo');
      await p.eval(`document.querySelector('[data-jav-token-sync] input[type="checkbox"]').click()`);await p.clickText('Aplicar tokens');await p.wait(250);
      const vars=await rpc<{variables:Record<string,{value:unknown}>}>('getVariables',{docId});
      expect(name,vars.variables.brand?.value==='#ff0000'&&vars.variables.spacing?.value===24,'sync UI escribe variables confirmadas');
      await shotAs(p,'handoff-token-sync');
      await p.viewport(1100,800);await p.wait(200);
      expect(name,await p.eval<boolean>(`(()=>{const panel=document.querySelector('[aria-label="Panel derecho"]');return panel.scrollWidth<=panel.clientWidth+1})()`),'panel no desborda a ancho compacto');
      await shotAs(p,'handoff-compact');await p.viewport();
    }},
    'handoff-versions':{about:'Dos versiones privadas, visual y código sin restaurar',timeout:120000,run:async p=>{
      const name='handoff-versions',docId=await seed(p);
      await clickHeaderAction(p,'Documento','Historial y versiones');await p.wait(250);
      await fill(p,'input[aria-label="Nombre de la versión nueva"]','Antes del encargo');await p.clickText('Guardar');await p.wait(250);
      await rpc('batch',{docId,ops:[{op:'update',id:'handoff-title',props:{text:'Entrega lista',fill:'#dc2626'}}]});await p.wait(450);
      await fill(p,'input[aria-label="Nombre de la versión nueva"]','Después del encargo');await p.clickText('Guardar');await p.wait(250);
      await p.clickText('Comparar versiones');await p.wait(300);
      const options=await p.eval<{value:string;text:string}[]>(`[...document.querySelector('select[aria-label="Versión antes"]').options].map(o=>({value:o.value,text:o.textContent}))`);
      await select(p,'Versión antes',options.find(o=>o.text.includes('Antes del encargo'))!.value);
      await select(p,'Versión después',options.find(o=>o.text.includes('Después del encargo'))!.value);await p.wait(400);
      expect(name,await p.eval<boolean>(`document.querySelectorAll('[data-jav-version-compare] iframe').length===2`),'muestra ambas versiones visuales');
      await p.eval(`document.querySelector('[data-jav-version-compare]').scrollIntoView({block:'start'})`);await shotAs(p,'handoff-compare-visual');
      await p.eval(`(()=>{const button=[...document.querySelectorAll('[data-jav-version-compare] button')].find(b=>b.textContent.trim()==='Código');if(!button)throw Error('No apareció la pestaña Código de comparación');button.dataset.compareCode='';})()`);await p.click('[data-compare-code]');await p.wait(150);
      expect(name,await p.eval<boolean>(`(()=>{const t=document.querySelector('[data-jav-version-compare]').textContent;return t.includes('Tu próxima idea')&&t.includes('Entrega lista')})()`),'comparación código muestra antes/después');
      await shotAs(p,'handoff-compare-code');
      const now=await rpc<{nodes:{text:string}[]}>('getNodes',{docId,ids:['handoff-title']});expect(name,now.nodes[0]?.text==='Entrega lista','comparar no restaura documento');
      await p.key('Escape','Escape',27);
    }},
  };
}
