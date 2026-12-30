/* global document, requestAnimationFrame, window */
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { pagesFixture } from '../../../../scripts/benchmark/pagesFixture.ts';
export const fixture=()=>pagesFixture().doc;
let stream,lines;
async function cpu(){
  console.log('WEBKIT_CPU');
  return JSON.parse((await lines.next()).value);
}
async function compare({base,page,makePage,serve,report,save,out}){
  await page.close();
  const prior=await serve(fixture(),resolve('../prior'));
  const samples=report.samples=[];
  for(let i=-1;i<20;i++){
    for(const version of i%2?['candidate','prior']:['prior','candidate']){
      const url=version==='prior'?prior.base:base;
      const last=await cpu();
      const p=await makePage(url);
      try{
        await p.addInitScript(()=>{
          window.times={};
          let ready=false;
          function tick(){
            const button=document.querySelector('[data-jav-home] [data-home-document="qa"]:enabled');
            if(button&&!ready){
              const b=button.getBoundingClientRect();
              if(b.width&&button.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))){
                ready=true;
                window.times.home=performance.now();
                window.times.nodes=document.querySelectorAll('[data-jav-world] [data-jav-id]').length;
              }
            }
            if(ready&&!document.querySelector('[data-jav-home]')&&document.querySelector('[data-jav-world] [data-jav-id]')&&document.querySelector('[role=treeitem]')){
              requestAnimationFrame(()=>{window.times.edit=performance.now();});
              return;
            }
            requestAnimationFrame(tick);
          }
          requestAnimationFrame(tick);
        });
        await p.goto(url,{waitUntil:'commit'});
        await p.waitForFunction(()=>window.times?.home,null,{timeout:20000});
        const sample=await cpu();
        const ids=Object.keys(sample).filter(id=>!(id in last));
        await p.evaluate(()=>{window.times.click=performance.now();document.querySelector('[data-home-document="qa"]').click();});
        await p.waitForFunction(()=>window.times.edit,null,{timeout:20000});
        const row=await p.evaluate(()=>{
          const t=window.times,start=performance.getEntriesByType('navigation')[0].responseEnd;
          return {initialNodes:t.nodes,editorNodes:document.querySelectorAll('[data-jav-world] [data-jav-id]').length,
            homeMs:t.home-start,enterMs:t.edit-t.click,combinedMs:t.home-start+t.edit-t.click};
        });
        Object.assign(row,{version,i,cpuMs:ids.length===1?sample[ids[0]]:null,newProcesses:ids.length});
        console.log(JSON.stringify(row));
        if(i>=0){samples.push(row);await save();}
        if(i===19&&version==='candidate'){
          await p.locator('[data-jav-home-trigger]').click();
          await p.waitForSelector('[data-jav-home]');
          report.retainedNodes=await p.locator('[inert] [data-jav-world] [data-jav-id]').count();
          await p.screenshot({path:out+'/home.png'});
        }
      }finally{await p.close();}
    }
  }
  return {complete:true};
}

export async function run(context){
  stream=createInterface({input:process.stdin}); lines=stream[Symbol.asyncIterator]();
  try{return await compare(context);}
  finally{stream.close();}
}
