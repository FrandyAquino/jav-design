import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps } from '../../../src/core/operations/ops.ts';
import { interactiveVariant } from '../../../src/core/model/interactiveStates.ts';
import { stateFixture } from '../../fixtures/interactiveStates.ts';
import type { ClipboardPayload } from '../../../src/core/operations/edit.ts';
test('removed-state warnings retain batch order across sets and ignore untouched sets', () => {
 const initial = stateFixture();
 const copied = applyOps(initial, [{ op: 'duplicate', id: 'set', as: 'second' }]);
 const second = copied.bindings.second!;
 const firstSet = copied.doc.pages[0]!.children.find(n => n.id === 'set')!;
 const secondSet = copied.doc.pages[0]!.children.find(n => n.id === second)!;
 const clear = (node: typeof firstSet) => ({ op: 'update' as const, id: node.id, props: { variantSet: { axes: node.variantSet!.axes } } });
 const result = applyOps(copied.doc, [clear(secondSet), clear(firstSet)]);
 const warnings = result.warnings.filter(w => w.includes('eliminado o invalidado'));
 const expected = [secondSet, firstSet].flatMap(n => Object.keys(n.variantSet!.states!).map(state => `«${n.id}»: estado ${state} eliminado o invalidado por la edición del conjunto`));
 assert.deepEqual(warnings, expected);
 const onlySecond = applyOps(copied.doc, [clear(secondSet)]);
 assert.deepEqual(onlySecond.doc.pages[0]!.children.find(n => n.id === 'set')!.variantSet, firstSet.variantSet);
 assert.ok(onlySecond.warnings.every(w => !w.startsWith('«set»: estado')));
});
test('exact partial axes, priority, unavailable combinations fall through; no mutation',()=>{
 const doc=stateFixture();
 assert.equal(interactiveVariant(doc,'sm-base',{hover:true,focus:true})?.id,'sm-hover');
 assert.equal(interactiveVariant(doc,'lg-base',{pressed:true,hover:true})?.id,'lg-pressed');
 doc.pages[0].children[0].children=doc.pages[0].children[0].children!.filter(n=>n.id!=='lg-pressed');
 assert.equal(interactiveVariant(doc,'lg-base',{pressed:true,hover:true})?.id,'lg-hover');
 assert.equal(interactiveVariant(doc,'sm-base',{})?.id,'sm-base');
 const snapshot=JSON.stringify(doc); interactiveVariant(doc,'sm-base',{pressed:true}); assert.equal(JSON.stringify(doc),snapshot);
});
test('schema rejects hostile maps, unknown axes/values and empty mappings',()=>{
 for(const states of [{active:{state:'hover'}},{hover:{}},{hover:{foreign:'hover'}},{hover:{state:'missing'}},JSON.parse('{"hover":{"__proto__":"x"}}')])
 assert.throws(()=>applyOps(stateFixture(),[{op:'update',id:'set',props:{variantSet:{axes:stateFixture().pages[0].children[0].variantSet!.axes,states}}}]));
});

test('axis edits preserve or explicitly invalidate states; copy/library remapping needs no foreign ids; repair is editable', async()=>{
 const {renameAxisOps,renameValueOps,removeValueOps,removeAxisOps,addAxisOps}=await import('../../../src/core/operations/variantEdit.ts');
 const {repairDocument,validateDocument}=await import('../../../src/core/model/schema.ts');
 const {prefixIds,unitClosure}=await import('../../../src/core/library/shared.ts');
 const {locate}=await import('../../../src/core/model/tree.ts');
 let doc=stateFixture();
 const applyPlan=(plan:ReturnType<typeof renameAxisOps>)=>{assert.ok('ops' in plan);const result=applyOps(doc,plan.ops);doc=result.doc;return result;};
 applyPlan(renameAxisOps(doc,'set','state','Interaction'));
 assert.equal(locate(doc,'set')!.node.variantSet!.states!.hover!.state,'hover');
 applyPlan(renameValueOps(doc,'set','state','hover','over'));
 assert.equal(interactiveVariant(doc,'sm-base',{hover:true})?.id,'sm-hover');
 assert.equal(locate(doc,'set')!.node.variantSet!.states!.hover!.state,'over');
 const copied=applyOps(doc,[{op:'duplicate',id:'set',as:'copy'}]);
 assert.deepEqual(locate(copied.doc,copied.bindings.copy)!.node.variantSet,locate(doc,'set')!.node.variantSet);
 const closure=unitClosure(doc,['set']),lib=prefixIds(closure.roots[0],'labcd_',closure.ids);
 assert.deepEqual(lib.variantSet,locate(doc,'set')!.node.variantSet);
 applyPlan(addAxisOps(doc,'set'));assert.ok(locate(doc,'set')!.node.variantSet!.states!.pressed);
 doc=applyOps(doc,[{op:'delete',id:'sm-hover'},{op:'delete',id:'lg-hover'}]).doc;
 const removed=applyPlan(removeValueOps(doc,'set','state','over'));
 assert.equal(locate(doc,'set')!.node.variantSet!.states!.hover,undefined);assert.ok(removed.warnings.some(w=>w.includes('hover')));
 const set=locate(doc,'set')!.node;
 // Repair conserva ejes y mappings válidos al quitar uno hostil o caduco.
 set.variantSet!.states!.hover={missing:'x'};
 assert.ok(repairDocument(doc).some(w=>w.includes('variantSet.states')));validateDocument(doc);
 assert.ok(locate(doc,'set')!.node.variantSet!.states!.focus);
 // Quitar un eje mapeado exige que las combinaciones restantes sean únicas.
 const single=stateFixture();single.pages[0].children[0].children=single.pages[0].children[0].children!.filter(n=>n.id==='sm-base'||n.id==='lg-base');
 const plan=removeAxisOps(single,'set','state');assert.ok('ops' in plan);
 const next=applyOps(single,plan.ops);assert.equal(locate(next.doc,'set')!.node.variantSet!.states,undefined);assert.ok(next.warnings.some(w=>w.includes('invalidado')));
});

