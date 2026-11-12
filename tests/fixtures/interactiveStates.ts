import { blankDocument } from '../../src/core/library/starter.ts';
import { applyOps } from '../../src/core/operations/ops.ts';
import type { JavDocument } from '../../src/core/model/types.ts';
export function stateFixture(): JavDocument {
  return applyOps(blankDocument('States'), [{op:'insert', node:{id:'set',type:'frame',variantSet:{axes:[{id:'size',name:'Tamaño',values:['sm','lg']},{id:'state',name:'Estado',values:['base','hover','pressed','focus']}],states:{hover:{state:'hover'},pressed:{state:'pressed'},focus:{state:'focus'}}},children:['sm','lg'].flatMap(size=>['base','hover','pressed','focus'].map((state,i)=>({id:`${size}-${state}`,type:'frame',reusable:true,variant:{size,state},width:size==='sm'?120:200,height:50,fill:['#111111','#222222','#333333','#444444'][i],children:[{id:`${size}-${state}-label`,name:'Label',type:'text',text:'Base'}]})))}} ,{op:'insert',node:{id:'one',type:'instance',ref:'sm-base',x:30,width:150,overrides:{'sm-base-label':{text:'Own'}}}},{op:'insert',node:{id:'two',type:'instance',ref:'lg-base'}}]).doc;
}
