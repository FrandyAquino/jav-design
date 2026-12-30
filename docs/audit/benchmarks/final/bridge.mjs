/* global MutationObserver, WebSocket, document, requestAnimationFrame, window */
import {createHash} from 'node:crypto';
import {randomUUID} from 'node:crypto';
const hash=img=>createHash('sha256').update(img.data,'base64').digest('hex');
export async function run({page,base,report,rpc,save,out}){
  await page.addInitScript(()=>{
    if(window!==window.top)return;
    const q=window.check={events:[],renders:[],raf:0};
    requestAnimationFrame(function frame(){q.raf++;requestAnimationFrame(frame);});
    window.WebSocket=class extends WebSocket{
      constructor(...args){
        super(...args);
        this.addEventListener('message',e=>{
          const m=JSON.parse(e.data),t=performance.now();
          if(m.type==='presence'&&m.entry.agent==='Captura')q.events.push({id:m.entry.scan.id,phase:m.entry.scan.phase,t});
          if(m.type==='presence'&&m.entry.agent==='Ráfaga'&&m.entry.scan.phase==='done')q.lastEnd=t;
        });
      }
    };
    new MutationObserver(()=>{
      const now=performance.now();
      const targets=[...document.querySelectorAll('[data-agent-outline]')].map(n=>n.dataset.agentOutline);
      if(q.burst&&q.last!==targets.join()){
        q.last=targets.join();q.renders.push({raf:q.raf,targets,now});
      }
      if(q.timing&&!q.timing.active&&document.querySelector('[data-agent-scan]'))q.timing.active=now;
    }).observe(document,{childList:true,subtree:true,attributes:true,attributeFilter:['data-agent-scan','data-agent-outline']});
  });
  await page.goto(base);
  const project=page.locator('[data-home-document="qa"]');
  await project.waitFor();
  const target={id:'f0',scale:1};
  report.home={nodes:await page.locator('[data-jav-world]').count()};
  const cold=await rpc('screenshot',target);
  report.home.cold=hash(cold);
  report.home.after=await page.locator('[data-jav-world]').count();
  await project.click();
  await page.waitForSelector('[data-jav-world] [data-jav-id]');
  await page.waitForTimeout(450);
  report.home.editor=hash(await rpc('screenshot',target));
  await page.getByRole('tab',{name:'Agente',exact:true}).click();
  const field=page.locator('textarea[aria-label="Mensaje para el agente"]');
  await field.fill('Borrador local');
  await page.locator('[data-jav-home-trigger]').click();
  await project.waitFor();
  report.home.inert=await page.locator('[inert] [data-jav-world]').count();
  await project.click();
  await field.waitFor();
  report.home.draft=await field.inputValue()==='Borrador local';
  await save();
  const sessionId=randomUUID();
  const shots=report.shots=[];
  await page.exposeFunction('requestLocalShot',async()=>hash(await rpc('screenshot',{agent:'Captura',presenceSessionId:sessionId,...target})));
  for(let i=-2;i<30;i++){
    const data=await page.evaluate(async()=>{
      const q=window.check;
      q.events=[];
      q.timing={start:performance.now()};
      const digest=await window.requestLocalShot();
      return {digest};
    });
    await page.waitForFunction(()=>window.check.events.some(e=>e.phase==='done'));
    const result=await page.evaluate(()=>{
      const {events,timing}=window.check;
      const [a,b]=events;
      return {id:a.id,first:a.t-timing.start,active:timing.active?timing.active-a.t:null,duration:b.t-a.t,
        paired:events.length===2&&a.id===b.id&&a.phase==='start'&&b.phase==='done'};
    });
    if(i>=0)shots.push({...result,match:data.digest===report.home.editor});
    await page.waitForTimeout(55);
  }
  await save();
  await page.waitForFunction(()=>!document.querySelector('[data-agent-outline]'));
  await page.getByRole('button',{name:'Ver actividad del documento'}).click();
  const summary=page.locator('summary').filter({hasText:'Actividad de agentes'});
  const before=Number((await summary.innerText()).match(/\d+$/)[0]);
  await page.evaluate(()=>{window.check.last='';window.check.burst=true;});
  for(let i=0;i<25;i++)await rpc('getNodes',{agent:'Ráfaga',ids:['f'+i%5]});
  await page.waitForFunction(n=>[...document.querySelectorAll('summary')].some(e=>e.textContent.includes('Actividad de agentes')&&e.textContent.endsWith(String(n)))&&document.querySelector('[data-agent-outline="f4"]'),before+25);
  await page.waitForTimeout(100);
  report.burst=await page.evaluate(()=>{
    const q=window.check;
    return {renders:q.renders,lastEnd:q.lastEnd};
  });
  await summary.click();
  await page.screenshot({path:out+'/timeline.png'});
  return {before,after:Number((await summary.innerText()).match(/\d+$/)[0])};
}
