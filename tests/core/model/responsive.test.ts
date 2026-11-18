import assert from 'node:assert/strict';
import { test } from 'node:test';
import { starterDocument } from '../../../src/core/library/starter.ts';
import { applyOps } from '../../../src/core/operations/ops.ts';
import { validateDocument } from '../../../src/core/model/schema.ts';
import { profileAt, resolveResponsiveTree, responsiveEdit } from '../../../src/core/model/responsive.ts';
import type { JavDocument, JavNode } from '../../../src/core/model/types.ts';
function fixture(): JavDocument {
 const doc=starterDocument(); doc.pages[0]!.children=[{id:'web',type:'frame',responsive:{enabled:true},width:1440,layout:'horizontal',breakpoints:{tablet:{layout:'vertical',gap:0},mobile:{padding:0}},children:[{id:'title',type:'text',text:'Responsive',fontSize:48,visible:true,breakpoints:{tablet:{fontSize:32,visible:false},mobile:{visible:true}}}]}];return doc;
}
test('responsive ranges include fractional widths without gaps',()=>{
 assert.deepEqual([1440,1024,1023.99,768,767.99,390].map(profileAt),['desktop','desktop','tablet','tablet','mobile','mobile']);
});
test('cascades zero/false, reset restores inheritance and source is immutable',()=>{
 const doc=fixture(),before=JSON.stringify(doc),root=doc.pages[0]!.children[0]!;
 const tablet=resolveResponsiveTree(doc,root,768),mobile=resolveResponsiveTree(doc,root,390);
 assert.equal(tablet.gap,0);assert.equal(tablet.children![0]!.visible,false);assert.equal(mobile.children![0]!.fontSize,32);assert.equal(mobile.children![0]!.visible,true);assert.equal(JSON.stringify(doc),before);
 const edited=applyOps(doc,[responsiveEdit(doc,'title','mobile',{fontSize:0})]).doc;
 assert.equal(resolveResponsiveTree(edited,edited.pages[0]!.children[0]!,390).children![0]!.fontSize,0);
 const reset=applyOps(edited,[responsiveEdit(edited,'title','mobile',{fontSize:null})]).doc;
 assert.equal(resolveResponsiveTree(reset,reset.pages[0]!.children[0]!,390).children![0]!.fontSize,32);
});
test('strict patches, root configuration and atomic conflict',()=>{
 const doc=fixture();assert.doesNotThrow(()=>validateDocument(doc));
 for(const patch of [{ref:'other'},{children:[]},{opacity:2},{width:Infinity},{text:'content'}])assert.throws(()=>applyOps(doc,[{op:'update',id:'title',props:{breakpoints:{tablet:patch}}}]));
 assert.throws(()=>applyOps(doc,[{op:'update',id:'title',props:{responsive:{enabled:true}}}]));
 const op=responsiveEdit(doc,'title','tablet',{fontSize:24});
 const concurrent=applyOps(doc,[{op:'update',id:'title',props:{fontSize:50}}]).doc;
 assert.throws(()=>applyOps(concurrent,[{op:'update',id:'web',props:{gap:99}},op]),/cambi/);
 assert.equal(concurrent.pages[0]!.children[0]!.gap,undefined);
});
test('component defaults precede instance base and responsive overrides; detached patches inert',()=>{
 const doc=fixture();const comp:JavNode={id:'comp',type:'frame',reusable:true,width:200,breakpoints:{tablet:{padding:20}},children:[{id:'label',type:'text',fontSize:40,breakpoints:{tablet:{fontSize:20}}}]};
 doc.pages[0]!.children.push(comp);doc.pages[0]!.children[0]!.children=[{id:'one',type:'instance',ref:'comp',padding:7,breakpoints:{mobile:{padding:0}},overrides:{label:{fontSize:30}}},{id:'two',type:'instance',ref:'comp'}];
 const tree=resolveResponsiveTree(doc,doc.pages[0]!.children[0]!,390);
 assert.equal(tree.children![0]!.padding,0);assert.equal(tree.children![0]!.children![0]!.fontSize,30);assert.equal(tree.children![1]!.padding,20);assert.equal(tree.children![1]!.children![0]!.fontSize,20);
 assert.equal(resolveResponsiveTree(doc,comp,390).children![0]!.fontSize,40);
});
test('instance edits never persist inherited component defaults; internal responsive overrides preserve base precedence',()=>{
 const doc=fixture();doc.pages[0]!.children.push({id:'c',type:'frame',reusable:true,padding:20,breakpoints:{tablet:{padding:10}},children:[{id:'label',type:'text',fontSize:30,breakpoints:{tablet:{fontSize:20}}}]});
 doc.pages[0]!.children[0]!.children=[{id:'i',type:'instance',ref:'c',breakpoints:{mobile:{padding:5}}},{id:'j',type:'instance',ref:'c'}];
 const edited=applyOps(doc,[responsiveEdit(doc,'i','mobile',{gap:0}),responsiveEdit(doc,'i/label','tablet',{fontSize:15})]).doc;
 assert.deepEqual(edited.pages[0]!.children[0]!.children![0]!.breakpoints,{mobile:{padding:5,gap:0}});
 assert.deepEqual(edited.pages[0]!.children[0]!.children![0]!.overrides?.label?.breakpoints,{tablet:{fontSize:15}});
 const tree=resolveResponsiveTree(edited,edited.pages[0]!.children[0]!,390);assert.equal(tree.children![0]!.children![0]!.fontSize,15);assert.equal(tree.children![1]!.children![0]!.fontSize,20);
});
test('duplicate/page-copy roundtrip and moving patches outside web preserves inert data',()=>{
 const doc=fixture();const next=applyOps(doc,[{op:'duplicate',id:'web',as:'copy'},{op:'move',id:'title',parent:null}]);
 assert.deepEqual(next.doc.pages[0]!.children.find(n=>n.id===next.bindings.copy)!.breakpoints,doc.pages[0]!.children[0]!.breakpoints);
 const detached=next.doc.pages[0]!.children.find(n=>n.id==='title')!;assert.equal(resolveResponsiveTree(next.doc,detached,390).fontSize,48);assert.equal(detached.breakpoints!.tablet!.fontSize,32);assert.doesNotThrow(()=>validateDocument(next.doc));
 const copied=applyOps(doc,[{op:'duplicatePage',page:doc.pages[0]!.id}]).doc;assert.equal(copied.pages[1]!.children[0]!.responsive?.enabled,true);
});
test('resolved text style recipes keep variables and responsive typography in active themes',async()=>{
 const {styleById,styleDetail}=await import('../../../src/core/library/styles/index.ts');const {styleVariables}=await import('../../../src/core/library/styles/variables.ts');const {nodeStyle}=await import('../../../src/core/render/style.ts');
 const style=styleById('editorial')!,vars=styleVariables(style),recipe=styleDetail(style,vars).recipes.heading;
 const doc=fixture();doc.variables=vars;const title={...doc.pages[0]!.children[0]!.children![0]!,...recipe,fontSize:'$style.text.size.h1',breakpoints:{tablet:{fontSize:'$style.text.size.h2'},mobile:{fontWeight:400}}} as JavNode;doc.pages[0]!.children[0]!.children=[title];
 const resolved=resolveResponsiveTree(doc,doc.pages[0]!.children[0]!,390).children![0]!;
 assert.equal(resolved.fontSize,'$style.text.size.h2');assert.equal(nodeStyle(doc,resolved,'vertical').fontSize,`${vars['style.text.size.h2']!.value}px`);assert.equal(resolved.fontWeight,400);assert.equal(title.fontSize,'$style.text.size.h1');
});
test('repair removes invalid configuration/patches, preserving valid profile and literal empty maps',async()=>{
 const {repairDocument}=await import('../../../src/core/model/schema.ts');const doc=fixture();const root=doc.pages[0]!.children[0]!;root.children!.push({id:'g',type:'group',breakpoints:{tablet:{width:100},mobile:{opacity:0}},children:[{id:'box',type:'rect',width:10,height:10}]});root.children![0]!.responsive={enabled:true};
 const dropped=repairDocument(doc);assert.ok(dropped.includes('title.responsive'));assert.ok(dropped.includes('g.breakpoints.tablet'));assert.deepEqual(root.children!.find(n=>n.id==='g')!.breakpoints,{mobile:{opacity:0}});assert.doesNotThrow(()=>validateDocument(doc));
});
