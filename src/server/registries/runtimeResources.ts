import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { trustedReactBundle } from '../code/compiler.ts';

/** Solo dependencias de confianza fijadas aquí; jamás interpolar dependencies del registry en npm. */
export const REGISTRY_RUNTIME_PACKAGES: Readonly<Record<string,string>> = {
  'class-variance-authority':'0.7.1', clsx:'2.1.1', 'tailwind-merge':'3.7.1', cn:'0.5.2', 'radix-ui':'1.8.1', 'lucide-react':'1.62.0',
};
export const REGISTRY_RUNTIME_IMPORTS = new Set(['react','react/jsx-runtime','react/jsx-dev-runtime',...Object.keys(REGISTRY_RUNTIME_PACKAGES)]);
export interface RegistryRuntimeResources { trusted: string; modules: string[]; dispose():Promise<void> }
const require=createRequire(import.meta.url);
export async function prepareRegistryRuntimeResources(imports:Iterable<string>,signal:AbortSignal):Promise<RegistryRuntimeResources>{
  const packages=[...new Set(imports)].filter(id=>Object.hasOwn(REGISTRY_RUNTIME_PACKAGES,id));
  signal.throwIfAborted();
  try {
    const trusted=await readFile(new URL('./registry-runtime.js',import.meta.url),'utf8');
    if(trusted.length>12*1024*1024)throw Error('Registry: runtime empaquetado excede el límite');
    return {trusted,modules:Object.keys(REGISTRY_RUNTIME_PACKAGES),dispose:async()=>{}};
  } catch(error) { if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error; }
  if(!packages.length)return{trusted:await trustedReactBundle(),modules:[],dispose:async()=>{}};
  const dir=await mkdtemp(join(tmpdir(),'jav-registry-runtime-'));
  try{
    await writeFile(join(dir,'package.json'),JSON.stringify({private:true,dependencies:Object.fromEntries(packages.map(p=>[p,REGISTRY_RUNTIME_PACKAGES[p]]))}),{mode:0o600});
    await new Promise<void>((resolve,reject)=>{
      const child=spawn(process.platform==='win32'?'npm.cmd':'npm',['install','--ignore-scripts','--no-audit','--no-fund','--registry=https://registry.npmjs.org','--userconfig='+join(dir,'.npmrc')],{
        cwd:dir,env:{PATH:process.env.PATH??'/usr/bin:/bin',HOME:dir,TMPDIR:dir,NODE_OPTIONS:'--max-old-space-size=384',npm_config_cache:join(dir,'.cache'),npm_config_globalconfig:join(dir,'.global-npmrc')},stdio:'ignore',windowsHide:true,detached:process.platform!=='win32',
      });
      const stop=()=>{try{if(process.platform!=='win32'&&child.pid)process.kill(-child.pid,'SIGKILL');else child.kill('SIGKILL');}catch{}};
      const timer=setTimeout(stop,60000);signal.addEventListener('abort',stop,{once:true});
      child.once('error',()=>{clearTimeout(timer);signal.removeEventListener('abort',stop);reject(Error('Registry: no se pudo preparar el runtime de confianza'));});
      child.once('exit',code=>{clearTimeout(timer);signal.removeEventListener('abort',stop);if(code===0&&!signal.aborted)resolve();else reject(Error('Registry: preparación del runtime cancelada o fallida'));});
    });
    signal.throwIfAborted();
    const {build}=await import('esbuild');
    const result=await build({stdin:{contents:packages.map((p,i)=>`import * as m${i} from ${JSON.stringify(p)};`).join('\n')+'\nglobalThis.__JAV_REGISTRY_PACKAGES__={'+packages.map((p,i)=>`${JSON.stringify(p)}:m${i}`).join(',')+'};',resolveDir:dir},bundle:true,write:false,platform:'browser',format:'iife',minify:true,logLevel:'silent',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'same-react',setup(b){b.onResolve({filter:/^react(?:\/jsx(?:-dev)?-runtime)?$/},a=>({path:a.path,namespace:'trusted-react'}));b.onResolve({filter:/^react-dom(?:\/client)?$/},a=>({path:a.path,namespace:'trusted-dom'}));b.onLoad({filter:/.*/,namespace:'trusted-react'},a=>({contents:`module.exports=globalThis.${a.path==='react'?'__JAV_REACT__':'__JAV_JSX__'};`,loader:'js'}));b.onLoad({filter:/.*/,namespace:'trusted-dom'},()=>({contents:'module.exports=globalThis.__JAV_DOM_ALL__;',loader:'js'}));}}]});
    if(result.outputFiles[0].text.length>8*1024*1024)throw Error('Registry: runtime de confianza demasiado grande');
    // React DOM raíz y portales comparten la misma instancia de React que los componentes remotos.
    const dom=await build({stdin:{contents:'import * as DOM from "react-dom";globalThis.__JAV_DOM_ALL__=DOM;',resolveDir:join(require.resolve('react-dom/package.json'),'..')},bundle:true,write:false,platform:'browser',format:'iife',minify:true,logLevel:'silent',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'same-react',setup(b){b.onResolve({filter:/^react$/},a=>({path:a.path,namespace:'r'}));b.onLoad({filter:/.*/,namespace:'r'},()=>({contents:'module.exports=globalThis.__JAV_REACT__;',loader:'js'}));}}]});
    const trusted=await trustedReactBundle()+'\n'+dom.outputFiles[0].text+'\n'+result.outputFiles[0].text;
    return{trusted,modules:packages,dispose:()=>rm(dir,{recursive:true,force:true})};
  }catch(error){await rm(dir,{recursive:true,force:true});throw error;}
}

/** Tailwind CSS de confianza; ninguna importación CSS remota llega al filesystem. */
export async function registryTailwindBase():Promise<string>{
  try{return await readFile(new URL('./registry-tailwind.css',import.meta.url),'utf8');}
  catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  const path=require.resolve('tailwindcss/package.json');
  const root=join(path,'..');
  const [theme,preflight,font]=await Promise.all([readFile(join(root,'theme.css'),'utf8'),readFile(join(root,'preflight.css'),'utf8'),readFile(require.resolve('@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'))]);
  return `@font-face{font-family:Inter;font-style:normal;font-weight:100 900;src:url(data:font/woff2;base64,${font.toString('base64')}) format('woff2')}@theme{--font-sans:Inter,sans-serif;}@layer theme,base,components,utilities;@layer theme{${theme}@theme{--font-sans:Inter,sans-serif;}}@layer base{${preflight}}@layer utilities{@tailwind utilities;}\n@custom-variant dark (&:where(.dark, .dark *));`;
}

/** La misma fuente base del editor se incorpora al origen opaco, sin depender de red o fuentes del equipo. */
export async function registryFontCss(): Promise<string> {
  try { return await readFile(new URL('./registry-font.css', import.meta.url), 'utf8'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const root = join(require.resolve('@fontsource-variable/inter/package.json'), '..');
  const font = await readFile(join(root, 'files/inter-latin-wght-normal.woff2'));
  return `@font-face{font-family:Inter;src:url(data:font/woff2;base64,${font.toString('base64')}) format('woff2');font-weight:100 900;font-style:normal;font-display:block;}html{font-family:Inter,sans-serif;}`;
}
