import { canonicalRegistryUrl } from '../../core/registries/references.ts';
import { parseRegistryCatalog, parseRegistryItem } from '../../core/registries/schema.ts';
import { REGISTRY_LIMITS, RegistryError } from '../../core/registries/limits.ts';
import type { RegistryCatalog } from '../../core/registries/types.ts';
export interface RegistryCatalogResult extends RegistryCatalog {url:string;individual:boolean;itemUrls:Record<string,string>}
export async function readRegistryCatalog(url:string, read:(url:string)=>Promise<unknown>):Promise<RegistryCatalogResult> {
  const seen=new Set<string>(), names=new Set<string>(), items:RegistryCatalog['items']=[], itemUrls:Record<string,string>={};
  let root:RegistryCatalog|undefined;
  async function visit(href:string, chunk:boolean, expectedOffset=0, expectedTotal?:number):Promise<void> {
    href=canonicalRegistryUrl(href);
    if(seen.has(href)||seen.size>=REGISTRY_LIMITS.catalogPages)throw new RegistryError('El catálogo tiene un ciclo o demasiadas páginas');
    seen.add(href);
    const raw=await read(href);
    if(!chunk && raw && typeof raw==='object' && 'type' in raw && !('items' in raw)) {
      const single=parseRegistryItem(raw);root={name:single.title??single.name,items:[single]};items.push(single);itemUrls[single.name]=href;return;
    }
    const catalog=parseRegistryCatalog(raw,chunk);root??=catalog;
    if (catalog.pagination) {
      const p = catalog.pagination;
      if (p.offset !== expectedOffset || expectedTotal !== undefined && p.total !== expectedTotal || catalog.items.length > p.limit || p.offset + catalog.items.length > p.total || p.hasMore && catalog.items.length !== p.limit) throw new RegistryError('Paginación incompleta o incoherente en registry');
    } else if (expectedTotal !== undefined) throw new RegistryError('Paginación incompleta en registry');
    for(const item of catalog.items) {
      if(names.has(item.name)||items.length>=REGISTRY_LIMITS.catalogItems)throw new RegistryError('Catálogo duplicado o demasiado grande');
      names.add(item.name);items.push(item);
      itemUrls[item.name]=canonicalRegistryUrl(new URL(`${encodeURIComponent(item.name)}.json`,href).href);
    }
    for(const include of catalog.include??[]) {
      if(include.startsWith('/')||include.includes('\\')||/^[a-z]+:/i.test(include))throw new RegistryError('Un fragmento del catálogo debe ser relativo');
      const child=new URL(include,href);if(child.origin!==new URL(href).origin)throw new RegistryError('Fragmento fuera del origen');
      await visit(child.href,true);
    }
    if(catalog.pagination && !catalog.pagination.hasMore && catalog.pagination.offset + catalog.items.length < catalog.pagination.total) throw new RegistryError('El catálogo está incompleto');
    if(catalog.pagination?.hasMore) {
      const p=catalog.pagination;
      if(!catalog.items.length||p.offset+p.limit>=p.total)throw new RegistryError('Paginación incoherente en registry');
      const next=new URL(href);next.searchParams.set('offset',String(p.offset+p.limit));next.searchParams.set('limit',String(p.limit));
      await visit(next.href,true,p.offset+p.limit,p.total);
    }
  }
  await visit(url,false);
  if(!root)throw new RegistryError('Catálogo vacío inválido');
  const individual=items.length===1&&itemUrls[items[0]!.name]===url;
  return {name:root.name,...(root.homepage?{homepage:root.homepage}:{}),items,url,individual,itemUrls};
}
