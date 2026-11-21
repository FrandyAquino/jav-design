import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, lstat, mkdir, open, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalRegistryUrl, REGISTRY_NAMESPACE, validateRegistryTemplate } from '../../core/registries/references.ts';
import { REGISTRY_LIMITS, RegistryError } from '../../core/registries/limits.ts';
import type { RegistryOrigin, RegistryPolicy } from '../../core/registries/types.ts';
export interface RegistryOriginView extends RegistryOrigin {policy:RegistryPolicy;configured:boolean;credentialOrigin:string}
interface Saved extends RegistryOrigin {policy:RegistryPolicy;token?:string}
const message='No se pudieron guardar los ajustes privados de registries';
const maxBytes=256*1024;
function record(value:unknown):Record<string,unknown> {
  if(!value||typeof value!=='object'||Array.isArray(value))throw new RegistryError('Ajustes de registry inválidos');
  return value as Record<string,unknown>;
}
function text(value:unknown,max:number):string {
  if(typeof value!=='string'||!value.trim()||value.length>max||/[\x00-\x1f]/.test(value))throw new RegistryError('Ajustes de registry inválidos');return value;
}
function parse(value:unknown,id:string):Saved {
  const r=record(value), url=canonicalRegistryUrl(text(r.url,REGISTRY_LIMITS.url)), name=text(r.name,120);
  if(!['notify','automatic','paused'].includes(String(r.policy??'notify')))throw new RegistryError('Política de sincronización inválida');
  const out:Saved={id,name,url,policy:(r.policy??'notify') as RegistryPolicy};
  if(r.namespace!==undefined && r.namespace!=='') {
    const namespace=text(r.namespace,65);if(!REGISTRY_NAMESPACE.test(namespace))throw new RegistryError('Namespace de registry inválido');out.namespace=namespace;
  }
  if(r.template!==undefined && r.template!=='') {
    const template=validateRegistryTemplate(text(r.template,REGISTRY_LIMITS.url));
    if(new URL(template.replace('{name}','sample')).origin!==new URL(url).origin)throw new RegistryError('La plantilla debe pertenecer al origen del registry');
    out.template=template;
  }
  if(out.namespace&&!out.template)throw new RegistryError('El namespace requiere una plantilla con {name}');
  if(r.token!==undefined && r.token!==null) {
    if(typeof r.token!=='string'||!/^[\x21-\x7e]{1,4096}$/.test(r.token))throw new RegistryError('Token de registry inválido');out.token=r.token;
  }
  return out;
}
export async function createRegistrySettings({dir}:{dir:string}) {
  const path=join(dir,'registries.json');let saved:Saved[]=[];
  try {
    const folder=await lstat(dir);if(!folder.isDirectory()||folder.isSymbolicLink())throw new RegistryError('Carpeta privada de registries inválida');
    const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try {
      const stat=await handle.stat();if(!stat.isFile()||stat.size>maxBytes)throw new RegistryError('Archivo privado de registries inválido');
      const buffer=Buffer.alloc(maxBytes+1);let length=0;
      while(length<buffer.length){const {bytesRead}=await handle.read(buffer,length,buffer.length-length);if(!bytesRead)break;length+=bytesRead;}
      if(length>maxBytes)throw new RegistryError('Archivo privado de registries demasiado grande');
      const json=record(JSON.parse(buffer.subarray(0,length).toString('utf8')));
      if(json.version!==1||!Array.isArray(json.origins)||json.origins.length>REGISTRY_LIMITS.origins)throw new RegistryError('Archivo privado de registries inválido');
      saved=json.origins.map(raw=>{const r=record(raw);if(typeof r.id!=='string'||!/^reg-[a-f0-9]{16}$/.test(r.id))throw new RegistryError('Identidad de registry inválida');return parse(raw,r.id);});
      validateDistinct(saved);
    } finally {await handle.close();}
  } catch(error) {
    if((error as NodeJS.ErrnoException).code!=='ENOENT')throw new RegistryError('No se pudieron leer los ajustes privados de registries');
  }
  function validateDistinct(values:Saved[]) {
    if(new Set(values.map(v=>v.id)).size!==values.length||new Set(values.map(v=>v.url)).size!==values.length||new Set(values.flatMap(v=>v.namespace?[v.namespace]:[])).size!==values.filter(v=>v.namespace).length)throw new RegistryError('Origen o namespace de registry duplicado');
    const tokens=new Map<string,string>();for(const v of values)if(v.token){const origin=new URL(v.url).origin;if(tokens.has(origin)&&tokens.get(origin)!==v.token)throw new RegistryError('Un origen solo puede tener un token');tokens.set(origin,v.token);}
  }
  const getView=():RegistryOriginView[]=>saved.map(({token,...origin})=>({...origin,configured:saved.some(v=>new URL(v.url).origin===new URL(origin.url).origin&&!!v.token),credentialOrigin:new URL(origin.url).origin}));
  async function persist(next:Saved[]) {
    let tmp:string|undefined;
    try {
      await mkdir(dir,{recursive:true,mode:0o700});const st=await lstat(dir);
      if(!st.isDirectory()||st.isSymbolicLink())throw new Error();await chmod(dir,st.mode&0o700);
      const current=await lstat(path).catch((e:NodeJS.ErrnoException)=>{if(e.code==='ENOENT')return null;throw e;});
      if(current&&(!current.isFile()||current.isSymbolicLink()))throw new Error();
      const content=JSON.stringify({version:1,origins:next});if(Buffer.byteLength(content)>maxBytes)throw new Error();
      tmp=join(dir,`.registries-${randomBytes(8).toString('hex')}.tmp`);
      const handle=await open(tmp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
      try {await handle.writeFile(content,'utf8');await handle.sync();}finally{await handle.close();}
      await rename(tmp,path);tmp=undefined;
    } catch {throw new RegistryError(message);}finally{if(tmp)await unlink(tmp).catch(()=>{});}
  }
  let queue:Promise<unknown>=Promise.resolve();
  return {
    getView,
    origins:():RegistryOrigin[]=>saved.map(({token:_token,policy:_policy,...origin})=>({...origin})),
    tokenFor(origin:string):string|undefined {return saved.find(v=>new URL(v.url).origin===origin&&v.token)?.token;},
    save(raw:unknown):Promise<RegistryOriginView[]> {
      const run=queue.then(async()=>{
        const r=record(raw);let next=saved.map(v=>({...v}));
        const id=r.id===undefined?`reg-${randomBytes(8).toString('hex')}`:text(r.id,32);
        if(!/^reg-[a-f0-9]{16}$/.test(id))throw new RegistryError('Identidad de registry inválida');
        const previous=next.find(v=>v.id===id);
        if(r.id!==undefined&&!previous)throw new RegistryError('El registry ya no existe');
        if(r.remove===true)next=next.filter(v=>v.id!==id);
        else {
          const value=parse(r,id), origin=new URL(value.url).origin;
          if(r.token===undefined&&previous?.token&&new URL(previous.url).origin===origin)value.token=previous.token;
          // Reemplazar o borrar un token lo hace para todo su origen, nunca para un tercero.
          if(r.token!==undefined)next=next.map(v=>{if(new URL(v.url).origin!==origin)return v;const {token:_token,...rest}=v;return {...rest,...(value.token?{token:value.token}:{})};});
          if(previous)next=next.map(v=>v.id===id?value:v);else next.push(value);
        }
        if(next.length>REGISTRY_LIMITS.origins)throw new RegistryError('Demasiados orígenes de registry');validateDistinct(next);
        await persist(next);saved=next;return getView();
      });queue=run.catch(()=>{});return run;
    },
  };
}
export type RegistrySettings = Awaited<ReturnType<typeof createRegistrySettings>>;