test('paste across documents and library use/update preserve state semantics with fresh ids and existing locks',async()=>{
 const {blankDocument}=await import('../../../src/core/library/starter.ts');
 const {locate}=await import('../../../src/core/model/tree.ts');
 const {CLIPBOARD_MARK}=await import('../../../src/core/operations/edit.ts');
 const {clipboardExtras,planPaste}=await import('../../../src/core/operations/pastePlan.ts');
 const {planPublish,planUse,planUpdate,validateSynced}=await import('../../../src/core/library/sync.ts');
 const source=stateFixture(),set=locate(source,'set')!.node,target=blankDocument('Target');
 const payload: ClipboardPayload={kind:CLIPBOARD_MARK,nodes:[set],bounds:{set:{x:0,y:0,w:100,h:100}},...clipboardExtras(source,'states-source',[set])};
 const plan=planPaste(target,'target',payload,null,20,'keep');
 const pasted=applyOps(target,plan.ops).doc,pastedSet=pasted.pages[0].children.find(n=>n.variantSet)!;
 assert.notEqual(pastedSet.id,'set');assert.deepEqual(pastedSet.variantSet,set.variantSet);
 const copiedBase=pastedSet.children!.find(n=>n.variant?.size==='lg'&&n.variant.state==='base')!;
 assert.equal(interactiveVariant(pasted,copiedBase.id,{hover:true})?.values.state,'hover');
 const duplicated=applyOps(source,[{op:'duplicatePage',page:source.pages[0].id}]).doc;
 const duplicatedSet=duplicated.pages[1].children.find(n=>n.variantSet)!;
 const duplicatedBase=duplicatedSet.children!.find(n=>n.variant?.size==='sm'&&n.variant.state==='base')!;
 assert.ok(duplicatedBase.reusable);assert.equal(interactiveVariant(duplicated,duplicatedBase.id,{pressed:true})?.values.state,'pressed');
 const {cloneDocumentData}=await import('../../../src/core/model/clone.ts');
 const linked=cloneDocumentData(set);linked.prototype=[{trigger:'click',action:'back'}];
 const linkedPlan=planPaste(target,'target',{...payload,nodes:[linked]},null,20,'keep');
 const linkedDoc=applyOps(target,linkedPlan.ops).doc,linkedSet=linkedDoc.pages[0].children.find(n=>n.variantSet)!;
 const linkedBase=linkedSet.children!.find(n=>n.variant?.size==='sm'&&n.variant.state==='base')!;
 assert.ok(linkedBase.reusable);assert.equal(interactiveVariant(linkedDoc,linkedBase.id,{focus:true})?.values.state,'focus');
 const now='2026-11-11T00:00:00.000Z',info={id:'lib-abcdefghij',name:'States',publishedAt:now};
 const published=planPublish(source,info);
 const used=planUse(target,{docId:'states-source',doc:published},['set'],{prefix:'lab12_',pageId:'libpage',now}).doc;validateSynced(used);
 assert.deepEqual(locate(used,'lab12_set')!.node.variantSet,set.variantSet);
 assert.equal(interactiveVariant(used,'lab12_lg-base',{pressed:true})?.id,'lab12_lg-pressed');
 assert.throws(()=>applyOps(used,[{op:'update',id:'lab12_set',props:{variantSet:{...set.variantSet,states:{hover:{state:'focus'}}}}}]),/librería|lectura/);
 const changed=applyOps(published,[{op:'update',id:'set',props:{variantSet:{...set.variantSet,states:{hover:{state:'pressed'}}}}}]).doc;
 const updated=planUpdate(used,{docId:'states-source',doc:changed},info.id,{now}).doc;validateSynced(updated);
 assert.equal(interactiveVariant(updated,'lab12_lg-base',{hover:true})?.id,'lab12_lg-pressed');
});
