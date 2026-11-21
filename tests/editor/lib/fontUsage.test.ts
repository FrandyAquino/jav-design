import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JavDocument, JavNode } from '../../../src/core/model/types.ts';
import { blankDocument } from '../../../src/core/library/starter.ts';
import { usedFonts } from '../../../src/core/render/typography.ts';
import { applyDocumentDelta, createDocumentDelta } from '../../../src/core/operations/documentDelta.ts';
import { readFontUsage, sameFontUsage } from '../../../src/editor/lib/fontUsage.ts';

function fixture() {
 const doc=blankDocument('Fuentes');
 doc.pages[0]!.children=[
  {id:'component',type:'frame',reusable:true,children:[{id:'text',type:'text',text:'Texto',fontFamily:'Roboto'}, {id:'slot',type:'frame',slot:{}}]},
  {id:'alternative',type:'frame',reusable:true,children:[{id:'alt-text',type:'text',fontFamily:'Lato'}]},
  {id:'instance',type:'instance',ref:'component',children:[{id:'content',type:'text',fontFamily:'Montserrat',slotOf:'slot'}]},
  {id:'table',type:'table',fontFamily:'Roboto',table:{columns:[1],rows:[['Uno']],header:false}},
  {id:'path',type:'path',pathText:{font:'Roboto',size:12,text:'Curva',offset:0,color:'#000'}},
 ];
 return doc;
}
function edit(doc:JavDocument,id:string,props:Partial<JavNode>):JavDocument {
 const visit=(nodes:JavNode[]):JavNode[]=>nodes.map(n=>n.id===id?{...n,...props}:n.children?{...n,children:visit(n.children)}:n);
 const next={...doc,pages:doc.pages.map(p=>({...p,children:visit(p.children)}))};
 return applyDocumentDelta(doc,createDocumentDelta(doc,next));
}

test('geometría/color/texto y overrides geométricos reutilizan fuentes sin expansión',()=>{
 let doc=fixture(),calls=0;
 const read=(value:JavDocument)=>{calls++;return usedFonts(value);};
 const first=readFontUsage(doc,read);
 for(const props of [{x:10},{width:250},{opacity:0.4},{fill:'#abcdef'},{rotation:34},{text:'Otro texto 漢字'},{fontSize:28}]) {
  const next=edit(doc,'text',props);
  assert.equal(sameFontUsage(doc,next),true);
  assert.equal(readFontUsage(next,read),first);
  assert.deepEqual(first,usedFonts(next));doc=next;
 }
 const overrideCases: NonNullable<JavNode['overrides']>[] = [{text:{x:30}},{text:{x:50,fill:'#fff'}},{}];
 for(const overrides of overrideCases) {
  const next=edit(doc,'instance',{overrides});
  assert.equal(readFontUsage(next,read),first);assert.deepEqual(first,usedFonts(next));doc=next;
 }
 assert.equal(calls,1);
});

test('familias/pesos/cursiva, contenido de slots, referencias y overrides tipográficos invalidan',()=>{
 const base=fixture();
 for(const [id,props] of [
  ['text',{fontFamily:'Poppins'}],['text',{fontWeight:700}],['text',{fontStyle:'italic'}],
  ['instance',{ref:'alternative'}],['instance',{overrides:{text:{fontFamily:'Poppins',fontWeight:800}}}],
  ['content',{slotOf:'missing'}],['table',{table:{columns:[1],rows:[['Uno']],header:true}}],
  ['path',{pathText:{font:'Lato',size:12,text:'Curva',offset:0,color:'#000'}}],
 ] as [string,Partial<JavNode>][]) {
  let calls=0;const read=(d:JavDocument)=>{calls++;return usedFonts(d);};
  readFontUsage(base,read);const next=edit(base,id,props);
  assert.equal(sameFontUsage(base,next),false,id);assert.deepEqual(readFontUsage(next,read),usedFonts(next));assert.equal(calls,2);
 }
});

