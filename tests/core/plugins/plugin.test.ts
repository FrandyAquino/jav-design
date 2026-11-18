import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blankDocument } from '../../../src/core/library/starter.ts';
import { PluginSchema, pluginDocument, pluginGrants, pluginOutput } from '../../../src/core/plugins/plugin.ts';
test('plugin package rejects unknown permission, duplicate grants and unsafe identity',()=>{
 const plugin={id:'example',name:'Example',apiVersion:1,permissions:['document:read'],source:'return {}'};
 assert.doesNotThrow(()=>PluginSchema.parse(plugin));
 for(const patch of [{id:'../x'},{permissions:['filesystem']},{permissions:['document:read','document:read']},{source:''},{apiVersion:2}])assert.throws(()=>PluginSchema.parse({...plugin,...patch}));
 assert.throws(()=>pluginGrants(['document:read'],['design:write']));
 assert.throws(()=>pluginGrants(['document:read'],['document:read','document:read']));
});
test('plugin document strips private metadata while preserving visual design and never mutates original',()=>{
 const doc=blankDocument('Example');
 doc.variables['brand.guide.secret']={type:'string',value:'SECRET'};
 const raw={...doc,fonts:{secret:{data:'SECRET'}},comments:[{body:'SECRET'}],pages:[{...doc.pages[0],children:[{id:'rect',type:'frame',width:20,code:{source:'SECRET'},codeConnect:{module:'SECRET'},speakerNotes:'SECRET'}]}]};
 const snapshot=JSON.stringify(raw);
 const visible=pluginDocument(raw as unknown as typeof doc);
 assert.ok(!JSON.stringify(visible).includes('SECRET'));
 assert.equal('meta' in (visible as object),false);
 assert.match(JSON.stringify(visible),/"width":20/);assert.equal(JSON.stringify(raw),snapshot);
});
test('read-only plugin cannot propose writes; private/executable/reserved outputs rejected',()=>{
 assert.throws(()=>pluginOutput({ops:[{op:'delete',id:'rect'}]},[]),/permiso/);
 for(const props of [{code:{source:'bad'}},{codeConnect:{}},{speakerNotes:'secret'},JSON.parse('{"__proto__":{}}')])assert.throws(()=>pluginOutput({ops:[{op:'update',id:'rect',props}]},['design:write']));
 assert.deepEqual(pluginOutput({message:'Done',ops:[]},[]),{message:'Done',ops:[]});
});
