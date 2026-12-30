/* global MutationObserver, WebSocket, document, getComputedStyle, requestAnimationFrame, window */
import {randomUUID} from 'node:crypto';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

function install(){
  if(window!==window.top)return;
  const qa=window.qa={starts:{},reads:[],connections:0,active:false,pending:[],history:[],ticks:0};
  function tick(){qa.ticks++;requestAnimationFrame(tick);}
  requestAnimationFrame(tick);
  window.WebSocket=class extends WebSocket{
    constructor(...args){
      super(...args);
      this.addEventListener('message',e=>{
        const msg=JSON.parse(e.data);
        if(msg.type==='doc'){qa.socket=this;qa.connections++;}
        if(msg.type==='timeline:event'&&msg.event.agent==='Ráfaga')qa.history.push(msg.event.seq);
        if(msg.type!=='presence'||!msg.entry.scan)return;
        const {agent,scan,frameIds,sessionId}=msg.entry;
        const now=performance.now();
        if(scan.phase==='start'){qa.starts[scan.id]=now;return;}
        qa.reads.push({agent,phase:scan.phase,id:scan.id,frames:frameIds});
        if(!['Prueba','Doble'].includes(agent)||scan.phase!=='done')return;
        qa.pending.push({agent,id:scan.id,start:qa.starts[scan.id],done:now,frames:frameIds,sessionId});
      });
    }
    send(data){
      if(qa.hold && JSON.parse(data).type==='result'){
        qa.release=()=>{qa.hold=false;qa.release=null;super.send(data);};return;
      }
      return super.send(data);
    }
  };
  qa.timings=[];qa.lost=0;qa.updates=[];
  new MutationObserver(records=>{
    const nodes=[...document.querySelectorAll('[data-agent-outline]')];
    const now=performance.now();
    if(qa.first&&(!qa.first.isConnected||!nodes.includes(qa.first)||records.some(r=>[...r.removedNodes].some(n=>n.contains(qa.first)))))qa.lost++;
    if(qa.burst&&records.some(r=>r.target.closest?.('[data-team-presence]')||r.target.parentElement?.closest('[data-team-presence]'))){
      qa.updates.push({tick:qa.ticks,time:now});
    }
    if(!qa.pending.length)return;
    qa.pending=qa.pending.filter(a=>{
      if(a.agent==='Prueba'&&nodes.length!==a.frames.length)return true;
      if(!a.frames.every(f=>nodes.some(n=>n.dataset.agentOutline===f&&!n.hasAttribute('data-agent-scan'))&&
        document.querySelector('[data-agent-frame="'+f+'"]')?.textContent.includes('Lectura completada')))return true;
      qa.timings.push({count:a.frames.length,agent:a.agent,id:a.id,ms:now-a.start,doneMs:now-a.done});
      return false;
    });
  }).observe(document,{attributes:true,attributeFilter:['data-agent-scan','points'],childList:true,subtree:true,characterData:true});
}

