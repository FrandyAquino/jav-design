import { branchEqual, mergeBranch } from '../branches/merge.ts';
import { cloneDocumentData } from '../model/clone.ts';
import type { JavDocument, JavNode } from '../model/types.ts';
import { validateDocument } from '../model/schema.ts';
import { walk } from '../model/tree.ts';
import { prefixIds, unitClosure, unitHasher } from '../library/shared.ts';
import { renameVariableRefs } from '../library/variableMerge.ts';
import { planUpdate, validateSynced, type LibrarySource } from '../library/sync.ts';
import type { RegistryConflict, RegistryMergeResult, RegistryResolution } from './types.ts';

type RecordValue = Record<string, unknown>;
const object = (v: unknown): v is RecordValue => !!v && typeof v === 'object' && !Array.isArray(v);
const copy = <T>(v: T): T => v === undefined ? v : cloneDocumentData(v);
const conflictId = (...path: string[]) => JSON.stringify(path);

/** Timestamps de consulta no forman parte del diseño ni deben borrar redo. */
export function registryDocumentsEqual(a: JavDocument, b: JavDocument): boolean {
  const strip = (doc: JavDocument) => {
    const out = copy(doc);
    out.meta = { ...out.meta, createdAt: '', updatedAt: '' };
    if (out.library) out.library.publishedAt = '';
    for (const link of out.libraries ?? []) link.syncedAt = '';
    return out;
  };
  return branchEqual(strip(a), strip(b));
}

function combine(b: unknown, l: unknown, r: unknown, conflicts: string[], path: string[] = []): unknown {
  if (branchEqual(b, r) || branchEqual(l, r)) return copy(l);
  if (branchEqual(b, l)) return copy(r);
  if (object(b) && object(l) && object(r)) {
    const out: RecordValue = {};
    for (const key of new Set([...Object.keys(b), ...Object.keys(l), ...Object.keys(r)])) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('registry: clave de fusión no válida');
      const value = combine(b[key], l[key], r[key], conflicts, [...path, key]);
      if (value !== undefined) out[key] = value;
    }
    return out;
  }
  if (path.at(-1) === 'children' && Array.isArray(b) && Array.isArray(l) && Array.isArray(r) && [...b,...l,...r].every(x=>typeof x==='string')) {
    const bs=new Set(b),ls=new Set(l),rs=new Set(r);
    const kept=new Set([...l,...r].filter(id=>!bs.has(id)||ls.has(id)&&rs.has(id)));
    const common=(values:string[])=>values.filter(id=>bs.has(id)&&ls.has(id)&&rs.has(id));
    const bo=common(b),lo=common(l),ro=common(r);
    if(!branchEqual(bo,lo)&&!branchEqual(bo,ro)&&!branchEqual(lo,ro))conflicts.push(JSON.stringify(path));
    const order=branchEqual(bo,lo)?[...r,...l]:[...l,...r];
    return [...new Set(order)].filter(id=>kept.has(id));
  }
  // Identidad estable de hijos; orden relativo concurrente se trata como conflicto.
  if (path.at(-1) === 'children' && Array.isArray(b) && Array.isArray(l) && Array.isArray(r) && [...b,...l,...r].every(x => object(x) && typeof x.id === 'string')) {
    const indexed = (a: RecordValue[]) => new Map(a.map(x => [x.id as string,x]));
    const bm=indexed(b),lm=indexed(l),rm=indexed(r);
    const ids = [...new Set([...l.map(x=>x.id as string), ...r.map(x=>x.id as string)])];
    const values = new Map(ids.map(id=>[id,combine(bm.get(id),lm.get(id),rm.get(id),conflicts,[...path,id])]));
    const order = (a: RecordValue[]) => a.map(x=>x.id as string).filter(id=>bm.has(id)&&lm.has(id)&&rm.has(id));
    const bo=order(b),lo=order(l),ro=order(r);
    if (!branchEqual(bo,lo) && !branchEqual(bo,ro) && !branchEqual(lo,ro)) conflicts.push(JSON.stringify(path));
    const chosen = branchEqual(bo,lo) ? [...r.map(x=>x.id as string),...l.map(x=>x.id as string)] : ids;
    return [...new Set(chosen)].map(id=>values.get(id)).filter(x=>x!==undefined);
  }
  conflicts.push(JSON.stringify(path));
  return copy(l);
}

