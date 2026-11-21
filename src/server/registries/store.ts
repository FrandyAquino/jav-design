import { canonicalRegistryUrl } from '../../core/registries/references.ts';
import { constants } from 'node:fs';
import { chmod, lstat, mkdir, open, readdir, rename, unlink } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { registryDocumentsEqual } from '../../core/registries/sync.ts';
import { validateDocument } from '../../core/model/schema.ts';
import type { RegistryConvertedKit, RegistryGraph, RegistryOrigin, RegistryPolicy } from '../../core/registries/types.ts';

export interface RegistrySubscription {
  id:string; origin:RegistryOrigin; docId:string; libraryId:string; policy:RegistryPolicy;
  installedHash:string; revision:number; createdAt:string; updatedAt:string;
  lastCheckedAt?:string; pinnedHash?:string; availableHash?:string; error?:string;
}
export interface RegistryStoredRevision { hash:string; createdAt:string; graph:RegistryGraph; kit:RegistryConvertedKit }
export interface RegistryCommitIntent { id:string; subscriptionId:string; docId:string; beforeHash:string; afterHash:string; beforeRevisionHash?:string; revisionHash:string; createdAt:string }
export interface RegistryStore {
  list():Promise<RegistrySubscription[]>;
  get(id:string):Promise<RegistrySubscription|null>;
  save(value:RegistrySubscription,expectedRevision?:number):Promise<RegistrySubscription>;
  delete(id:string,expectedRevision?:number):Promise<void>;
  saveRevision(id:string,revision:RegistryStoredRevision,protectedHashes?:readonly string[]):Promise<void>;
  getRevision(id:string,hash:string):Promise<RegistryStoredRevision|null>;
  history(id:string):Promise<{hash:string;createdAt:string;converterVersion:string}[]>;
  prepareIntent(intent:RegistryCommitIntent):Promise<void>;
  getIntent(id:string):Promise<RegistryCommitIntent|null>;
  listIntents(subscriptionId?:string):Promise<RegistryCommitIntent[]>;
  reconcileIntent(id:string,documentHash:string):Promise<'applied'|'not-applied'|'unknown'>;
}
const Id=z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/);
const Hash=z.string().regex(/^[a-f0-9]{64}$/);
const DateValue=z.string().datetime();
const Url=z.string().max(2048).refine(raw=>{try{return canonicalRegistryUrl(raw)===raw;}catch{return false;}});
const Origin=z.object({id:Id,name:z.string().min(1).max(200),url:Url,namespace:z.string().max(100).optional(),template:z.string().max(2048).optional()}).strict();
const Subscription=z.object({id:Id,origin:Origin,docId:Id,libraryId:Id,policy:z.enum(['notify','automatic','paused']),installedHash:Hash,revision:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),createdAt:DateValue,updatedAt:DateValue,lastCheckedAt:DateValue.optional(),pinnedHash:Hash.optional(),availableHash:Hash.optional(),error:z.string().max(500).optional()}).strict();
const Intent=z.object({id:Id,subscriptionId:Id,docId:Id,beforeHash:Hash,afterHash:Hash,beforeRevisionHash:Hash.optional(),revisionHash:Hash,createdAt:DateValue}).strict();
const MAX_REVISIONS=16,MAX_FILE=32*1024*1024,MAX_SUBSCRIPTIONS=32;
const failure=()=>new Error('registry: almacenamiento privado inválido o no disponible');
const code=(e:unknown)=>(e as NodeJS.ErrnoException)?.code;
const checkedId=(id:string)=>{if(!Id.safeParse(id).success)throw failure();return id;};
const checkedHash=(hash:string)=>{if(!Hash.safeParse(hash).success)throw failure();return hash;};
const queues=new Map<string,Promise<unknown>>();

