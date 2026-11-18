import { mkdirSync, writeFileSync, cpSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildReactProject, reactProjectFiles, removeReactProject } from './check-react-export.ts';
import { exportCode } from '../src/core/export/code.ts';
import { exportReact } from '../src/core/export/exportReact.ts';
import { LUCIDE_SCRIPTS } from '../src/core/export/exportHtml.ts';
import { ensureIconCatalogs, preloadIconGlyphs } from '../src/core/render/iconSets.ts';
import { iconRefsIn } from '../src/core/render/iconRefs.ts';
import { responsiveFixture } from './shots/sprint10ResponsiveFixture.ts';
export async function buildResponsiveExports(out:string) {
 const doc=responsiveFixture();await ensureIconCatalogs();const icons=await preloadIconGlyphs(iconRefsIn(doc,doc.pages[0]!.children));
 mkdirSync(out,{recursive:true});writeFileSync(join(out,'fixture.jav'),JSON.stringify(doc,null,2));
 const exp=exportReact(doc,'r-web',{layerAttrs:'ids'},icons);
 const files=reactProjectFiles(exp);files['src/main.tsx']=files['src/main.tsx']!.replace('width: "fit-content"','width: "100%"');
 for(const [name,project] of [['react',files],['tailwind',{
  ...reactProjectFiles(exp),'src/main.tsx':'import "./index.css";\n',
  'index.html':`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>${exportCode(doc,{ids:['r-web']},'html-tailwind',{layerAttrs:'ids'},icons).code}${LUCIDE_SCRIPTS}<script type="module" src="/src/main.tsx"></script></body></html>`,
 }]] as const){
  const built=await buildReactProject(project);
  try{const dest=join(out,name);mkdirSync(dest,{recursive:true});cpSync(built.dist,join(dest,'dist'),{recursive:true});writeFileSync(join(dest,'dist/index.html'),readFileSync(join(dest,'dist/index.html'),'utf8').replaceAll('"/assets/','"./assets/')); for(const [file,content]of Object.entries(project)){const path=join(dest,'source',file);mkdirSync(resolve(path,'..'),{recursive:true});writeFileSync(path,content);}writeFileSync(join(dest,'compiled.css'),built.css);
   if(!built.css.includes('1024px'))throw new Error(`${name}: media query missing`);
  }finally{removeReactProject(built.dir);}
 }
 const html=exportCode(doc,{ids:['r-web']},'html-css',{fullDocument:true,layerAttrs:'ids'},icons).code;mkdirSync(join(out,'css'),{recursive:true});writeFileSync(join(out,'css','index.html'),html);
 return doc;
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href){await buildResponsiveExports(resolve(process.argv[2]??'.factory/shots/sprint10-responsive/implementation/exports'));console.log('React + HTML/Tailwind: tsc + Vite + Tailwind v4 compiled; HTML/CSS exported.');}