/** Separar propiedades y pertenencia evita interpretar un traslado interno como borrado + alta. */
function combineTree(b:JavNode,l:JavNode,r:JavNode,conflicts:string[]):JavNode {
  const index=(root:JavNode):RecordValue=>{
    const nodes:RecordValue={};walk([root],node=>{const {children,...props}=node;nodes[node.id]={...props,...(children?{children:children.map(c=>c.id)}:{})};});return nodes;
  };
  const nodes=combine(index(b),index(l),index(r),conflicts) as RecordValue;
  const visited=new Set<string>();
  const build=(id:string):JavNode=>{
    if(visited.has(id)||!object(nodes[id]))throw new Error('árbol inválido');visited.add(id);
    const {children,...props}=nodes[id];
    if(children!==undefined&&(!Array.isArray(children)||!children.every(x=>typeof x==='string')))throw new Error('hijos inválidos');
    return {...props,...(children?{children:(children as string[]).map(build)}:{})} as unknown as JavNode;
  };
  try{const root=build(l.id);if(visited.size!==Object.keys(nodes).length)throw new Error('capas huérfanas');return root;}
  catch{conflicts.push('estructura');return copy(l);}
}

function subtreeIds(node: JavNode | undefined): Set<string> { const ids=new Set<string>(); if(node) walk([node],n=>{ids.add(n.id);});return ids; }
function referencesOutside(doc:JavDocument,removed:Set<string>):boolean {
  let used=false;
  const inspect=(value:unknown,key='') => {
    if(typeof value==='string' && ['ref','default'].includes(key) && removed.has(value)) used=true;
    if(Array.isArray(value)) value.forEach(v=>inspect(v,key));
    else if(object(value)) for(const [k,v] of Object.entries(value)) {
      if((k==='overrides' || k==='propValues') && object(v) && Object.entries(v).some(([id,x])=>removed.has(id)||typeof x==='string'&&removed.has(x))) used=true;
      inspect(v,k);
    }
  };
  for(const page of doc.pages) walk(page.children,node=>{if(removed.has(node.id)) return false; const {children:_children,...props}=node;inspect(props);});
  return used;
}

/** Ambas copia el cierre entero: ninguna instancia nueva apunta por accidente al componente local. */
function duplicateRemote(out:JavDocument,remote:JavDocument,node:JavNode):void {
  const closure=unitClosure(remote,[node.id]);
  const ids=new Set<string>();for(const page of out.pages){ids.add(page.id);walk(page.children,n=>{ids.add(n.id);});}
  let suffix=1,prefix='';
  do {prefix=`registry-copy-${suffix++}-`;} while([...closure.ids].some(id=>ids.has(prefix+id)) || Object.keys(remote.variables).some(k=>Object.hasOwn(out.variables,prefix+k)) || (remote.themes??[]).some(a=>out.themes?.some(x=>x.id===prefix+a.id)));
  const renamed=new Map(closure.variables.map(name=>[name,prefix+name]));
  const axes=new Map(closure.axes.map(id=>[id,prefix+id]));
  const remapThemes=(v:unknown):void=>{if(Array.isArray(v))v.forEach(remapThemes);else if(object(v)){if(object(v.theme))v.theme=Object.fromEntries(Object.entries(v.theme).map(([k,value])=>[axes.get(k)??k,value]));for(const value of Object.values(v))remapThemes(value);}};
  for(const name of closure.variables){const variable=copy(remote.variables[name]);if(typeof variable.value==='string'&&variable.value.startsWith('$'))variable.value='$'+(renamed.get(variable.value.slice(1))??variable.value.slice(1));if(variable.axis)variable.axis=axes.get(variable.axis)??variable.axis;for(const [mode,value]of Object.entries(variable.values??{}))if(typeof value==='string'&&value.startsWith('$'))variable.values![mode]='$'+(renamed.get(value.slice(1))??value.slice(1));out.variables[renamed.get(name)!]=variable;}
  for(const axis of remote.themes??[])if(axes.has(axis.id)){out.themes??=[];out.themes.push({...copy(axis),id:axes.get(axis.id)!});}
  const target=out.pages.find(p=>!p.library)??out.pages[0];
  for(const root of closure.roots){const n=renameVariableRefs(prefixIds(root,prefix,closure.ids),renamed);remapThemes(n);delete n.libraryRef;delete n.locked;n.name=`${n.name??n.id} · origen`;target.children.push(n);}
}

