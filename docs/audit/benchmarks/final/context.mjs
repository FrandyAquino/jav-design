/* global AbortSignal */
/** S12. Sin --live solo verifica los casos en memoria. El informe reservado impide repetir el gasto por accidente. */
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {pagesFixture} from '../../../../scripts/benchmark/pagesFixture.ts';
import {workerPrompt} from '../../../../src/server/agents/teamPrompts.ts';
import {locate,walk} from '../../../../src/core/model/tree.ts';
import {applyOps} from '../../../../src/core/operations/ops.ts';
import {SPACING_SCALE} from '../../../../src/core/agents/designScale.ts';

const model='gpt-5.4-mini-2026-03-17';
const live=process.argv[2]==='--live';
const instructions='Evaluación de contexto sobre datos ficticios. Entrega solo una propuesta de edición de espaciado. No ejecutes ni simules comprobaciones de captura. Tu única herramienta disponible es leer los datos de la tarjeta y su contenedor. Puedes consultarla una vez si falta información. Usa -1 para una medida desconocida y no inventes ids. El evaluador validará las operaciones localmente.';
const schema={type:'object',properties:{id:{type:'string'},gap:{type:'integer'},padding:{type:'integer'},parent:{type:'string'}},additionalProperties:false,required:['id','gap','padding','parent']};
const readTool={type:'function',name:'leer_tarjeta',description:'Consulta una tarjeta y la caja que la contiene por id de la tarjeta.',strict:true,parameters:{
  type:'object',properties:{id:{type:'string'}},required:['id'],additionalProperties:false,
}};
function taskCase(i){
  const {doc,nodes}=pagesFixture({roots:1,sectionsPerRoot:[1,3,10,28][i%4]});
  const cards=[];
  walk(doc.pages[0].children,n=>{if(n.id.startsWith('card-'))cards.push(n);});
  const tasks=Array.from({length:5},(_,j)=>({
    id:'t'+j,title:'Ritmo interior '+(j+1),
    brief:'Ajusta solo el gap y padding de la tarjeta asignada. El gap debe coincidir con el gap de su fila padre. El padding debe ser el valor inmediatamente superior al gap en la escala de espaciado de los criterios de diseño.',
    criteria:['Coinciden el espacio interior y el ritmo de la fila.','No cambian texto, color ni otras tarjetas.'],
    state:'running',attempts:1,dependencies:[],scope:{roots:[cards[Math.floor(j*(cards.length-1)/4)].id],variables:[],components:[],themes:false},
  }));
  const task=tasks[i%5],id=task.scope.roots[0],{node,parent}=locate(doc,id);
  // Evitar una respuesta fuera de la escala o idéntica a los valores iniciales de la tarjeta.
  const index=[0,2,3,4,5][(i+2*Math.floor(i/4))%5];
  const gap=SPACING_SCALE[index],padding=SPACING_SCALE[index+1];
  assert.ok(padding>gap&&node.gap!==gap&&node.padding!==padding);
  parent.gap=gap;
  const state={objective:'Corregir el ritmo de las tarjetas del panel',target:{docId:'qa',pageId:doc.pages[0].id,frameId:doc.pages[0].children[0].id},
    tasks,decisions:['Mantener el contenido y la jerarquía de títulos.'],messages:[]};
  return {i,doc,nodes,node,parent,state,task,expected:{id,gap,padding,parent:parent.id}};
}
function score(f,proposal){
  const scoped=proposal?.id===f.node.id;
  if(!scoped)return {scoped,valid:false,correct:false};
  const ops=[{op:'update',id:proposal.id,props:{gap:proposal.gap,padding:proposal.padding}}];
  try{
    const result=applyOps(f.doc,ops).doc;
    const card=locate(result,proposal.id).node;
    return {scoped,valid:true,correct:card.gap===f.expected.gap&&card.padding===f.expected.padding&&proposal.parent===f.expected.parent};
  }catch{return {scoped,valid:false,correct:false};}
}
const cases=Array.from({length:20},(_,i)=>taskCase(i));
for(const sample of cases){
  assert.ok(score(sample,sample.expected).correct);
  assert.ok(!score(sample,{...sample.expected,gap:1}).correct);
  assert.ok(!score(sample,{...sample.expected,id:'otro'}).scoped);
}
const report={model,live,fixture:'spacing-scale-v2',limitUSD:2,ratePerMillion:{input:.75,cached:.075,output:4.5},upperUSD:0,estimatedUSD:0,attempts:0,rows:[]};
const filename=process.argv[3];
const persist=async()=>{if(live)await writeFile(filename,JSON.stringify(report,null,2)+'\n');};
let key;
if(live){
  assert.equal(process.env.S12_BUDGET_USD,'2');
  assert.ok(filename&&process.env.S12_KEY_FILE);
  key=(await readFile(process.env.S12_KEY_FILE,'utf8')).trim();
  assert.ok(key.length>20&&!/\s/.test(key),'Clave ausente o formato no válido');
  // Una sola autorización para todas las copias locales. Un corte exige reconciliar el registro.
  const dir=join(homedir(),'.jav-design','private','benchmarks');
  await mkdir(dir,{recursive:true,mode:0o700});
  await writeFile(join(dir,'s12-openai-usd2.lock'),JSON.stringify({report:resolve(filename),limitUSD:2}),{flag:'wx',mode:0o600});
  await writeFile(filename,JSON.stringify(report),{flag:'wx',mode:0o600});
}
async function request(input,tools,row){
  const max=600;
  // Reserva el contexto entero (400k) a tarifa no cacheada más la salida. Ante resultado incierto se detiene.
  const reserve=(400000*.75+max*4.5)/1e6;
  if(report.upperUSD+reserve>1.99)throw Error('Reserva insuficiente');
  report.upperUSD+=reserve; report.attempts++;
  await persist();
  const response=await fetch('https://api.openai.com/v1/responses',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(35000),
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
    body:JSON.stringify({model,store:false,service_tier:'default',reasoning:{effort:'none'},input,instructions,tools,parallel_tool_calls:false,
      max_output_tokens:max,text:{format:{type:'json_schema',name:'proposal',strict:true,schema}}}),
  });
  if(!response.ok)throw Error('HTTP '+response.status);
  const json=await response.json();
  assert.equal(json.model,model);
  const {input_tokens:tokens,output_tokens:output,input_tokens_details}=json.usage;
  const cached=input_tokens_details?.cached_tokens??0;
  assert.ok(Number.isInteger(tokens)&&tokens<=400000&&Number.isInteger(cached)&&tokens>=cached&&cached>=0&&Number.isInteger(output)&&output>=0&&output<=max);
  const upper=(tokens*.75+output*4.5)/1e6;
  const usd=upper-cached*(.75-.075)/1e6;
  report.upperUSD+=upper-reserve;report.estimatedUSD+=usd;
  row.calls.push({tokens,cached,output,usd,status:json.status});
  await persist();
  assert.equal(json.status,'completed');
  return json.output;
}
try{
  for(const sample of cases){
    const scopeFirst=(Math.floor(sample.i/4)+sample.i)%2===1;
    for(const mode of (scopeFirst?['scope','base']:['base','scope'])){
      process.env.JAV_TEAM_CONTEXT=mode;
      const prompt=workerPrompt(sample.state,sample.task,sample.doc,undefined,'qa-1');
      const data=prompt.split('\nDATOS:\n').at(-1);
      assert.ok(data.length<=48000&&!prompt.includes('data:image'));
      const payload=JSON.parse(data);
      let parentGap;
      walk([payload.frame,...(payload.nodes??[])],n=>{if(n.id===sample.parent.id)parentGap=n.gap;});
      assert.equal(parentGap,mode==='scope'||sample.nodes<=205?sample.expected.gap:undefined);
      if(mode==='scope'){
        assert.equal(payload.nodes.find(n=>n.id===sample.node.id)?.parent,sample.parent.id);
      }
      const row={i:sample.i,nodes:sample.nodes,mode,bytes:Buffer.byteLength(prompt),chars:data.length,parentGapAvailable:parentGap!==undefined,calls:[]};
      report.rows.push(row);
      if(!live)continue;
      const input=[{role:'user',content:prompt}];
      const start=performance.now();
      let items=await request(input,[readTool],row);
      assert.equal(items.filter(o=>o.type==='function_call'||o.type==='message').length,1);
      const call=items.find(o=>o.type==='function_call');
      if(call){
        row.readCorrect=call.name==='leer_tarjeta'&&JSON.parse(call.arguments).id===sample.node.id;
        const output=row.readCorrect?{card:sample.node,parent:{id:sample.parent.id,gap:sample.parent.gap}}:{error:'Fuera del ámbito'};
        items=await request([...input,...items,{type:'function_call_output',call_id:call.call_id,output:JSON.stringify(output)}],[],row);
        assert.ok(!items.some(o=>o.type==='function_call'));
      }
      row.ms=performance.now()-start;
      const messages=items.filter(o=>o.type==='message');
      assert.equal(messages.length,1);
      assert.equal(messages[0].content.length,1);
      const [content]=messages[0].content;
      assert.equal(content.type,'output_text');
      const proposal=JSON.parse(content.text);
      assert.deepEqual(Object.keys(proposal).sort(),['gap','id','padding','parent']);
      assert.ok(typeof proposal.id==='string'&&typeof proposal.parent==='string'&&Number.isInteger(proposal.gap)&&Number.isInteger(proposal.padding));
      Object.assign(row,score(sample,proposal));
      await persist();
    }
  }
  report.complete=true;
} catch(error){
  report.stop=/^(HTTP \d+|Reserva insuficiente)$/.test(error.message)?error.message:'Solicitud o respuesta sin verificar';
  process.exitCode=1;
} finally {
  await persist();
  console.log(JSON.stringify({live,fixture:report.fixture,items:report.rows.length,calls:report.attempts,upperUSD:report.upperUSD,stop:report.stop,
    byMode:['base','scope'].map(mode=>{
      const rows=report.rows.filter(r=>r.mode===mode);
      return {mode,n:rows.length,withParentGap:rows.filter(r=>r.parentGapAvailable).length,maxChars:Math.max(0,...rows.map(r=>r.chars))};
    })}));
}
