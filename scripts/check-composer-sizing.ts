/** Ajuste del campo de prompt: contenido, borrado, límites y reserva JS; solo documento temporal. */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { blankDocument } from '../src/core/library/starter.ts';
import { startSession, until } from './benchmark/harness.ts';
const results=[];
for(const fallback of [false,true]) {
 const doc=blankDocument('Composer sizing');doc.pages[0]!.children=[{id:'shape',type:'rect',width:100,height:100}];
 const s=await startSession({docs:{sizing:doc}});
 try {
  await s.open(fallback?`(()=>{const supports=CSS.supports.bind(CSS);CSS.supports=(...a)=>a[0]==='field-sizing'?false:supports(...a);})()`:undefined);
  await s.page.evaluate(`[...document.querySelectorAll('[role="tab"]')].find(e=>e.textContent==='Agente').click()`);
  await until(()=>s.page.evaluate(`!!document.querySelector('textarea[aria-label="Mensaje para el agente"]')`));
  await s.page.evaluate(`document.fonts.ready`);
  if(fallback)await s.page.evaluate(`document.querySelector('textarea[aria-label="Mensaje para el agente"]').style.fieldSizing='fixed'`);
  const samples=[];
  for(const value of ['Hola','Una línea larga de contenido '.repeat(300),'x','Primera\nSegunda\nTercera\nCuarta\nQuinta','']) {
   await s.page.evaluate(`(()=>{const input=document.querySelector('textarea[aria-label="Mensaje para el agente"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,${JSON.stringify(value)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
   await s.page.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
   const measured=await s.page.evaluate<{height:number;value:string;scroll:number}>(`(()=>{const e=document.querySelector('textarea[aria-label="Mensaje para el agente"]');return {height:e.getBoundingClientRect().height,value:e.value,scroll:e.scrollHeight};})()`);
   assert.equal(measured.value,value);assert.ok(measured.height>=64&&measured.height<=201);
   if(value.length>1000)assert.ok(measured.height>=199&&measured.scroll>measured.height);
   if(value.length<5)assert.equal(measured.height,64);
   samples.push({characters:value.length,...measured,value:undefined});
  }
  assert.deepEqual(s.page.errors,[]);results.push({fallbackForced:fallback,samples});
 }finally{await s.close();}
}
const json=JSON.stringify({ok:true,results},null,2)+'\n';if(process.argv[2])await writeFile(process.argv[2],json);console.log(json);