/** Tres versiones, sin mutar ninguna fuente. Conflictos siempre conservan la versión local. */
export function mergeRegistryKit(base:JavDocument,local:JavDocument,remote:JavDocument,resolutions:Record<string,RegistryResolution>={}, requireStructureReview=false):RegistryMergeResult {
  const out=copy(local),conflicts:RegistryConflict[]=[],warnings:string[]=[];
  const report=(id:string,kind:RegistryConflict['kind'],name:string,reason:string)=>{conflicts.push({id,kind,name,reason});};
  const mergeUnit=(b:JavNode|undefined,l:JavNode|undefined,r:JavNode|undefined):JavNode|undefined=>{
    const node=l??r??b!;const id=conflictId('component',node.id);const paths:string[]=[];
    const remoteIds=subtreeIds(r);
    const removed=new Set([...subtreeIds(b)].filter(x=>!remoteIds.has(x)));
    const unsafe=removed.size>0 && referencesOutside(local,removed);
    const shape=(n:JavNode):unknown=>[n.id,n.type,(n.children??[]).map(shape)];
    const structural=!!b&&!!r&&(requireStructureReview&&!branchEqual(shape(b),shape(r))||b.type!==r.type||!branchEqual(b.variantSet,r.variantSet)||!branchEqual(b.componentProps,r.componentProps)||!branchEqual(b.slot,r.slot));
    const merged=b&&l&&r?combineTree(b,l,r,paths):combine(b,l,r,paths) as JavNode|undefined;
    if(paths.length||unsafe||structural){const resolution=resolutions[id];
      if(resolution==='both'&&r&&(r.reusable||r.variantSet)){duplicateRemote(out,remote,r);return copy(l);}
      if(resolution==='local')return copy(l);
      if(resolution==='remote'&&!unsafe)return copy(r);
      report(id,'component',node.name??node.id,unsafe?'El origen elimina capas usadas; conservar o duplicar antes de retirarlas':structural?'Cambió la estructura o el contrato del componente':'La misma propiedad cambió localmente y en el origen');return copy(l);
    }
    return merged;
  };
  for(const remotePage of remote.pages)if(!out.pages.some(p=>p.id===remotePage.id)&&!base.pages.some(p=>p.id===remotePage.id))out.pages.push({...copy(remotePage),children:[]});
  // Las identidades son globales: mover una unidad no equivale a borrarla y crear otra.
  const roots=(doc:JavDocument)=>new Map(doc.pages.flatMap(page=>page.children.map(node=>[node.id,{node,page:page.id}] as const)));
  const bm=roots(base),lm=roots(local),rm=roots(remote);
  const mergedByPage=new Map<string,JavNode[]>();
  for(const id of new Set([...lm.keys(),...rm.keys(),...bm.keys()])) {
    const b=bm.get(id),l=lm.get(id),r=rm.get(id);
    const merged=mergeUnit(b?.node,l?.node,r?.node);if(!merged)continue;
    const locationId=conflictId('structure','location',id);
    let destination=l?.page??r?.page??b!.page;
    if(b&&l&&r&&l.page!==r.page) {
      if(l.page===b.page)destination=r.page;
      else if(r.page!==b.page) {
        if(resolutions[locationId]==='remote')destination=r.page;
        else if(resolutions[locationId]!=='local')report(locationId,'structure',merged.name??id,'El componente se trasladó a páginas distintas en ambos lados');
      }
    }
    if(!out.pages.some(page=>page.id===destination)) {
      const sourcePage=remote.pages.find(page=>page.id===destination)??base.pages.find(page=>page.id===destination);
      if(sourcePage)out.pages.push({...copy(sourcePage),children:[]});
    }
    const children=mergedByPage.get(destination)??[];children.push(merged);mergedByPage.set(destination,children);
  }
  for(const page of out.pages){
    // Las copias de «ambas» ya fueron añadidas y no pertenecen a ninguna identidad original.
    const duplicates=page.children.filter(n=>!bm.has(n.id)&&!lm.has(n.id)&&!rm.has(n.id));
    const children=mergedByPage.get(page.id)??[];
    const ids=new Set(children.map(n=>n.id));
    const border=(base.pages.find(p=>p.id===page.id)?.children??[]).map(n=>n.id).filter(id=>ids.has(id));
    const lorder=(local.pages.find(p=>p.id===page.id)?.children??[]).map(n=>n.id).filter(id=>ids.has(id));
    const rorder=(remote.pages.find(p=>p.id===page.id)?.children??[]).map(n=>n.id).filter(id=>ids.has(id));
    // Solo comparar el orden de identidades comunes; altas, bajas y traslados tienen su propio contrato.
    const common=new Set(border.filter(id=>lorder.includes(id)&&rorder.includes(id)));
    const bo=border.filter(id=>common.has(id)),lo=lorder.filter(id=>common.has(id)),ro=rorder.filter(id=>common.has(id));
    const orderId=conflictId('structure','order',page.id);
    if(!branchEqual(bo,lo)&&!branchEqual(bo,ro)&&!branchEqual(lo,ro)&&!resolutions[orderId])report(orderId,'structure',page.name,'El orden de componentes cambió en ambos lados');
    const retainedDeletion=children.some(n=>lm.has(n.id)&&!rm.has(n.id));
    const preferRemoteOrder=!retainedDeletion&&(branchEqual(border,lorder)&&!branchEqual(border,rorder)||branchEqual(bo,lo)&&!branchEqual(bo,ro));
    const order=resolutions[orderId]==='remote'||preferRemoteOrder?rorder:lorder;
    const byId=new Map(children.map(n=>[n.id,n]));
    page.children=[...new Set([...order,...children.map(n=>n.id)])].flatMap(id=>byId.has(id)?[byId.get(id)!]:[]).concat(duplicates);
  }
  const mergeMap=(kind:'variable'|'theme',b:RecordValue,l:RecordValue,r:RecordValue):RecordValue=>{
    const result:RecordValue={};for(const key of new Set([...Object.keys(b),...Object.keys(l),...Object.keys(r)])){
      const paths:string[]=[];let value=combine(b[key],l[key],r[key],paths);const id=conflictId(kind,key);
      if(paths.length){const resolution=resolutions[id];if(resolution==='remote')value=copy(r[key]);else if(resolution==='local')value=copy(l[key]);else if(resolution==='both'){
        // Copiar un token suelto no remapea consumidores implícitos: conserva ambos nombres explícitos.
        value=copy(l[key]);if(r[key]!==undefined){let name=`${key}-origen`,i=2;while(Object.hasOwn(result,name)||Object.hasOwn(l,name)||Object.hasOwn(r,name))name=`${key}-origen-${i++}`;result[name]=kind==='theme'?{...(copy(r[key]) as RecordValue),id:name}:copy(r[key]);}
      }else report(id,kind,key,'El valor cambió localmente y en el origen');}
      if(value!==undefined)result[key]=value;
    }return result;
  };
  const vars=mergeMap('variable',base.variables,local.variables,remote.variables) as JavDocument['variables'];
  out.variables={...out.variables,...vars};for(const key of Object.keys(local.variables))if(!Object.hasOwn(vars,key))delete out.variables[key];
  const axes=(d:JavDocument)=>Object.fromEntries((d.themes??[]).map(a=>[a.id,a]));
  const themes=Object.values(mergeMap('theme',axes(base),axes(local),axes(remote))) as NonNullable<JavDocument['themes']>;
  const extra=(out.themes??[]).filter(a=>!local.themes?.some(x=>x.id===a.id));
  if(themes.length||extra.length)out.themes=[...themes,...extra];else delete out.themes;
  const fontConflicts:string[]=[];
  const fonts=combine(base.fonts??{},local.fonts??{},remote.fonts??{},fontConflicts) as NonNullable<JavDocument['fonts']>;
  if(fontConflicts.length){const id=conflictId('structure','fonts');if(resolutions[id]==='remote')out.fonts=copy(remote.fonts);else if(resolutions[id]!=='local')report(id,'structure','Fuentes','La misma fuente cambió en ambos lados');}
  else if(Object.keys(fonts).length)out.fonts=fonts;else delete out.fonts;
  try{validateDocument(out);validateSynced(out);if(!mergeBranch(local,local,out).document)throw new Error('estructura inválida');}catch{report(conflictId('structure'),'structure','Documento','La combinación rompería referencias o contratos; se conserva el documento local');return{document:copy(local),conflicts,changed:false,warnings};}
  const changed=!registryDocumentsEqual(local,out);
  return{document:changed?out:copy(local),conflicts,changed,warnings};
}

