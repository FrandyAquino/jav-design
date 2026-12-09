import { readFile } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import type { RegistryGraph, RegistryItem } from '../../core/registries/types.ts';
import { REGISTRY_COMPILER_WORKER } from './compilerWorker.ts';
import { REGISTRY_RUNTIME_PACKAGES, registryTailwindBase } from './runtimeResources.ts';
const require=createRequire(import.meta.url);
export interface RegistryCompiled { js:string; css:string; imports:string[] }
export function registryVirtualFiles(graph:RegistryGraph):Record<string,string>{
  const files:Record<string,string>=Object.create(null);let total=0;
  for(const item of graph.items)for(const f of item.item.files??[]){
    if(f.content===undefined)continue;
    const path=f.path.replace(/^\.\//,'');
    if(!path||path.length>256||path.startsWith('/')||path.includes('\\')||path.split('/').some(p=>p==='..'||p==='.'||!p)||/[:\0]/.test(path))throw Error('Registry: ruta virtual inválida');
    if(f.content.length>262144||(total+=f.content.length)>8*1024*1024)throw Error('Registry: código demasiado grande');
    if(Object.hasOwn(files,path)&&files[path]!==f.content)throw Error('Registry: colisión de archivos virtuales');
    files[path]=f.content;
  }
  if(Object.keys(files).length>256)throw Error('Registry: demasiados archivos');return files;
}

export const REGISTRY_SAMPLE_TOKENS = {
 light:{background:'#ffffff',foreground:'#0a0a0a',card:'#ffffff','card-foreground':'#0a0a0a',primary:'#171717','primary-foreground':'#fafafa',secondary:'#f5f5f5','secondary-foreground':'#171717',muted:'#f5f5f5','muted-foreground':'#737373',accent:'#f5f5f5','accent-foreground':'#171717',destructive:'#e7000b',border:'#e5e5e5',input:'#e5e5e5',ring:'#a1a1a1'},
 dark:{background:'#0a0a0a',foreground:'#fafafa',card:'#171717','card-foreground':'#fafafa',primary:'#e5e5e5','primary-foreground':'#171717',secondary:'#262626','secondary-foreground':'#fafafa',muted:'#262626','muted-foreground':'#a1a1a1',accent:'#262626','accent-foreground':'#fafafa',destructive:'#ff6467',border:'#ffffff1a',input:'#ffffff26',ring:'#737373'},
};

function cssValue(value:string):string{
 if(value.length>512||/[;{}<>\\]|url\s*\(|@import/i.test(value))throw Error('Registry: valor CSS no compatible');
 return value;
}
export function registryCustomCss(items:RegistryItem[]):string{
 const blocks:string[]=[];items=[{name:'jav-sample-theme',type:'registry:theme',cssVars:REGISTRY_SAMPLE_TOKENS},...items];
 for(const item of items){
  for(const [mode,values] of Object.entries(item.cssVars??{})){
   const pairs=Object.entries(values??{}).map(([name,value])=>{if(!/^[a-zA-Z][\w-]{0,80}$/.test(name))throw Error('Registry: token CSS inválido');return `--${name}:${cssValue(value)}`;});
   blocks.push(`${mode==='dark'?'.dark':':root'}{${pairs.join(';')}}`);
   if(mode==='theme')blocks.push(`@theme inline {${pairs.join(';')}}`);
  }
  const render=(entries:Record<string,unknown>,depth:number):string=>{
    if(depth>8)throw Error('Registry: CSS demasiado profundo');
    return Object.entries(entries).map(([key,value])=>{
      if(key.length>200||/[<>\\]|@import|@plugin|@config|url\s*\(/i.test(key))throw Error('Registry: regla CSS no compatible');
      if(typeof value==='string'||typeof value==='number')return `${key}:${cssValue(String(value))};`;
      if(value&&typeof value==='object'&&!Array.isArray(value))return `${key}{${render(value as Record<string,unknown>,depth+1)}}`;
      throw Error('Registry: regla CSS inválida');
    }).join('');
  };if(item.css)blocks.push(render(item.css,0));
 }
 // Mapeo explícito de nombres shadcn; no se deduce por coincidencia de colores.
 const colors=new Set(items.flatMap(i=>Object.keys(i.cssVars?.light??{})));
 if(colors.size)blocks.push('@theme inline{'+[...colors].map(n=>`--color-${n}:var(--${n});`).join('')+'}');
 return blocks.join('\n');
}
export async function compileRegistry(graph:RegistryGraph,entry:string,signal:AbortSignal):Promise<RegistryCompiled>{
 signal.throwIfAborted();const files=registryVirtualFiles(graph);if(!Object.hasOwn(files,entry))throw Error('Registry: entrada ausente');
 const input={files,entry,baseCss:await registryTailwindBase(),customCss:registryCustomCss(graph.items.map(i=>i.item)),allow:Object.keys(REGISTRY_RUNTIME_PACKAGES)};
 const wasm=await readFile(require.resolve('esbuild-wasm/esbuild.wasm'));
 signal.throwIfAborted();
 return new Promise((resolve,reject)=>{
  const worker=new Worker(new URL('data:text/javascript,'+encodeURIComponent(REGISTRY_COMPILER_WORKER)),{workerData:{input,wasm,esbuild:pathToFileURL(require.resolve('esbuild-wasm/lib/browser.js')).href,tailwind:pathToFileURL(require.resolve('tailwindcss')).href},env:{},resourceLimits:{maxOldGenerationSizeMb:256,maxYoungGenerationSizeMb:32,stackSizeMb:4},execArgv:[]});
  let done=false;let resourceTimer:ReturnType<typeof setInterval>|undefined;const finish=(error?:Error,result?:RegistryCompiled)=>{if(done)return;done=true;clearTimeout(timer);clearInterval(resourceTimer);signal.removeEventListener('abort',abort);void worker.terminate().finally(()=>error?reject(error):resolve(result!));};
  const abort=()=>finish(Error('Registry: compilación cancelada'));const timer=setTimeout(()=>finish(Error('Registry: compilación excedió 20 segundos')),20000);
  let checking=false;
  if(typeof worker.getHeapStatistics!=='function'||typeof worker.cpuUsage!=='function'){finish(Error('Registry: el runtime necesita vigilancia de memoria y CPU de workers'));return;}
  // Antes de online, Node rechaza ambas mediciones con ERR_WORKER_NOT_RUNNING.
  worker.once('online', () => {
    if (done) return;
    const sample = () => {
      if (checking || done) return;
      checking = true;
      void Promise.all([worker.getHeapStatistics(), worker.cpuUsage()])
        .then(([heap, cpu]) => {
          if (heap.used_heap_size + heap.external_memory > 512 * 1024 * 1024 || cpu.user + cpu.system > 10_000_000) {
            finish(Error('Registry: compilación excedió memoria o CPU'));
          }
        })
        .catch(() => finish(Error('Registry: no se pudo vigilar el compilador')))
        .finally(() => { checking = false; });
    };
    resourceTimer = setInterval(sample, 100);
    sample();
  });
  signal.addEventListener('abort',abort,{once:true});worker.once('error',()=>finish(Error('Registry: compilador aislado falló')));worker.once('exit',()=>{if(!done)finish(Error('Registry: compilador interrumpido'));});
  worker.once('message',(value:RegistryCompiled&{ok:boolean;unsupported?:string[]})=>{if(value.ok&&typeof value.js==='string'&&value.js.length<=4194304&&typeof value.css==='string'&&value.css.length<=2097152)finish(undefined,{js:value.js,css:value.css,imports:value.imports});else finish(Error(value.unsupported?.length?'Registry: importaciones no compatibles: '+value.unsupported.join(', '):'Registry: compilación no compatible; CSS o sintaxis no admitidos'));});
  if(signal.aborted)abort();
 });
}
