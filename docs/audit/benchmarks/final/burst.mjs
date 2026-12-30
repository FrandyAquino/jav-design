/* global MutationObserver, WebSocket, document, requestAnimationFrame, window */
function install(){
  if(window!==window.top)return;
  const q=window.burst={};
  const current=()=>document.querySelector('[data-agent-outline]')?.dataset.agentOutline??null;
  let tick=0;
  requestAnimationFrame(function frame(){
    tick++;
    if(q.sample)q.sample.frames.push(current());
    requestAnimationFrame(frame);
  });
  window.WebSocket=class extends WebSocket{
    constructor(...args){
      super(...args);
      this.addEventListener('message',e=>{
        const data=JSON.parse(e.data),s=q.sample;
        if(!s)return;
        if(data.type==='timeline:event'&&data.event.agent==='Ráfaga')s.seq.push(data.event.seq);
        if(data.type!=='presence'||data.entry.agent!=='Ráfaga'||data.entry.scan?.phase!=='done')return;
        s.ends.push(data.entry.scan.id);
        if(data.entry.frameId===s.target)s.received=performance.now();
      });
    }
  };
  new MutationObserver(()=>{
    const s=q.sample;
    if(!s)return;
    const id=current();
    if(s.previous!==id){
      s.changes.push({id,tick});
      s.previous=id;
    }
    if(s.received&&id===s.target&&s.ms===undefined&&!document.querySelector('[data-agent-scan]')){
      s.ms=performance.now()-s.received;
    }
  }).observe(document,{attributes:true,attributeFilter:['data-agent-scan','data-agent-outline'],childList:true,subtree:true});
  q.begin=target=>{q.sample={target,previous:current(),frames:[],changes:[],ends:[],seq:[]};};
  q.finish=()=>{
    const {target,frames,changes,ends,seq,ms}=q.sample;q.sample=null;
    return {target,ms,frames,changes,ends:ends.length,unique:new Set(ends).size,seqs:new Set(seq).size,
      contiguous:seq.length===50&&seq.every((n,i)=>n===seq[0]+i),
      sameTickChanges:changes.length-new Set(changes.map(c=>c.tick)).size};
  };
}
export async function run({open,page,rpc,report,save}){
  await open(install);
  await page.getByRole('tab',{name:'Agente',exact:true}).click();
  await page.getByRole('button',{name:'Ver actividad del documento'}).click();
  const samples=report.samples=[];
  for(let i=-1;i<25;i++){
    const target=i%2?'f10':'f11';
    await page.evaluate(id=>window.burst.begin(id),target);
    for(let j=0;j<25;j++)await rpc('getNodes',{agent:'Ráfaga',ids:[j===24?target:'f'+(j%5)]});
    await page.waitForFunction(()=>window.burst.sample.ms!==undefined,null,{timeout:2500});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>r(true))));
    const row=await page.evaluate(()=>window.burst.finish());
    if(i>=0)samples.push(row);
    await save();
  }
  return {history:await page.locator('summary').filter({hasText:'Actividad de agentes'}).innerText()};
}
