import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blankDocument } from '../../../src/core/library/starter.ts';
import { planUse } from '../../../src/core/library/sync.ts';
import { mergeRegistryKit, mergeRegistryConsumer, findRegistryConsumerBase } from '../../../src/core/registries/sync.ts';
function kit() { const d=blankDocument('Kit'); d.pages[0].children=[{id:'button',type:'frame' as const,reusable:true,width:100,height:40,fill:'$brand',children:[{id:'label',type:'text' as const,text:'Hola'}]}];d.variables={brand:{type:'color',value:'#ffffff'}};d.library={id:'lib-abcdefghij',name:'Kit',publishedAt:'2026-11-20T00:00:00.000Z'}; return d; }
test('fusiona propiedades independientes sin compartir objetos mutables',()=>{const b=kit(),l=structuredClone(b),r=structuredClone(b);l.pages[0].children[0].width=150;r.pages[0].children[0].height=55;const m=mergeRegistryKit(b,l,r);assert.equal(m.conflicts.length,0);assert.equal(m.document.pages[0].children[0].width,150);assert.equal(m.document.pages[0].children[0].height,55);m.document.pages[0].children[0].width=9;assert.equal(l.pages[0].children[0].width,150);});
test('conflicto conserva local hasta resolver y ambas mantiene dos unidades editables',()=>{const b=kit(),l=structuredClone(b),r=structuredClone(b);l.pages[0].children[0].width=150;r.pages[0].children[0].width=200;const m=mergeRegistryKit(b,l,r);assert.equal(m.conflicts.length,1);assert.equal(m.document.pages[0].children[0].width,150);const both=mergeRegistryKit(b,l,r,{[m.conflicts[0].id]:'both'});assert.equal(both.conflicts.length,0);assert.equal(both.document.pages[0].children.length,2);assert.equal(both.document.pages[0].children[0].width,150);assert.equal(both.document.pages[0].children[1].width,200);assert.notEqual(both.document.pages[0].children[1].id,'button');});
test('eliminación usada exige resolución y no permite referencias rotas',()=>{const b=kit();b.pages[0].children.push({id:'instance',type:'instance',ref:'button'});const r=structuredClone(b);r.pages[0].children.shift();const m=mergeRegistryKit(b,b,r);assert.ok(m.conflicts.length);assert.equal(m.document.pages[0].children[0].id,'button');});
test('no-op ignora timestamps y conserva documento local',()=>{const b=kit(),r=structuredClone(b);r.meta.updatedAt='2026-11-21T00:00:00.000Z';const m=mergeRegistryKit(b,b,r);assert.equal(m.changed,false);assert.deepEqual(m.document,b);});
test('consumer conserva token owned editado e instancia con overrides',()=>{const b=kit();const c=planUse(blankDocument('Consumer'),{docId:'kit',doc:b},['button'],{prefix:'lab12_',pageId:'libpage1',now:'2026-11-20T00:00:00.000Z'}).doc;c.variables.brand.value='#ff0000';c.pages[0].children.push({id:'instance',type:'instance',ref:'lab12_button',overrides:{lab12_label:{text:'Mi texto'}}});const r=structuredClone(b);r.variables.brand.value='#0000ff';r.pages[0].children[0].height=60;const m=mergeRegistryConsumer({docId:'kit',doc:b},c,{docId:'kit',doc:r},b.library!.id);assert.ok(m.conflicts.some(x=>x.kind==='variable'));assert.equal(m.document.variables.brand.value,'#ff0000');assert.deepEqual(m.document.pages[0].children,c.pages[0].children);});
test('hijos con IDs estables combinan inserción remota con texto local',()=>{const b=kit(),l=structuredClone(b),r=structuredClone(b);l.pages[0].children[0].children![0].text='Local';r.pages[0].children[0].children!.push({id:'new-label',type:'text',text:'Nuevo'});const m=mergeRegistryKit(b,l,r);assert.equal(m.conflicts.length,0);assert.deepEqual(m.document.pages[0].children[0].children!.map(n=>n.text),['Local','Nuevo']);});
test('resolver origen conserva identidad y ambos remapea las variables',()=>{const b=kit(),l=structuredClone(b),r=structuredClone(b);l.pages[0].children[0].width=150;r.pages[0].children[0].width=200;r.variables.brand.value='#0000ff';const initial=mergeRegistryKit(b,l,r);const remote=mergeRegistryKit(b,l,r,{[initial.conflicts[0].id]:'remote'});assert.equal(remote.conflicts.length,0);assert.equal(remote.document.pages[0].children[0].id,'button');assert.equal(remote.document.pages[0].children[0].width,200);const both=mergeRegistryKit(b,l,r,{[initial.conflicts[0].id]:'both'});assert.equal(both.conflicts.length,0);const duplicate=both.document.pages[0].children[1];assert.notEqual(duplicate.fill,'$brand');assert.equal(both.document.variables[String(duplicate.fill).slice(1)].value,'#0000ff');});
test('un cambio de contrato bloquea autoaplicación aun sin edición local',()=>{const b=kit(),r=structuredClone(b);r.pages[0].children[0].componentProps=[{id:'caption',name:'Etiqueta',type:'text',default:'Hola'}];const m=mergeRegistryKit(b,b,r);assert.equal(m.conflicts.length,1);assert.equal(m.document.pages[0].children[0].componentProps,undefined);});
test('consumer no-op no modifica timestamps ni overrides',()=>{const b=kit(),c=planUse(blankDocument('Consumer'),{docId:'kit',doc:b},['button'],{prefix:'lab12_',pageId:'libpage1',now:'2026-11-20T00:00:00.000Z'}).doc;const m=mergeRegistryConsumer({docId:'kit',doc:b},c,{docId:'kit',doc:b},b.library!.id);assert.equal(m.changed,false);assert.deepEqual(m.document,c);});
test('retirada de componente del registry no se convierte en actualización silenciosa del consumidor',()=>{const b=kit(),c=planUse(blankDocument('Consumer'),{docId:'kit',doc:b},['button'],{prefix:'lab12_',pageId:'libpage1',now:'2026-11-20T00:00:00.000Z'}).doc;const r=structuredClone(b);r.pages[0].children=[];const m=mergeRegistryConsumer({docId:'kit',doc:b},c,{docId:'kit',doc:r},b.library!.id);assert.ok(m.conflicts.length);assert.ok(m.document.pages.find(p=>p.library)?.children.length);});

