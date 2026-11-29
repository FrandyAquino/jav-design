/** Compara geometría visual de etiquetas entre builds, con entradas/servidores/documentos aislados. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { blankDocument } from '../src/core/library/starter.ts';
import { startSession, until, sleep } from './benchmark/harness.ts';
const arg=(n:string)=>{const i=process.argv.indexOf(`--${n}`);return i<0?undefined:process.argv[i+1];};
const baseline=arg('baseline');assert.ok(baseline,'--baseline obligatorio');
const snapshots:Record<string, {name:string;labels:{id:string;text:string;x:number;y:number;w:number;h:number;color:string;font:string}[];width:number;height:number;png:string}[]>={};
const pixels:{name:string;different:number;labelDifferent:number;total:number}[]=[];
for(const [name,distDir] of [['baseline',baseline],['candidate',arg('candidate')??'dist']] as const){
 const doc=blankDocument('Frame labels');doc.pages[0]!.children=[
  {id:'a',type:'frame',name:'Nombre largo de frame para conservar su truncado e interacción',x:0,y:0,width:180,height:180,fill:'#334155'},
  {id:'b',type:'frame',name:'Componente rotado con nombre largo',x:380,y:140,width:200,height:100,rotation:22,reusable:true,fill:'#7c3aed'},
  {id:'negative',type:'frame',name:'Frame negativo',x:-240,y:300,width:240,height:180,fill:'#0f766e'},
  {id:'edge',type:'frame',name:'Etiqueta larga junto al borde derecho',x:700,y:60,width:30,height:40,fill:'#f59e0b'},
  {id:'responsive',type:'frame',name:'Responsive',x:100,y:470,width:900,height:140,responsive:{enabled:true},fill:'#2563eb'},
  {id:'note',type:'frame',note:true,name:'Nota sin etiqueta',x:700,y:320,width:100,height:80,children:[{id:'note-text',type:'text',text:'Nota'}]},
 ];
 const s=await startSession({docs:{labels:doc},distDir});const p=s.page;const states:typeof snapshots[string]=[];
 const settle=()=>p.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
 const key=(key:string,code:string,shift=false)=>p.evaluate(`document.activeElement?.blur();window.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(key)},code:${JSON.stringify(code)},shiftKey:${shift},bubbles:true}))`);
 const wheel=(x:number,y:number,ctrl=false)=>p.evaluate(`document.querySelector('[data-jav-world]').parentElement.dispatchEvent(new WheelEvent('wheel',{deltaX:${x},deltaY:${y},ctrlKey:${ctrl},clientX:700,clientY:450,bubbles:true,cancelable:true}))`);
 const snap=async(label:string)=>{
  await settle();await sleep(80);
  const data=await p.evaluate<{labels:typeof states[number]['labels'];width:number;height:number;left:number;top:number}>(`(()=>{const vp=document.querySelector('[data-jav-world]').parentElement.getBoundingClientRect();return {width:vp.width,height:vp.height,left:vp.left,top:vp.top,labels:[...document.querySelectorAll('[data-jav-label]')].map(e=>{const r=e.getBoundingClientRect(),css=getComputedStyle(e);return {id:e.dataset.javLabel,text:e.textContent,x:r.left-vp.left,y:r.top-vp.top,w:r.width,h:r.height,color:css.color,font:css.fontSize};}).sort((a,b)=>a.id.localeCompare(b.id))};})()`);
  const capture=await p.send('Page.captureScreenshot',{format:'png',clip:{x:data.left,y:data.top,width:data.width,height:data.height,scale:1}});
  states.push({name:label,labels:data.labels,width:data.width,height:data.height,png:capture.data as string});
  if(arg('shots')){await mkdir(resolve(arg('shots')!),{recursive:true});await writeFile(join(resolve(arg('shots')!),`${name}-${label}.png`),Buffer.from(capture.data,'base64'));}
 };
 try{
  await p.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await s.open(`localStorage.setItem('jav.virtualize','off');localStorage.setItem('jav.camera.labels.page-1',JSON.stringify({x:60,y:60,zoom:0.8}));`);
  await p.evaluate('document.fonts.ready');await snap('initial');
  const hit=await p.evaluate<{x:number;y:number}>(`(()=>{const r=document.querySelector('[data-jav-label="a"]').getBoundingClientRect();return {x:r.left+Math.min(20,r.width/2),y:r.top+5};})()`);
  for(const type of ['mousePressed','mouseReleased'])await p.send('Input.dispatchMouseEvent',{type,x:hit.x,y:hit.y,button:'left',clickCount:1});
  await until(()=>p.evaluate(`document.querySelector('[data-layer-id="a"]')?.getAttribute('aria-selected')==='true'`));await snap('label-click');
  await p.evaluate(`document.querySelector('[data-layer-id="b"]').dispatchEvent(new MouseEvent('click',{bubbles:true,metaKey:true,ctrlKey:true}))`);await snap('multi-selected');
  await key('i','KeyI');await snap('interact');await key('v','KeyV');
  await wheel(70,110);await snap('pan-clamped');await key('R','KeyR',true);await snap('rulers-clamped');
  await wheel(0,-70,true);await snap('zoom');
  const edgeX=await p.evaluate<number>(`(()=>{const w=document.querySelector('[data-jav-world]'),m=new DOMMatrix(w.style.transform),v=w.parentElement.getBoundingClientRect();return (v.width-10-m.e)/m.a;})()`);
  await s.rpc('batch',{ops:[{op:'update',id:'edge',props:{x:edgeX}}]});await snap('right-edge');
  await s.rpc('batch',{ops:[{op:'updatePage',page:'page-1',props:{background:'#ffffff'}}]});await snap('light-background');
  await p.evaluate(`document.querySelector('[data-layer-id="responsive"]').click()`);await until(()=>p.evaluate(`!!document.querySelector('select[aria-label="Perfil responsive"]')`));
  await p.evaluate(`(()=>{const e=document.querySelector('select[aria-label="Perfil responsive"]');e.value='mobile';e.dispatchEvent(new Event('change',{bubbles:true}));})()`);await snap('responsive');
  await key('Escape','Escape');
  await s.rpc('batch',{ops:[{op:'update',id:'a',props:{x:1000000,y:100}}]});
  await p.evaluate(`document.querySelector('[data-jav-world]').style.transform='translate(-999900.125px, 40px) scale(1)'`);await snap('large-origin');
  await p.evaluate(`document.querySelector('[data-jav-world]').style.transform='translate(-999899.875px, 40px) scale(1)'`);await snap('fractional-pan');
  assert.deepEqual(p.errors,[]);snapshots[name]=states;
  if(name==='candidate'){
   for(let i=0;i<states.length;i++){
    const a=snapshots.baseline![i]!,b=states[i]!;assert.equal(a.name,b.name);assert.deepEqual(a.labels.map(l=>l.id),b.labels.map(l=>l.id),a.name);
    for(let n=0;n<a.labels.length;n++){const x=a.labels[n]!,y=b.labels[n]!;assert.equal(x.text,y.text);assert.equal(x.color,y.color);assert.equal(x.font,y.font);for(const k of ['x','y','w','h'] as const)assert.ok(Math.abs(x[k]-y[k])<0.1,`${a.name}/${x.id}/${k}: ${x[k]}→${y[k]}`);}
    const diff=await p.evaluate<{different:number;labelDifferent:number;total:number}>(`(async()=>{const images=await Promise.all(${JSON.stringify([a.png,b.png])}.map(data=>new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=reject;image.src='data:image/png;base64,'+data;})));const arrays=images.map(im=>{const c=document.createElement('canvas');c.width=im.width;c.height=im.height;const x=c.getContext('2d');x.drawImage(im,0,0);return x.getImageData(0,0,c.width,c.height).data;});const boxes=${JSON.stringify(a.labels.map(({x,y,w,h})=>({x,y,w,h})))};const sx=images[0].width/${a.width},sy=images[0].height/${a.height};let different=0,labelDifferent=0;for(let p=0;p<arrays[0].length;p+=4)if(arrays[0][p]!==arrays[1][p]||arrays[0][p+1]!==arrays[1][p+1]||arrays[0][p+2]!==arrays[1][p+2]){different++;const x=(p/4)%images[0].width,y=Math.floor(p/4/images[0].width);if(boxes.some(b=>x>=Math.floor(b.x*sx)&&x<Math.ceil((b.x+b.w)*sx)&&y>=Math.floor(b.y*sy)&&y<Math.ceil((b.y+b.h)*sy)))labelDifferent++;}return {different,labelDifferent,total:arrays[0].length/4};})()`);
    assert.equal(diff.labelDifferent,0,`${a.name}: píxeles de etiquetas distintos`);pixels.push({name:a.name,...diff});
   }
  }
 }finally{await s.close();}
}
const report={baseline:resolve(baseline),candidate:resolve(arg('candidate')??'dist'),states:Object.fromEntries(Object.entries(snapshots).map(([key,values])=>[key,values.map(({png,...rest})=>rest)])),pixels};
if(arg('out'))await writeFile(resolve(arg('out')!),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