/** Candidato existente de librería + base proyectada: conserva instancias y tokens personalizados. */
export function mergeRegistryConsumer(baseSource:LibrarySource,consumer:JavDocument,newSource:LibrarySource,linkId:string,resolutions:Record<string,RegistryResolution>={}):RegistryMergeResult {
  const link=consumer.libraries?.find(l=>l.id===linkId);
  if(!link)throw new Error('registry: este documento no usa la librería');
  const clean=copy(consumer);
  const page=clean.pages.find(p=>p.id===link.page);
  // Forzar reconstrucción de las copias base, conservando su posición y las instancias externas.
  if(page)for(const node of page.children)if(node.libraryRef)node.libraryRef.hash='0000000000000000';
  for(const name of link.owned??[]){const original=Object.entries(link.renamed??{}).find(([,to])=>to===name)?.[0]??name;if(baseSource.doc.variables[original])clean.variables[name]=copy(baseSource.doc.variables[original]);}
  const baseline=planUpdate(clean,baseSource,linkId,{now:link.syncedAt}).doc;
  const remoteSeed=copy(baseline);
  const remotePage=remoteSeed.pages.find(p=>p.id===link.page);if(remotePage)for(const node of remotePage.children)if(node.libraryRef)node.libraryRef.hash='0000000000000000';
  const candidate=planUpdate(remoteSeed,newSource,linkId,{now:link.syncedAt});
  const result=mergeRegistryKit(baseline,consumer,candidate.doc,resolutions,true);
  const sourceIds=new Set<string>();for(const p of newSource.doc.pages)walk(p.children,n=>{sourceIds.add(n.id);});
  for(const node of consumer.pages.find(p=>p.id===link.page)?.children??[])if(node.libraryRef&&!sourceIds.has(node.libraryRef.id)){
    const id=conflictId('component',node.id);
    if(resolutions[id]!=='local')result.conflicts.push({id,kind:'component',name:node.name??node.id,reason:'El origen retiró un componente del vínculo; conservar local antes de continuar'});
  }
  const beforeUnits=new Set(consumer.pages.find(p=>p.id===link.page)?.children.map(n=>n.libraryRef?.id));
  const addedDependency=candidate.doc.pages.find(p=>p.id===link.page)?.children.some(n=>n.libraryRef&&!beforeUnits.has(n.libraryRef.id));
  if(addedDependency){const id=conflictId('structure','dependencies',linkId);if(resolutions[id]==='local')return {document:copy(consumer),conflicts:[],changed:false,warnings:['Se conserva el consumidor sin aplicar las dependencias nuevas']};if(resolutions[id]!=='remote')result.conflicts.push({id,kind:'structure',name:link.name,reason:'El origen añadió dependencias; revisar antes de actualizar'});}
  const nextLink=candidate.doc.libraries?.find(l=>l.id===linkId);
  if(nextLink&&result.document.libraries){result.document.libraries=result.document.libraries.map(l=>l.id===linkId?{...copy(nextLink),...(link.registryBase?{registryBase:link.registryBase}:{})}:l);result.changed=!registryDocumentsEqual(consumer,result.document);}
  result.warnings.push(...candidate.warnings);
  return result;
}

/** Una base desconocida tras undo/reinicio nunca se sustituye por la revisión más reciente. */
export function findRegistryConsumerBase(consumer:JavDocument,linkId:string,revisions:LibrarySource[]):LibrarySource|null {
  const link=consumer.libraries?.find(l=>l.id===linkId);
  if(!link)return null;
  const roots=consumer.pages.find(p=>p.id===link.page)?.children.filter(n=>n.libraryRef?.lib===linkId)??[];
  if(!roots.length)return null;
  const matches=revisions.filter(source=>{
    if(source.doc.library?.id!==linkId)return false;
    try{const hash=unitHasher(source.doc);return roots.every(n=>hash(n.libraryRef!.id)===n.libraryRef!.hash);}catch{return false;}
  });
  if(!matches.length)return null;
  const first=matches[0];
  if(matches.some(s=>!branchEqual(s.doc.variables,first.doc.variables)||!branchEqual(s.doc.themes,first.doc.themes)||!branchEqual(s.doc.fonts,first.doc.fonts)))return null;
  return first;
}