/** No guarda credenciales. Las fuentes son datos privados y nunca se evalúan ni se devuelven al catálogo. */
export function createRegistryStore(dir:string):RegistryStore {
  const exclusive=<T>(fn:()=>Promise<T>):Promise<T>=>{const previous=queues.get(dir)??Promise.resolve();const task=previous.catch(()=>{}).then(fn);queues.set(dir,task);void task.finally(()=>{if(queues.get(dir)===task)queues.delete(dir);}).catch(()=>{});return task;};
  const directory=async(path:string)=>{await mkdir(path,{recursive:true,mode:0o700});const st=await lstat(path);if(!st.isDirectory()||st.isSymbolicLink())throw failure();await chmod(path,0o700);};
  const root=()=>directory(dir);
  const child=async(name:string)=>{await root();const path=join(dir,name);await directory(path);return path;};
  const read=async(path:string,max=MAX_FILE):Promise<unknown|null>=>{
    let handle;
    try{handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);const st=await handle.stat();if(!st.isFile()||st.size>max)throw failure();const chunks:Buffer[]=[];let length=0;
      while(length<=max){const buffer=Buffer.alloc(Math.min(65536,max-length+1));const {bytesRead}=await handle.read(buffer);if(!bytesRead)break;length+=bytesRead;chunks.push(buffer.subarray(0,bytesRead));}if(length>max)throw failure();return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    }catch(e){if(code(e)==='ENOENT')return null;throw failure();}finally{await handle?.close();}
  };
  const write=async(path:string,value:unknown)=>{const bytes=JSON.stringify(value);if(Buffer.byteLength(bytes)>MAX_FILE)throw failure();const temp=`${path}.${randomBytes(8).toString('hex')}.tmp`;let exists=false;
    try{try{const st=await lstat(path);if(!st.isFile()||st.isSymbolicLink())throw failure();}catch(e){if(code(e)!=='ENOENT')throw e;}
      const h=await open(temp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);exists=true;try{await h.writeFile(bytes);await h.sync();}finally{await h.close();}await rename(temp,path);exists=false;
      const parent=await open(dirname(path),constants.O_RDONLY);try{await parent.sync();}finally{await parent.close();}
    }catch{throw failure();}finally{if(exists)await unlink(temp).catch(()=>{});}
  };
  const list=async():Promise<RegistrySubscription[]>=>{await root();const raw=await read(join(dir,'subscriptions.json'),128*1024);if(raw===null)return [];const parsed=z.array(Subscription).max(MAX_SUBSCRIPTIONS).safeParse(raw);if(!parsed.success||new Set(parsed.data.map(s=>s.id)).size!==parsed.data.length)throw failure();return parsed.data;};
  const revisionDir=async(id:string)=>{checkedId(id);const revisions=await child('revisions');const path=join(revisions,id);await directory(path);return path;};
  const parseRevision=(raw:unknown):RegistryStoredRevision=>{
    if(!raw||typeof raw!=='object'||Array.isArray(raw))throw failure();const r=raw as RegistryStoredRevision;
    if(!Hash.safeParse(r.hash).success||!DateValue.safeParse(r.createdAt).success||!r.kit||r.kit.hash!==r.hash||typeof r.kit.converterVersion!=='string'||r.kit.converterVersion.length>100||!Array.isArray(r.kit.items)||r.kit.items.length>512||!r.graph||!Array.isArray(r.graph.items)||r.graph.items.length>64||!Array.isArray(r.graph.roots))throw failure();
    try{validateDocument(r.kit.document);}catch{throw failure();}return r;
  };
  const store:RegistryStore={
    list,
    async get(id){checkedId(id);return(await list()).find(s=>s.id===id)??null;},
    save(value,expectedRevision){return exclusive(async()=>{const parsed=Subscription.safeParse(value);if(!parsed.success)throw failure();const all=await list(),at=all.findIndex(s=>s.id===value.id),current=at<0?undefined:all[at];
      if((current?.revision??0)!==(expectedRevision??value.revision))throw new Error('registry: la suscripción cambió; vuelve a leerla');
      if(at<0&&all.length>=MAX_SUBSCRIPTIONS)throw new Error('registry: máximo de 32 suscripciones');
      const next={...parsed.data,revision:(current?.revision??0)+1};if(at<0)all.push(next);else all[at]=next;await write(join(dir,'subscriptions.json'),all);return next;});},
    delete(id,expectedRevision){return exclusive(async()=>{checkedId(id);const all=await list(),current=all.find(s=>s.id===id);if(!current)return;if(expectedRevision!==undefined&&current.revision!==expectedRevision)throw new Error('registry: la suscripción cambió; vuelve a leerla');await write(join(dir,'subscriptions.json'),all.filter(s=>s.id!==id));});},
    saveRevision(id,revision,protectedHashes){return exclusive(async()=>{const r=parseRevision(revision),folder=await revisionDir(id),path=join(folder,`${r.hash}.json`);const existing=await read(path);if(existing!==null){const old=parseRevision(existing);if(old.graph.hash!==r.graph.hash||old.kit.converterVersion!==r.kit.converterVersion||!registryDocumentsEqual(old.kit.document,r.kit.document))throw new Error('registry: revisión existente con contenido distinto');return;}
      const capacity=id.endsWith('-effective')?128:MAX_REVISIONS;
      const entries=(await readdir(folder)).filter(n=>/^[a-f0-9]{64}\.json$/.test(n));
      if(entries.length>capacity*2)throw failure();
      const victims:{path:string;createdAt:string}[]=[];
      if(entries.length>=capacity){
        if(!protectedHashes)throw new Error('registry: se alcanzó el límite de revisiones conservadas');
        const keep=new Set(protectedHashes.map(checkedHash));keep.add(r.hash);
        for(const file of entries){if(keep.has(file.slice(0,-5)))continue;const candidate=parseRevision(await read(join(folder,file)));victims.push({path:join(folder,file),createdAt:candidate.createdAt});}
        victims.sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
        const needed=entries.length+1-capacity;if(victims.length<needed)throw new Error('registry: todas las bases conservadas están en uso; desconecta vínculos que ya no necesites');
        victims.splice(needed);
      }
      await write(path,r);
      for(const victim of victims)await unlink(victim.path);
      if(victims.length){const parent=await open(folder,constants.O_RDONLY);try{await parent.sync();}finally{await parent.close();}}
    });},
    async getRevision(id,hash){const folder=await revisionDir(id);const raw=await read(join(folder,`${checkedHash(hash)}.json`));return raw===null?null:parseRevision(raw);},
    async history(id){const folder=await revisionDir(id),names=(await readdir(folder)).filter(n=>/^[a-f0-9]{64}\.json$/.test(n));if(names.length>(id.endsWith('-effective')?128:MAX_REVISIONS)*2)throw failure();const out:Awaited<ReturnType<RegistryStore['history']>>=[];for(const file of names){const raw=await read(join(folder,file));if(raw===null)continue;const r=parseRevision(raw);out.push({hash:r.hash,createdAt:r.createdAt,converterVersion:r.kit.converterVersion});}return out.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));},
    prepareIntent(intent){return exclusive(async()=>{const parsed=Intent.safeParse(intent);if(!parsed.success)throw failure();const folder=await child('intents');const names=await readdir(folder);if(names.length>=512&&!names.includes(`${intent.id}.json`))throw new Error('registry: demasiadas intenciones pendientes');const path=join(folder,`${intent.id}.json`);const existing=await read(path,4096);if(existing!==null&&JSON.stringify(existing)!==JSON.stringify(parsed.data))throw new Error('registry: la intención ya existe');await write(path,parsed.data);});},
    async getIntent(id){const folder=await child('intents'),raw=await read(join(folder,`${checkedId(id)}.json`),4096);if(raw===null)return null;const parsed=Intent.safeParse(raw);if(!parsed.success)throw failure();return parsed.data;},
    async listIntents(subscriptionId){if(subscriptionId!==undefined)checkedId(subscriptionId);const folder=await child('intents'),names=(await readdir(folder)).filter(n=>/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}\.json$/.test(n));if(names.length>512)throw failure();const out:RegistryCommitIntent[]=[];for(const name of names){const intent=await store.getIntent(name.slice(0,-5));if(intent&&(subscriptionId===undefined||intent.subscriptionId===subscriptionId))out.push(intent);}return out.sort((a,b)=>a.createdAt.localeCompare(b.createdAt));},
    async reconcileIntent(id,hash){checkedHash(hash);const intent=await store.getIntent(id);if(!intent)return 'unknown';return hash===intent.afterHash?'applied':hash===intent.beforeHash?'not-applied':'unknown';},
  };return store;
}
