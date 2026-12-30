// Ejecutar en un proceso propio. Sustituye fetch antes de cargar el banco. No usa credenciales reales.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {homedir,tmpdir} from 'node:os';
import {join} from 'node:path';
import {SPACING_SCALE} from '../../../../src/core/agents/designScale.ts';

const dir=await mkdtemp(join(tmpdir(),'jav-s12-check-'));
const fake='solo-pruebas-locales-sin-red';
const results=[];
try {
  process.env.S12_KEY_FILE=join(dir,'fake');
  process.env.S12_BUDGET_USD='2';
  await writeFile(process.env.S12_KEY_FILE,fake,{mode:0o600});
  for(const scenario of ['read','limit','invalid','incomplete','empty','multiple','http']){
    process.env.HOME=join(dir,scenario);
    process.env.USERPROFILE=process.env.HOME;
    assert.equal(homedir(),process.env.HOME);
    const file=join(dir,scenario+'.json');
    let count=0;
    globalThis.fetch=async(url,options)=>{
      count++;
      assert.equal(url,'https://api.openai.com/v1/responses');
      assert.equal(options.headers.Authorization,'Bearer '+fake);
      const body=JSON.parse(options.body);
      assert.equal(body.store,false);
      assert.equal(body.model,'gpt-5.4-mini-2026-03-17');
      const saved=JSON.parse(await readFile(file,'utf8'));
      assert.ok(saved.attempts===count&&saved.upperUSD>=.3027&&saved.upperUSD<=2);
      if(scenario==='http')return {ok:false,status:429};
      const input_tokens=scenario==='limit'?400000:scenario==='invalid'?-1:800;
      const usage={input_tokens,output_tokens:scenario==='limit'?0:35};
      const id=JSON.parse(body.input[0].content.split('\nTAREA:\n')[1].split('\nDATOS:\n')[0]).scope.roots[0];
      let output;
      if(body.tools.length){
        output=[{type:'function_call',name:'leer_tarjeta',call_id:'read',arguments:JSON.stringify({id})}];
      }else{
        const {card,parent}=JSON.parse(body.input.at(-1).output);
        assert.equal(card.id,id);
        const gap=parent.gap,padding=SPACING_SCALE[SPACING_SCALE.indexOf(gap)+1];
        const text=JSON.stringify({id,gap,padding,parent:parent.id});
        output=[{type:'message',content:[{type:'output_text',text}]}];
      }
      if(scenario==='empty')output=[];
      if(scenario==='multiple'&&!body.tools.length)output.push(output[0]);
      return {ok:true,json:async()=>({model:body.model,status:scenario==='incomplete'?'incomplete':'completed',output,usage})};
    };
    process.argv=[process.execPath,'context.mjs','--live',file];
    const print=console.log;
    console.log=()=>{};
    try { await import('../final/context.mjs?case='+scenario); }
    finally { console.log=print; }
    const raw=await readFile(file,'utf8');
    assert.ok(!raw.includes(fake));
    const report=JSON.parse(raw);
    assert.equal(report.attempts,count);
    assert.ok(report.upperUSD<=2);
    if(scenario==='read'){
      assert.ok(report.complete&&report.rows.length===40&&count===80);
      assert.ok(report.rows.every(r=>r.correct&&r.valid&&r.scoped&&r.readCorrect));
      const first=report.rows.filter((_,i)=>i%2===0);
      assert.equal(first.filter(r=>r.mode==='base').length,10);
      for(const size of [69,205,681,1905]){
        const rows=first.filter(r=>r.nodes===size);
        assert.equal(rows.length,5);
        assert.ok(rows.every((r,i)=>!i||r.mode!==rows[i-1].mode));
      }
      process.argv[3]=join(dir,'otro.json');
      await assert.rejects(import('../final/context.mjs?case=duplicate'),{code:'EEXIST'});
      assert.equal(count,80);
    }else{
      assert.equal(process.exitCode,1);
      assert.equal(count,scenario==='limit'?6:scenario==='multiple'?2:1);
      assert.equal(report.stop,scenario==='limit'?'Reserva insuficiente':scenario==='http'?'HTTP 429':'Solicitud o respuesta sin verificar');
      if(scenario==='invalid'||scenario==='http')assert.equal(report.upperUSD,.3027);
      process.exitCode=0;
    }
    results.push({scenario,mockCalls:count,stop:report.stop,completed:!!report.complete});
  }
}finally{await rm(dir,{recursive:true,force:true});}
console.log(JSON.stringify({providerCalls:0,results},null,2));