test('recursos, estructura, componentes intercambiables, undo y cambio de documento se mantienen vigentes',()=>{
 const base=fixture();let calls=0;const read=(d:JavDocument)=>{calls++;return usedFonts(d);};readFontUsage(base,read);
 const variants:JavDocument[]=[
  {...base,themes:[...(base.themes??[])]}, {...base,fonts:{}},
  {...base,pages:[...base.pages,{id:'new-page',name:'Nueva',children:[]}]},
  edit(base,'component',{componentProps:[{id:'swap',name:'Intercambio',type:'swap',default:'alternative'}]}),
  edit(base,'instance',{propValues:{swap:'alternative'}}),
  edit(base,'slot',{slot:undefined}),
 ];
 for(const next of variants){const before=calls;assert.deepEqual(readFontUsage(next,read),usedFonts(next));assert.ok(calls>before);}
 assert.deepEqual(readFontUsage(base,read),usedFonts(base));
 const changed=edit(base,'text',{fontFamily:'Poppins'});assert.deepEqual(readFontUsage(changed,read),usedFonts(changed));
 assert.deepEqual(readFontUsage(base,read),usedFonts(base));
});

test('errores del lector no guardan un resultado parcial',()=>{
 const doc=fixture();let calls=0;const read=(d:JavDocument)=>{if(++calls===1)throw Error('fallo');return usedFonts(d);};
 assert.throws(()=>readFontUsage(doc,read),/fallo/);
 assert.deepEqual(readFontUsage(doc,read),usedFonts(doc));assert.equal(calls,2);
});

test('variables ajenas no expanden fuentes; aliases y valores por modo sí invalidan',()=>{
 const doc=fixture();
 doc.variables.family={type:'string',value:'$alias'};
 doc.variables.alias={type:'string',value:'Roboto'};
 doc.variables.weight={type:'number',value:400};
 doc.variables.tint={type:'color',value:'#123456'};
 const withRefs=edit(doc,'text',{fontFamily:'$family',fontWeight:'$weight'});
 let calls=0;const read=(value:JavDocument)=>{calls++;return usedFonts(value);};const first=readFontUsage(withRefs,read);
 const colorOnly={...withRefs,variables:{...withRefs.variables,tint:{type:'color' as const,value:'#abcdef'}}};
 assert.equal(readFontUsage(colorOnly,read),first);assert.deepEqual(first,usedFonts(colorOnly));assert.equal(calls,1);
 const changes: JavDocument['variables'][] = [
  {alias:{type:'string' as const,value:'Lato'}},
  {weight:{type:'number' as const,value:800}},
  {family:{type:'string' as const,value:'$alias',values:{oscuro:'Poppins'}}},
 ];
 for(const change of changes) {
  const next={...colorOnly,variables:{...colorOnly.variables,...change}};
  const callsBefore: number=calls;assert.deepEqual(readFontUsage(next,read),usedFonts(next));assert.equal(calls,callsBefore+1);
 }
});

test('un alias de un modo secundario invalida aunque su variable padre conserve identidad',()=>{
 const doc=fixture();doc.variables={family:{type:'string',value:'Roboto',axis:'font-mode',values:{other:'$alias'}},alias:{type:'string',value:'Lato'}};
 doc.themes=[{id:'font-mode',name:'Fuente',modes:[{id:'base',name:'Base'},{id:'other',name:'Otro'}]}];
 const before=edit(doc,'text',{fontFamily:'$family',theme:{'font-mode':'other'}});
 let calls=0;const read=(d:JavDocument)=>{calls++;return usedFonts(d);};readFontUsage(before,read);
 const after: JavDocument={...before,variables:{...before.variables,alias:{type:'string',value:'Poppins'}}};
 assert.equal(after.variables.family,before.variables.family);
 const fonts=readFontUsage(after,read);
 assert.equal(calls,2);assert.ok(fonts.has('Poppins'));assert.deepEqual(fonts,usedFonts(after));
});
