import { createHash } from 'node:crypto';
import { canonicalRegistryUrl, resolveRegistryReference } from '../../core/registries/references.ts';
import { parseRegistryItem, validateRegistryData } from '../../core/registries/schema.ts';
import { REGISTRY_LIMITS, RegistryError } from '../../core/registries/limits.ts';
import type { RegistryGraph, RegistryOrigin, ResolvedRegistryItem } from '../../core/registries/types.ts';
import type { RegistryHttp } from './http.ts';
import { readRegistryCatalog } from './catalog.ts';
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function stable(value:unknown):unknown {
  if(Array.isArray(value))return value.map(stable);
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,stable(v)]));
  return value;
}
interface Cache { raw:unknown;etag?:string;bytes:number }
export function createRegistryResolver(options:{http:RegistryHttp;origins:()=>RegistryOrigin[];tokenFor?:(origin:string)=>string|undefined}) {
  const cache=new Map<string,Cache>();let cacheBytes=0, activeJobs=0;
  function job<T>(signal:AbortSignal|undefined, run:(read:(url:string)=>Promise<unknown>,signal:AbortSignal)=>Promise<T>):Promise<T> {
    if(activeJobs>=2)return Promise.reject(new RegistryError('Ya hay dos trabajos de registry activos'));
    activeJobs++;
    const controller=new AbortController(),abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(abort,REGISTRY_LIMITS.jobMs);let bytes=0;
    const read=async(url:string):Promise<unknown>=>{
      controller.signal.throwIfAborted();url=canonicalRegistryUrl(url);
      const origin = new URL(url).origin, token = options.tokenFor?.(origin);
      const key=hash([url,token??'']), previous=cache.get(key);
      const response=await options.http.request({url,signal:controller.signal,tokenFor: candidate => candidate === origin ? token : undefined,...(previous?.etag?{etag:previous.etag}:{})});
      controller.signal.throwIfAborted();
      bytes+=response.status===304?(previous?.bytes??0):response.body.byteLength;
      if(bytes>REGISTRY_LIMITS.totalBytes)throw new RegistryError('La descarga del registry excede el presupuesto');
      if(response.status===304) {if(!previous)throw new RegistryError('El registry devolvió una caché inexistente');return structuredClone(previous.raw);}
      if(response.status!==200||response.body.byteLength>REGISTRY_LIMITS.responseBytes)throw new RegistryError('Respuesta de registry inválida');
      let raw:unknown;try {raw=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(response.body));}catch{throw new RegistryError('El registry no devolvió JSON válido');}
      validateRegistryData(raw);
      if(token && JSON.stringify(raw).includes(JSON.stringify(token).slice(1,-1))) throw new RegistryError('El registry devolvió contenido que contiene su credencial');
      if(previous){cacheBytes-=previous.bytes;cache.delete(key);}
      while(cache.size && (cache.size>=REGISTRY_LIMITS.cacheEntries||cacheBytes+response.body.byteLength>REGISTRY_LIMITS.totalBytes)) {
        const first=cache.keys().next().value!;cacheBytes-=cache.get(first)!.bytes;cache.delete(first);
      }
      cache.set(key,{raw,bytes:response.body.byteLength,...(response.etag?{etag:response.etag}:{})});cacheBytes+=response.body.byteLength;
      return structuredClone(raw);
    };
    if(signal?.aborted)controller.abort();
    return run(read,controller.signal).finally(()=>{activeJobs--;clearTimeout(timer);signal?.removeEventListener('abort',abort);});
  }
  return {
    catalog(reference:string,signal?:AbortSignal) {
      return job(signal,async read=>{
        const url=resolveRegistryReference(reference,options.origins());
        const catalog=await readRegistryCatalog(url,read);
        const source=options.origins().find(o=>o.url===url);
        if(!catalog.individual && source?.template) for(const item of catalog.items) catalog.itemUrls[item.name]=canonicalRegistryUrl(source.template.replace('{name}',encodeURIComponent(item.name)));
        return catalog;
      });
    },
    resolve(references:string[],signal?:AbortSignal):Promise<RegistryGraph> {
      return job(signal,async(read,activeSignal)=>{
        if(!Array.isArray(references)||!references.length||references.length>REGISTRY_LIMITS.graphItems)throw new RegistryError('Selecciona entre uno y 64 elementos');
        const roots=[...new Set(references.map(r=>resolveRegistryReference(r,options.origins())))], done=new Map<string,ResolvedRegistryItem>(), visiting=new Set<string>();
        const paths=new Map<string,string>();
        async function visit(url:string,depth:number):Promise<ResolvedRegistryItem> {
          activeSignal.throwIfAborted();
          if(visiting.has(url))throw new RegistryError('Dependencias cíclicas en registry');
          const prior=done.get(url);if(prior)return prior;
          if(depth>REGISTRY_LIMITS.depth||done.size+visiting.size>=REGISTRY_LIMITS.graphItems)throw new RegistryError('Demasiadas dependencias de registry');
          visiting.add(url);
          const item=parseRegistryItem(await read(url));
          for(const file of item.files??[]) {
            if(file.content===undefined)throw new RegistryError('El elemento no publica el contenido de sus archivos');
            for(const path of new Set([file.path,...(file.target?[file.target]:[])])) {
              const owner=paths.get(path);if(owner && owner!==url)throw new RegistryError('Dos dependencias declaran la misma ruta virtual');paths.set(path,url);
            }
          }
          const dependencyUrls=[...new Set((item.registryDependencies??[]).map(r=>resolveRegistryReference(r,options.origins())))].sort();
          const dependencies:ResolvedRegistryItem[]=[];
          for(const dependency of dependencyUrls)dependencies.push(await visit(dependency,depth+1));
          const ownHash=hash(stable(item)), dependencyHash=hash(dependencies.map(d=>[d.url,d.hash,d.dependencyHash]));
          const origin=options.origins().find(o=>o.namespace&&o.template&&canonicalRegistryUrl(o.template.replace('{name}',encodeURIComponent(item.name)))===url);
          const revision=item.meta?.revision??item.meta?.version;
          const result:ResolvedRegistryItem={url,item,hash:ownHash,dependencyHash,dependencyUrls,...(origin?.namespace?{namespace:origin.namespace}:{}),...(typeof revision==='string'&&revision.length<=200?{revision}: {})};done.set(url,result);visiting.delete(url);return result;
        }
        for(const root of roots)await visit(root,0);
        const items=[...done.values()].sort((a,b)=>a.url.localeCompare(b.url));
        return {roots,items,hash:hash(items.map(i=>[i.url,i.hash,i.dependencyHash])),warnings:[]};
      });
    },
    clearCache(){cache.clear();cacheBytes=0;},
  };
}
export type RegistryResolver = ReturnType<typeof createRegistryResolver>;
