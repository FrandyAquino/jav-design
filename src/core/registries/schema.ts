import type { RegistryCatalog, RegistryFile, RegistryItem } from './types.ts';
import { REGISTRY_LIMITS, RegistryError } from './limits.ts';
import { REGISTRY_NAME, registryVirtualPath } from './references.ts';
// Los catálogos oficiales también publican example/internal, aunque el esquema instalable no los enumera.
// Se conservan como datos; su presencia no otorga compatibilidad al conversor.
const types = new Set(['ui','block','component','page','theme','hook','lib','file','style','base','font','item','example','internal'].map(s => `registry:${s}`));
const own = (v: object, k: string) => Object.prototype.hasOwnProperty.call(v,k);
function object(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new RegistryError('Objeto de registry inválido');
  return v as Record<string, unknown>;
}
function safe(v: unknown, depth = 0, count = {n:0}): void {
  if (++count.n > 100000 || depth > 32) throw new RegistryError('Contenido de registry demasiado complejo');
  if (typeof v === 'string' && v.length > REGISTRY_LIMITS.fileChars) throw new RegistryError('Texto de registry demasiado grande');
  if (!v || typeof v !== 'object') return;
  for (const [k,value] of Object.entries(v)) {
    if (['__proto__','constructor','prototype'].includes(k)) throw new RegistryError('Clave reservada en registry');
    safe(value,depth+1,count);
  }
}
function text(v: unknown, max: number): string {
  if (typeof v !== 'string' || v.length > max || /\0/.test(v)) throw new RegistryError('Texto de registry inválido');
  return v;
}
function strings(v: unknown, max = 64): string[] {
  if (!Array.isArray(v) || v.length > max) throw new RegistryError('Lista de registry inválida');
  return v.map(x=>text(x,2048));
}
function item(raw: unknown): RegistryItem {
  const r=object(raw), name=text(r.name,128), type=text(r.type,64);
  if (!REGISTRY_NAME.test(name) || name.includes('..') || !types.has(type)) throw new RegistryError('Nombre o tipo de registry no compatible');
  const out: RegistryItem={name,type};
  for (const k of ['title','description','author','docs','license'] as const) if (own(r,k)) out[k]=text(r[k],k==='docs'?16384:4096);
  for (const k of ['categories','registryDependencies','dependencies','devDependencies'] as const) if(own(r,k)) out[k]=strings(r[k]);
  if (r.files !== undefined) {
    if (!Array.isArray(r.files) || r.files.length>REGISTRY_LIMITS.files) throw new RegistryError('Demasiados archivos de registry');
    const paths=new Set<string>();
    out.files=r.files.map((rawFile): RegistryFile=>{
      const f=object(rawFile), path=registryVirtualPath(f.path), fileType=text(f.type,64);
      if (!types.has(fileType) || paths.has(path)) throw new RegistryError('Tipo o ruta de archivo duplicada en registry');
      paths.add(path);
      const parsed: RegistryFile={path,type:fileType};
      if (f.target!==undefined) parsed.target=registryVirtualPath(f.target);
      if (f.content!==undefined) parsed.content=text(f.content,REGISTRY_LIMITS.fileChars);
      if ((fileType==='registry:file' || fileType==='registry:page') && !parsed.target) throw new RegistryError('El archivo de registry requiere un destino virtual');
      return parsed;
    });
  }
  if (r.cssVars!==undefined) {
    const vars=object(r.cssVars); out.cssVars={};
    for (const mode of ['light','dark','theme'] as const) if(vars[mode]!==undefined) {
      const entries=Object.entries(object(vars[mode]));
      if(entries.length>500) throw new RegistryError('Demasiadas variables de registry');
      out.cssVars[mode]=Object.fromEntries(entries.map(([k,v])=>[text(k,128),text(v,2048)]));
    }
  }
  for (const k of ['css','tailwind','meta'] as const) if(r[k]!==undefined) out[k]=structuredClone(object(r[k]));
  return out;
}
export function validateRegistryData(raw: unknown): void { safe(raw); }
export function parseRegistryItem(raw: unknown): RegistryItem { safe(raw); return item(raw); }
export function parseRegistryCatalog(raw: unknown, chunk=false): RegistryCatalog {
  safe(raw); const r=object(raw);
  if(!Array.isArray(r.items) || r.items.length>REGISTRY_LIMITS.catalogItems) throw new RegistryError('Catálogo de registry inválido o demasiado grande');
  const out: RegistryCatalog={name:chunk && r.name===undefined?'Registry':text(r.name,128),items:r.items.map(item)};
  if(new Set(out.items.map(i=>i.name)).size!==out.items.length) throw new RegistryError('Nombre duplicado en catálogo');
  if(r.homepage!==undefined) out.homepage=text(r.homepage,2048);
  if(r.include!==undefined) out.include=strings(r.include,REGISTRY_LIMITS.catalogPages);
  if(r.pagination!==undefined) {
    const p=object(r.pagination);
    if(!['total','offset','limit'].every(k=>typeof p[k]==='number' && Number.isSafeInteger(p[k]) && (p[k] as number)>=0) || typeof p.hasMore!=='boolean' || p.limit===0 || (p.total as number)>REGISTRY_LIMITS.catalogItems) throw new RegistryError('Paginación de registry inválida o excedida');
    out.pagination={total:p.total as number,offset:p.offset as number,limit:p.limit as number,hasMore:p.hasMore};
  }
  return out;
}