export async function run({page,open,rpc,report,save,out}){
  const ids=Array.from({length:12},(_,i)=>'f'+i);
  const wait=(fn,arg,timeout=5000)=>page.waitForFunction(fn,arg,{timeout});
  const marks=()=>page.locator('[data-agent-outline]').evaluateAll(nodes=>nodes.map(n=>n.dataset.agentOutline).sort());
  const clear=()=>wait(()=>!document.querySelector('[data-agent-outline]'));
  const shot=name=>page.screenshot({path:join(out,name+'-'+report.dpr+'.png')});
  const check=async(key,f)=>{
    try{report[key]=await f();}catch(e){report[key]={error:e.message.slice(0,320)};await shot(key+'-failure').catch(()=>{});}
    await save();
  };
  await open(install);
  await rpc('getNodes',{agent:'Inicio',ids:['f1']});
  await check('burst',async()=>{
    await page.getByRole('tab',{name:'Agente',exact:true}).click();
    await page.getByRole('button',{name:'Ver actividad del documento'}).click();
    const summary=page.locator('summary').filter({hasText:'Actividad de agentes'});
    const count=async()=>Number((await summary.innerText()).match(/\d+$/)?.[0]);
    const before=await count();
    await page.evaluate(()=>{window.qa.burst=true;});
    for(let j=0;j<25;j++)await rpc('getNodes',{agent:'Ráfaga',ids:['f'+(j%5)]});
    await wait(n=>[...document.querySelectorAll('summary')].some(e=>e.textContent.includes('Actividad de agentes')&&e.textContent.endsWith(String(n))),before+25);
    await wait(()=>document.querySelector('[data-agent-outline="f4"]'));
    const data=await page.evaluate(()=>{const q=window.qa;q.burst=false;return {ticks:q.updates,uniqueSeq:new Set(q.history).size,ended:new Set(q.reads.filter(e=>e.agent==='Ráfaga').map(e=>e.id)).size};});
    await summary.click();
    await shot('burst');
    const after=await count();
    const button=page.locator('button[aria-label^="Localizar · Ráfaga"]').first();
    await button.click();
    await wait(()=>document.querySelector('[data-jav-handle]'));
    const state=await rpc('getState',{detail:'concise'});
    return {...data,before,after,selected:state.selection};
  });
  await page.keyboard.press('Escape');
  await clear();
  await check('matrix',async()=>{
    for(let i=0;i<61;i++){
      const n=[1,5,12][i%3];
      await rpc('getNodes',{agent:'Prueba',ids:ids.slice(0,n),depth:1});
      await wait(i=>window.qa.timings.length>i,i,2000);
      if(!i)await page.evaluate(()=>{window.qa.first=document.querySelector('[data-agent-outline="f0"]');});
    }
    return page.evaluate(()=>{const q=window.qa;q.first=null;return {lost:q.lost,timings:q.timings.slice(1),pending:q.pending.length};});
  });
  await clear();
  await check('sessions',async()=>{
    const sessions=[randomUUID(),randomUUID()];
    const index=await page.evaluate(()=>window.qa.timings.length);
    for(let i=0;i<32;i++){
      const f=i%2+Math.floor(i/2)%2*2;
      await rpc('getNodes',{agent:'Doble',presenceSessionId:sessions[i%2],ids:['f'+f]});
      await wait(t=>window.qa.timings.length>t,i+index,1800);
    }
    const labels=await page.locator('[data-agent-frame]').evaluateAll(els=>els.map(el=>[el.dataset.agentFrame,el.textContent,el.dataset.presenceLabel]));
    await shot('sessions');
    await sleep(730);
    await rpc('getNodes',{agent:'Doble',presenceSessionId:sessions[0],ids:['f0']});
    await wait(()=>document.querySelector('[data-agent-outline="f0"]')&&document.querySelector('[data-agent-outline="f3"]'));
    await wait(()=>document.querySelector('[data-agent-outline="f0"]')&&document.querySelectorAll('[data-agent-outline]').length===1);
    const remaining=await marks();
    await clear();
    return {labels,remaining,timings:await page.evaluate(i=>window.qa.timings.slice(i+2,i+32),index)};
  });
  await check('search',async()=>{
    const r=await rpc('searchNodes',{agent:'Búsqueda',query:'Tarjeta'});
    await wait(()=>document.querySelector('[data-agent-outline]'));
    const targets=await marks();
    await rpc('searchNodes',{agent:'Búsqueda',query:'__missing_title__'});
    await clear();
    return {hits:r.total,targets,empty:await marks()};
  });
  await check('capture',async()=>{
    const digest=x=>createHash('sha256').update(x.data,'base64').digest('hex');
    const clean=await rpc('screenshot',{scale:0.25});
    await page.evaluate(()=>{window.qa.hold=true;});
    const pending=rpc('screenshot',{agent:'Inspección',scale:0.25}).catch(e=>({error:e.message}));
    try{
      await wait(()=>document.querySelectorAll('[data-agent-scan]').length===12&&window.qa.release!==undefined,null,12000);
      const layout=await page.evaluate(()=>{
        const overlay=document.querySelector('[data-team-presence]');
        const labels=[...overlay.querySelectorAll('[data-presence-label=outside]')].map(n=>n.getBoundingClientRect());
        const titles=[...document.querySelectorAll('[data-jav-world] [data-jav-id$="t"]')].map(n=>n.getBoundingClientRect());
        const overlap=(a,b)=>a.x<b.right&&a.right>b.x&&a.y<b.bottom&&a.bottom>b.y;
        return {visible:labels.length,titles:titles.length,collisions:labels.filter((a,i)=>[...labels.slice(i+1),...titles].some(b=>overlap(a,b))).length,
          animated:overlay.querySelectorAll('animate').length,pointer:getComputedStyle(overlay).pointerEvents,external:!overlay.closest('[data-jav-world]')};
      });
      await shot('scan');
      await page.emulateMedia({reducedMotion:'reduce'});
      await wait(()=>!document.querySelector('[data-team-presence] animate')&&document.querySelectorAll('[data-agent-scan]').length===12);
      await page.evaluate(()=>window.qa.release());
      const actual=await pending;
      await wait(()=>!document.querySelector('[data-agent-scan]'));
      await clear();
      return {layout,static:true,match:digest(clean)===digest(actual),clean:digest(clean),withMarks:digest(actual)};
    }finally{await page.evaluate(()=>{window.qa.hold=false;window.qa.release?.();});}
  });
  await check('reconnect',async()=>{
    await clear();
    const n=await page.evaluate(()=>{window.qa.hold=true;return window.qa.connections;});
    const interrupt=rpc('screenshot',{agent:'Corte',scale:0.25}).then(()=>false,()=>true);
    await wait(()=>document.querySelector('[data-agent-scan]'));
    await page.evaluate(()=>{window.qa.hold=false;window.qa.socket.close();});
    await clear();
    const rejected=await interrupt;
    await rpc('batch',{agent:'Cambio',ops:[{op:'update',id:'f0t',props:{text:'Tras reconexión'}}]});
    await wait(n=>window.qa.connections>n&&document.querySelector('[data-jav-world]')?.textContent.includes('Tras reconexión'),n,8000);
    await sleep(360);
    const residual=await marks();
    await rpc('getNodes',{agent:'Reconexión',ids:['f2']});
    await wait(()=>document.querySelector('[data-agent-outline="f2"]'));
    return {rejected,residual,restored:true,newTargets:await marks()};
  });
  return {complete:true};
}
