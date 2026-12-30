/* global PerformanceObserver, document, localStorage, requestAnimationFrame, window */
import {blankDocument} from '../../../../src/core/library/starter.ts';
import {createHash} from 'node:crypto';
export function fixture(){
  const doc=blankDocument('Escala');
  doc.pages[0].children=Array.from({length:5000},(_,i)=>({type:'frame',id:'f'+i,name:'Tarjeta '+i,x:(i%20)*260,y:Math.floor(i/20)*220,width:240,height:200,clip:true,fill:'#f0f0f0',children:Array.from({length:9},(_,j)=>({type:'text',id:'t'+i+'-'+j,x:8,y:4+j*20,text:'Fila '+j,fontSize:14,color:'#123456'}))}));
  return doc;
}
export async function run({page,base,makePage,report,save,rpc,out}){
  await page.close();
  const samples=report.samples=[];
  const pairs=Number(process.argv[6]??20);
  for(let i=-1;i<pairs;i++){
    for(const detail of i%2?[true,false]:[false,true]){
      const p=await makePage(base);
      try{
        await p.addInitScript(enabled=>{
          if(window!==window.top)return;
          localStorage.setItem('jav.overviewDetail',enabled?'on':'off');
          localStorage.setItem('jav.camera.qa.page-1',JSON.stringify({zoom:.05,x:230,y:-950}));
          const q=window.testScale={last:performance.now(),gaps:[]};
          const frame=()=>{
            const now=performance.now();q.gaps.push(now-q.last);q.last=now;
            const world=document.querySelector('[data-jav-world]');
            if(!q.first&&world?.children.length&&document.querySelector('[role=treeitem]'))q.first=now;
            if(q.first&&now-q.first>260&&q.gaps.at(-1)<60){q.ready=now;return;}
            requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        },detail);
        await p.goto(base+'/?view=editor',{waitUntil:'commit'});
        await p.waitForFunction(()=>window.testScale?.ready,null,{timeout:40000});
        const row=await p.evaluate(()=>{
          const w=document.querySelector('[data-jav-world]'),q=window.testScale;
          return {first:q.first,ready:q.ready,maxFrameGap:Math.max(...q.gaps),longTaskAPI:PerformanceObserver.supportedEntryTypes.includes('longtask'),
            roots:w.childElementCount,elements:w.getElementsByTagName('*').length,leaves:w.querySelectorAll('[data-jav-id]').length,
            compact:w.querySelectorAll('[data-jav-overview]').length,transform:w.style.transform};
        });
        Object.assign(row,{i,detail});
        console.log(JSON.stringify(row));
        if(i>=0)samples.push(row);
        if(!row.roots||detail!==(row.compact>0))throw Error('El nivel de detalle no corresponde al modo');
        if(i===0){
          await p.screenshot({path:out+'/scale-'+detail+'.png'});
          const id=await p.evaluate(()=>{
            const w=document.querySelector('[data-jav-world]'),v=w.parentElement.getBoundingClientRect();
            const target=[...w.children].find(el=>{const r=el.getBoundingClientRect();return r.top>v.top+70&&r.bottom<v.bottom-100&&r.left>v.left+120;});
            return target?.dataset.javId;
          });
          row.target=id;
          if(id){
            const png=await rpc('screenshot',{id,scale:1});
            row.png=createHash('sha256').update(png.data,'base64').digest('hex');
          }
        }
        await save();
      }finally{await p.close();}
    }
  }
  const p=await makePage(base);
  await p.addInitScript(()=>localStorage.setItem('jav.camera.qa.page-1',JSON.stringify({zoom:1,x:64,y:64})));
  await p.goto(base+'/?view=editor');
  await p.waitForSelector('[data-jav-world] [data-jav-id]');
  await p.waitForTimeout(600);
  const transform=()=>p.locator('[data-jav-world]').evaluate(w=>w.style.transform);
  const before=await transform();
  await p.mouse.move(700,400);
  await p.evaluate(()=>{window.gaps=[];window.measure=true;let prev;requestAnimationFrame(function f(t){if(!window.measure)return;if(prev)window.gaps.push(t-prev);prev=t;requestAnimationFrame(f);});});
  for(let i=0;i<60;i++){await p.mouse.wheel(0,7);await p.waitForTimeout(11);}
  const gaps=await p.evaluate(()=>{window.measure=false;return window.gaps;});
  const after=await transform();
  return {pan:{before,after,gaps}};
}
