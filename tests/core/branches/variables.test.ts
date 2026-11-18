import assert from 'node:assert/strict';
import {test} from 'node:test';
import {blankDocument} from '../../../src/core/library/starter.ts';
import {applyVariablesPatch} from '../../../src/core/model/themes.ts';
import {mergeBranch} from '../../../src/core/branches/merge.ts';
test('dos ediciones válidas no fusionan un ciclo de alias',()=>{
 const base=blankDocument('Base');base.variables={a:{type:'color',value:'#ffffff'},b:{type:'color',value:'#000000'}};
 const source=applyVariablesPatch(base,{variables:{a:{type:'color',value:'$b'}}}).doc;
 const branch=applyVariablesPatch(base,{variables:{b:{type:'color',value:'$a'}}}).doc;
 const result=mergeBranch(base,source,branch);assert.equal(result.document,null);assert.ok(result.conflicts.length);
});
