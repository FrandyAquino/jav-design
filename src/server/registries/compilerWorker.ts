/** Código de worker autocontenido: solo parsea/compila módulos virtuales, jamás los importa en Node. */
export const REGISTRY_COMPILER_WORKER = String.raw`
import {parentPort,workerData} from 'node:worker_threads';
const esbuild=await import(workerData.esbuild);const api=esbuild.default??esbuild;const {build}=api;
const safeSelf={};for(const key of ['crypto','performance','TextEncoder','TextDecoder','WebAssembly','setTimeout','clearTimeout','Uint8Array','Uint8ClampedArray','Int8Array','Uint16Array','Int16Array','Uint32Array','Int32Array','Float32Array','Float64Array','BigInt64Array','BigUint64Array','ArrayBuffer','DataView','Object','Array','String','Number','Boolean','Date','Error','Promise','Map','Set','Symbol','Math','JSON','console'])safeSelf[key]=globalThis[key];globalThis.self=safeSelf;
await api.initialize({wasmModule:await WebAssembly.compile(workerData.wasm),worker:false});
const tailwind=await import(workerData.tailwind);const {compile}=tailwind.default??tailwind;
const denied=[];
try {
 const {files,entry,baseCss,customCss,allow}=workerData.input;
 const imports=new Set();
 const keys=Object.keys(files);
 const resolve=(path,from)=>{
  let candidate=path;
  if(path.startsWith('.')){
   const parts=(from.slice(0,from.lastIndexOf('/')+1)+path).split('/');const out=[];
   for(const part of parts){if(part==='..'){if(!out.length)throw Error('escape');out.pop();}else if(part!=='.'&&part)out.push(part);}candidate=out.join('/');
  }else if(path.startsWith('@/'))candidate=path.slice(2);
  const variants=[candidate,candidate+'.tsx',candidate+'.ts',candidate+'.jsx',candidate+'.js',candidate+'/index.tsx',candidate+'/index.ts'];
  let matches=keys.filter(k=>variants.includes(k));
  if(!matches.length&&path.startsWith('@/')) matches=keys.filter(k=>variants.some(v=>k.endsWith('/'+v)));
  if(!matches.length&&path.startsWith('@/')){const tail=candidate.split('/').pop();matches=keys.filter(k=>[tail+'.tsx',tail+'.ts',tail+'.jsx',tail+'.js'].includes(k.split('/').pop()));}
  if(matches.length!==1)throw Error('módulo virtual ausente o ambiguo: '+path);
  return matches[0];
 };
 const result=await build({entryPoints:[entry],bundle:true,write:false,platform:'browser',format:'iife',globalName:'__JAV_MODULE__',jsx:'automatic',logLevel:'silent',sourcemap:false,metafile:true,outdir:'/virtual-output',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'registry-closed',setup(b){
  b.onResolve({filter:/.*/},a=>{
   if(a.kind==='entry-point')return {path:entry,namespace:'registry'};
   if(a.kind==='url-token'&&/^(https:\/\/|data:image\/)/.test(a.path))return {path:a.path,external:true};
   if(a.path==='react'||a.path==='react/jsx-runtime'||a.path==='react/jsx-dev-runtime')return {path:a.path,namespace:'trusted'};
   if(allow.includes(a.path)){imports.add(a.path);return {path:a.path,namespace:'trusted'};}
   if(a.path==='@/lib/utils'&&!keys.some(k=>/(^|\/)lib\/utils\.[jt]sx?$/.test(k))){imports.add('cn');return {path:'jav-cn-utils',namespace:'trusted'};}
   try{return {path:resolve(a.path,a.importer),namespace:'registry'};}catch{if(denied.length<8)denied.push(/^[a-zA-Z0-9@][a-zA-Z0-9@_./-]{0,119}$/.test(a.path)?a.path:'ruta de módulo no admitida');return {errors:[{text:'Registry: importación no disponible'}]};}
  });
  b.onLoad({filter:/.*/,namespace:'trusted'},a=>({loader:'js',contents:a.path==='react'?'module.exports=globalThis.__JAV_REACT__;':a.path.startsWith('react/')?'module.exports=globalThis.__JAV_JSX__;':a.path==='jav-cn-utils'?'export const cn=globalThis.__JAV_REGISTRY_PACKAGES__.cn.cn;':'module.exports=globalThis.__JAV_REGISTRY_PACKAGES__['+JSON.stringify(a.path)+'];'}));
  b.onLoad({filter:/.*/,namespace:'registry'},a=>({contents:files[a.path],loader:a.path.endsWith('.css')?'css':/\.[jt]sx?$/.test(a.path)?'tsx':'json',resolveDir:'/'}));
 }}]});
 const js=result.outputFiles.find(f=>f.path.endsWith('.js'))?.text;
 if(!js||js.length>4194304)throw Error('salida demasiado grande');
 const candidates=new Set();for(const text of Object.values(files))for(const match of text.matchAll(/["'\x60]([^"'\x60\n]{1,3000})["'\x60]/g))for(const word of match[1].split(/\s+/))if(word.length<200)candidates.add(word);
 if(candidates.size>20000)throw Error('demasiadas clases');
 const tw=await compile(baseCss+'\n'+customCss,{loadModule:async()=>{throw Error('plugins no permitidos')},loadStylesheet:async()=>{throw Error('imports CSS no permitidos')}});
 const css=tw.build([...candidates])+'\n'+result.outputFiles.filter(f=>f.path.endsWith('.css')).map(f=>f.text).join('\n');
 if(css.length>2097152)throw Error('CSS demasiado grande');
 parentPort.postMessage({ok:true,js,css,imports:[...imports]});
}catch(error){parentPort.postMessage({ok:false,message:'Registry: compilación fallida; revisa imports, CSS y sintaxis compatibles',unsupported:denied});}
`;