test('base de consumidor se identifica por contenido; revisiones desconocidas no se infieren',()=>{const b=kit(),c=planUse(blankDocument('Consumer'),{docId:'kit',doc:b},['button'],{prefix:'lab12_',pageId:'libpage1',now:'2026-11-20T00:00:00.000Z'}).doc;const newer=structuredClone(b);newer.variables.brand.value='#000000';assert.equal(findRegistryConsumerBase(c,b.library!.id,[{docId:'kit',doc:newer}]),null);assert.equal(findRegistryConsumerBase(c,b.library!.id,[{docId:'kit',doc:newer},{docId:'kit',doc:b}])?.doc,b);const ambiguous=structuredClone(b);ambiguous.variables.unused={type:'color',value:'#cccccc'};assert.equal(findRegistryConsumerBase(c,b.library!.id,[{docId:'kit',doc:b},{docId:'kit',doc:ambiguous}]),null);});
test('rollback conserva una personalización posterior independiente',()=>{const old=kit(),installed=structuredClone(old);installed.pages[0].children[0].height=60;const local=structuredClone(installed);local.pages[0].children[0].width=180;const m=mergeRegistryKit(installed,local,old);assert.equal(m.conflicts.length,0);assert.equal(m.document.pages[0].children[0].height,40);assert.equal(m.document.pages[0].children[0].width,180);});
test('mover un componente entre páginas conserva el traslado y combina la edición remota',()=>{
 const b=kit(),l=structuredClone(b),r=structuredClone(b);l.pages.push({id:'other',name:'Otra',children:[l.pages[0].children.shift()!]});r.pages[0].children[0].width=200;
 const m=mergeRegistryKit(b,l,r);assert.equal(m.conflicts.length,0);assert.equal(m.document.pages[0].children.length,0);assert.equal(m.document.pages[1].children[0].width,200);assert.equal(m.document.pages[1].children[0].children![0].id,'label');
});
test('resolver origen tras mover localmente no duplica identidades',()=>{
 const b=kit(),l=structuredClone(b),r=structuredClone(b);l.pages.push({id:'other',name:'Otra',children:[l.pages[0].children.shift()!]});l.pages[1].children[0].width=150;r.pages[0].children[0].width=200;
 const first=mergeRegistryKit(b,l,r);const result=mergeRegistryKit(b,l,r,{[first.conflicts.find(c=>c.kind==='component')!.id]:'remote'});assert.equal(result.conflicts.length,0);assert.equal(result.document.pages.flatMap(p=>p.children).filter(n=>n.id==='button').length,1);assert.equal(result.document.pages[1].children[0].width,200);
});
test('reconversion idéntica ignora fechas generadas pero conserva metadata semántica',async()=>{
 const {registryDocumentsEqual}=await import('../../../src/core/registries/sync.ts');const b=kit(),r=structuredClone(b);r.meta.createdAt='2026-12-01T00:00:00.000Z';r.meta.updatedAt=r.meta.createdAt;r.library!.publishedAt=r.meta.createdAt;assert.equal(registryDocumentsEqual(b,r),true);r.library!.name='Otro';assert.equal(registryDocumentsEqual(b,r),false);
});
test('registryBase opcional valida SHA256 y sobrevive actualización de consumidor',async()=>{
 const {LibraryLinkSchema}=await import('../../../src/core/library/shared.ts');const b=kit(),c=planUse(blankDocument('Consumer'),{docId:'kit',doc:b},['button'],{prefix:'lab12_',pageId:'libpage1',now:'2026-11-20T00:00:00.000Z'}).doc;
 const link={...c.libraries![0],registryBase:'a'.repeat(64)};assert.equal(LibraryLinkSchema.safeParse(link).success,true);assert.equal(LibraryLinkSchema.safeParse({...link,registryBase:'wrong'}).success,false);c.libraries![0]=link;
 const r=structuredClone(b);r.pages[0].children[0].height=60;const result=mergeRegistryConsumer({docId:'kit',doc:b},c,{docId:'kit',doc:r},b.library!.id);assert.equal(result.document.libraries![0].registryBase,link.registryBase);
});
test('traslado anidado dentro de componente combina contenido remoto sin duplicar capas',()=>{
 const b=kit();b.pages[0].children[0].children=[{id:'left',type:'frame',children:[{id:'label',type:'text',text:'Base'}]},{id:'right',type:'frame',children:[]}];const l=structuredClone(b),r=structuredClone(b);
 l.pages[0].children[0].children![1].children!.push(l.pages[0].children[0].children![0].children!.shift()!);r.pages[0].children[0].children![0].children![0].text='Remoto';
 const m=mergeRegistryKit(b,l,r);assert.equal(m.conflicts.length,0);assert.equal(m.document.pages[0].children[0].children![0].children!.length,0);assert.equal(m.document.pages[0].children[0].children![1].children![0].text,'Remoto');
});
test('altas remotas conservan su orden con una edición local independiente',()=>{
 const b=kit(),l=structuredClone(b),r=structuredClone(b);l.pages[0].children[0].width=180;r.pages[0].children.unshift({id:'intro',type:'text',text:'Introducción'});
 const m=mergeRegistryKit(b,l,r);assert.equal(m.conflicts.length,0);assert.deepEqual(m.document.pages[0].children.map(n=>n.id),['intro','button']);assert.equal(m.document.pages[0].children[1].width,180);
});
test('traslados concurrentes distintos requieren elegir destino explícitamente',()=>{
 const b=kit(),l=structuredClone(b),r=structuredClone(b);l.pages.push({id:'local-page',name:'Local',children:[l.pages[0].children.shift()!]});r.pages.push({id:'remote-page',name:'Remoto',children:[r.pages[0].children.shift()!]});
 const m=mergeRegistryKit(b,l,r),location=m.conflicts.find(c=>c.id.includes('location'))!;assert.ok(location);const selected=mergeRegistryKit(b,l,r,{[location.id]:'remote'});assert.equal(selected.conflicts.length,0);assert.equal(selected.document.pages.find(p=>p.id==='remote-page')!.children[0].id,'button');assert.equal(selected.document.pages.find(p=>p.id==='local-page')!.children.length,0);
});
test('estructura posicional convertida exige revisar antes de aplicar una personalización a otro hijo',()=>{
 const b=kit(),l=structuredClone(b),r=structuredClone(b);
 l.pages[0].children[0].children![0].color='#ff0000';
 r.pages[0].children[0].children![0].text='Nuevo hermano';
 r.pages[0].children[0].children!.push({id:'label-1',type:'text',text:'Hola'});
 const result=mergeRegistryKit(b,l,r,{},true);
 assert.ok(result.conflicts.some(c=>c.kind==='component'));
 assert.equal(result.document.pages[0].children[0].children![0].text,'Hola');
 const accepted=mergeRegistryKit(b,l,r,{[result.conflicts[0].id]:'remote'},true);
 assert.equal(accepted.conflicts.length,0);
 assert.equal(accepted.document.pages[0].children[0].children![0].color,undefined);
});
