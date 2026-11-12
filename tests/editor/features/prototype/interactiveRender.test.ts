import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stateFixture } from '../../../fixtures/interactiveStates.ts';
import { interactiveFrame } from '../../../../src/editor/features/prototype/interactiveRender.ts';
import { locate, walk } from '../../../../src/core/model/tree.ts';
import type { JavNode } from '../../../../src/core/model/types.ts';

test('real resolved paints, dimensions, overrides, props, slots, independence and nested stable paths without mutation',()=>{
 const doc=stateFixture(), set=locate(doc,'set')!.node;
 set.componentProps=[{id:'label',type:'text',name:'Label',default:'Default'}];
 for(const v of set.children!){v.children!.push({id:`${v.id}-slot`,name:'Slot',type:'frame',slot:{}});v.children![0].bind={text:'label'};}
 const one=locate(doc,'one')!.node;one.propValues={label:'Bound'};one.children=[{id:'owned',type:'text',slotOf:'sm-base-slot',text:'Slot text'}];
 const outer:JavNode={id:'outer-comp',type:'frame',reusable:true,children:[{id:'inner',name:'Inner',type:'instance',ref:'sm-base'}]};
 doc.pages[0].children.push(outer);
 const frame:JavNode={id:'screen',type:'frame',children:[one,locate(doc,'two')!.node,{id:'outer-one',type:'instance',ref:outer.id},{id:'outer-two',type:'instance',ref:outer.id}]};
 const before=JSON.stringify(doc);
 const p=interactiveFrame(doc,frame,new Map([['one',{hover:true}],['two',{pressed:true}],['outer-one/Inner#0',{focus:true}]]));
 const nodes=new Map<string,JavNode>();walk([p.node],n=>{nodes.set(n.id,n);});
 assert.equal(nodes.get('one')!.fill,'#222222');assert.equal(nodes.get('one')!.width,150);assert.equal(nodes.get('one')!.x,30);
 assert.equal(nodes.get('two')!.fill,'#333333');assert.equal(nodes.get('two')!.width,200);
 assert.equal(nodes.get('one/Label#0')!.text,'Own');
 assert.equal(nodes.get('one/Slot#0/text#0')!.text,'Slot text');
 assert.equal(p.sourceIds.get('one/Slot#0/text#0'),'owned');
 assert.equal(nodes.get('outer-one/Inner#0')!.fill,'#444444');assert.equal(nodes.get('outer-two/Inner#0')!.fill,'#111111');
 assert.ok(p.interactive.has('outer-one/Inner#0'));assert.ok(p.interactive.has('outer-two/Inner#0'));
 assert.equal(JSON.stringify(doc),before);
 const base=interactiveFrame(doc,frame,new Map()); const baseIds:string[]=[];walk([base.node],n=>{baseIds.push(n.id);});
 assert.deepEqual([...nodes.keys()],baseIds);
 delete one.overrides;
 assert.equal(interactiveFrame(doc,frame,new Map([['one',{pressed:true}]])).node.children![0].children![0].text,'Bound');
});

test('interactive instances supplied through slots use their resolved path',()=>{
 const doc=stateFixture(), set=locate(doc,'set')!.node;
 for(const v of set.children!)v.children!.push({id:`${v.id}-slot`,name:'Slot',type:'frame',slot:{}});
 const one=locate(doc,'one')!.node;one.children=[{id:'slotted',name:'Slotted',type:'instance',ref:'lg-base',slotOf:'sm-base-slot'}];
 const before=JSON.stringify(doc);
 const out=interactiveFrame(doc,{id:'screen',type:'frame',children:[one]},new Map([['one/Slot#0/Slotted#0',{hover:true}]]));
 const nodes:JavNode[]=[];walk([out.node],n=>{nodes.push(n);});
 assert.ok(out.interactive.has('one/Slot#0/Slotted#0'));
 assert.equal(nodes.find(n=>n.id==='one/Slot#0/Slotted#0')!.fill,'#222222');
 assert.equal(JSON.stringify(doc),before);
});
