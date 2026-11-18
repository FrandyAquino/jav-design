import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, extname, sep } from 'node:path';
import type { S8Ctx, S8State } from './sprint8Present.ts';
import type { Page } from './page.ts';
import { responsiveFixture } from './sprint10ResponsiveFixture.ts';
import { buildResponsiveExports } from '../check-responsive-export.ts';
import { assertSafePorts } from '../safePorts.ts';
export function statesSprint10Responsive(ctx:S8Ctx):Record<string,S8State>{
 const {rpc,expect,shotAs}=ctx;
 async function select(p:Page,label:string,value:string){await p.eval(`(()=>{const e=document.querySelector('select[aria-label="${label}"]');e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('change',{bubbles:true}));})()`);await p.wait(100);}
 async function input(p:Page,label:string,value:string){await p.eval(`(()=>{const e=document.querySelector('input[aria-label="${label}"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);await p.wait(100);}
 const css=(id:string)=>`[data-jav-world] [data-jav-id="${id}"]`;
 return {
 'responsive-editor':{about:'Configure/edit/inheritance/reset/resize/undo and concurrent draft, WS batch and zero preview ops',timeout:120000,run:async p=>{
  const name='responsive-editor',fixture=responsiveFixture();delete fixture.pages[0]!.children[0]!.responsive;
  const {id:docId}=await rpc<{id:string}>('importDocument',{content:JSON.stringify(fixture),name:'Responsive isolated',strict:true,open:true});await p.reload();await p.wait(500);await p.eval(ctx.watchOps);await p.tab('Diseño');await p.click('[data-layer-id="r-web"]');await p.wait(300);
  expect(name,await p.clickText('Habilitar responsive'),'enable button');await p.wait(300);await shotAs(p,'responsive-configured');await ctx.takeOps(p);
  await select(p,'Perfil responsive','tablet');
  expect(name,await p.eval<boolean>(`document.querySelector('input[aria-label="Valor responsive"]').value==='1440'`),'design width is distinct from ephemeral preview width');
  await select(p,'Propiedad responsive','padding');await input(p,'Valor responsive','20');await p.clickText('Guardar propiedad');await p.wait(250);
  expect(name,await p.eval<boolean>(`getComputedStyle(document.querySelector('${css('r-web')}')).paddingLeft==='20px'`),'frame layout edited in active profile');await shotAs(p,'responsive-frame-edit');await ctx.takeOps(p);
  await input(p,'Ancho responsive','900');await select(p,'Perfil responsive','mobile');await p.wait(150);
  expect(name,(await ctx.takeOps(p)).length===0,'profile/resize zero ops');expect(name,await p.eval<boolean>(`document.querySelector('${css('r-web')}').offsetWidth===390`),'mobile width actual');await shotAs(p,'responsive-mobile');
  await p.click('[data-layer-id="r-title"]');await p.wait(120);await select(p,'Propiedad responsive','fontSize');await input(p,'Valor responsive','30');await p.clickText('Guardar propiedad');await p.wait(300);
  const read=()=>rpc<{nodes:{breakpoints?:{tablet?:{fontSize?:number};mobile?:{fontSize?:number}}}[]}>('getNodes',{docId,ids:['r-title'],depth:0});
  expect(name,(await read()).nodes[0]!.breakpoints?.mobile?.fontSize===30,'mobile edit WS persisted');expect(name,await p.eval<boolean>(`getComputedStyle(document.querySelector('${css('r-title')}')).fontSize==='30px'`),'mobile render 30');await shotAs(p,'responsive-edited');
  await p.clickText('Restablecer propiedad');await p.wait(300);expect(name,(await read()).nodes[0]!.breakpoints?.mobile?.fontSize===undefined,'reset removes patch');
  expect(name,await p.eval<boolean>(`getComputedStyle(document.querySelector('${css('r-title')}')).fontSize==='40px'`),'reset inherits tablet');await shotAs(p,'responsive-reset');
  await p.eval(`document.activeElement?.blur()`);await p.keyMod('z','KeyZ',90,4);await p.wait(250);expect(name,(await read()).nodes[0]!.breakpoints?.mobile?.fontSize===30,'undo reset restores override');await p.keyMod('z','KeyZ',90,12);await p.wait(250);expect(name,(await read()).nodes[0]!.breakpoints?.mobile?.fontSize===undefined,'redo reset');
  await select(p,'Perfil responsive','tablet');await select(p,'Propiedad responsive','fontSize');await input(p,'Valor responsive','35');await p.clickText('Guardar propiedad');await p.wait(250);await select(p,'Perfil responsive','mobile');
  expect(name,await p.eval<boolean>(`getComputedStyle(document.querySelector('${css('r-title')}')).fontSize==='35px'`),'tablet cascades mobile');await shotAs(p,'responsive-cascade');
  await input(p,'Valor responsive','29');await rpc('batch',{docId,ops:[{op:'update',id:'r-title',props:{fontWeight:600}}]});await p.wait(250);
  expect(name,await p.eval<boolean>(`document.body.textContent.includes('El borrador se conserva')&&document.querySelector('input[aria-label="Valor responsive"]').value==='29'`),'conflict retains draft');await shotAs(p,'responsive-conflict');await p.clickText('Cancelar borrador');
  await p.clickText('Salir de responsive');await p.wait(150);expect(name,await p.eval<boolean>(`getComputedStyle(document.querySelector('${css('r-title')}')).fontSize==='64px'`),'exit base restored');
  ctx.notes[name]='UI real + WS; preview is ephemeral. No manual Preview or native acceptance.';
 }},
 'responsive-export':{about:'Real React+Vite+Tailwind and HTML+Tailwind builds; geometry and screenshots across eight widths',timeout:180000,run:async p=>{
  const name='responsive-export',out=join(ctx.out,'exports');await buildResponsiveExports(out);
  const port=ctx.port+3000;assertSafePorts({'responsive export fixture':port});const base=resolve(out);
  const server=createServer((req,res)=>{const path=resolve(base,'.'+decodeURIComponent((req.url??'/').split('?')[0]!));if(!path.startsWith(base+sep)){res.writeHead(403).end();return;}try{const file=readFileSync(path);res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css'} as Record<string,string>)[extname(path)]??'application/octet-stream');res.end(file);}catch{res.writeHead(404).end();}});await new Promise<void>((ok,fail)=>{server.once('error',fail);server.listen(port,'127.0.0.1',ok);});
  const rows:Record<string,unknown>= {};const widths=[1440,1024,1023,1023.5,900,768,767,767.5,390];
  try{
   for(const format of ['css','react','tailwind'])for(const width of widths){
    await p.viewport(Math.ceil(width),1000);await p.send('Page.navigate',{url:`http://127.0.0.1:${port}/${format}/${format==='css'?'':'dist/'}index.html`});await p.wait(450);
    if(!Number.isInteger(width)){await p.eval(`(()=>{const f=document.createElement('iframe');f.style.cssText='border:0;width:${width}px;height:1000px';f.src=location.href;document.body.replaceChildren(f);})()`);await p.wait(350);}
    const measured=await p.eval<Record<string,{width:number;height:number;fontSize:string;display:string;layout:string}>>(`(()=>{const doc=document.querySelector('iframe')?.contentDocument??document;const out={};for(const id of ['r-web','r-title','r-row','r-one','r-two','r-one/r-card-label','r-visible','r-image','r-clamp','r-paint']){const el=doc.querySelector('[data-jav-id="'+id+'"]');if(!el)throw Error('missing '+id);const s=doc.defaultView.getComputedStyle(el);out[id]={width:el.offsetWidth,height:el.offsetHeight,fontSize:s.fontSize,display:s.display,layout:s.flexDirection,color:s.color};}out.viewportWidth=doc.defaultView.innerWidth;out.tablet=doc.defaultView.matchMedia('(width < 1024px)').matches;out.mobile=doc.defaultView.matchMedia('(width < 768px)').matches;out.overflow=doc.documentElement.scrollWidth>doc.defaultView.innerWidth;return out;})()`);
    rows[`${format}-${width}`]=measured;const tablet=!!measured.tablet,mobile=!!measured.mobile;
    expect(name,await p.eval<boolean>(`(()=>{const doc=document.querySelector('iframe')?.contentDocument??document;return ['r-lucide','r-material','r-phosphor'].every(id=>{const host=doc.querySelector('[data-jav-id="'+id+'"]');const svg=host?.matches('svg')?host:host?.querySelector('svg');return !!svg?.querySelector('path');});})()`),`${format}/${width} las tres familias pintan trazados SVG`);
    expect(name,measured['r-title']!.fontSize===`${mobile?28:tablet?40:64}px`,`${format}/${width} typography`);expect(name,measured['r-row']!.layout===(tablet?'column':'row'),`${format}/${width} parent layout`);expect(name,!measured.overflow,`${format}/${width} no overflow`);
    if(Number.isInteger(width))await shotAs(p,`export-${format}-${width}`);
    if(width===1440&&format!=='css'){
     await p.eval(`document.body.setAttribute('data-theme-modo','oscuro')`);await p.wait(50);
     expect(name,await p.eval<boolean>(`getComputedStyle(document.querySelector('[data-jav-id="r-title"]')).color==='rgb(124, 58, 237)'`),`${format} responsive retains dynamic themes`);
     await p.eval(`document.body.removeAttribute('data-theme-modo')`);
    }
   }
   for(const width of widths)for(const format of ['react','tailwind'])expect(name,JSON.stringify(rows[`css-${width}`])===JSON.stringify(rows[`${format}-${width}`]),`${format}/${width} geometry identical to CSS`);
   writeFileSync(join(ctx.out,'export-geometry.json'),JSON.stringify(rows,null,2));ctx.notes[name]='Snapshots and compiled projects in exports/. Integer viewports and fractional-width iframe boxes; export-geometry records effective viewport/matchMedia because Chromium quantizes iframe viewports. Pure boundary tests cover fractional range semantics.';
  }finally{await new Promise<void>(ok=>server.close(()=>ok()));await p.viewport();await p.send('Page.navigate',{url:`http://localhost:${ctx.port}`});await p.wait(250);}
 }},
 };
}
