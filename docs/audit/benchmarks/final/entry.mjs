/* global document, requestAnimationFrame, window */
import {fixture} from './home.mjs';
import {resolve} from 'node:path';
export {fixture};

// Mismo documento de Inicio. Exigir también tamaño positivo y una raíz que reciba el puntero.
export async function run({page,base,makePage,serve,save,report}){
  await page.close();
  const prior=await serve(fixture(),resolve('../prior'));
  report.samples=[];
  for(let i=-1;i<20;i++){
    for(const version of i%2?['candidate','prior']:['prior','candidate']){
      const url=version==='prior'?prior.base:base;
      const p=await makePage(url);
      try{
        await p.addInitScript(()=>{
          const state=window.measure={};
          requestAnimationFrame(function tick(){
            const button=document.querySelector('[data-home-document="qa"]:enabled');
            if(button&&!state.home){
              const r=button.getBoundingClientRect();
              if(r.width&&button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))){
                state.home=performance.now();state.click=performance.now();button.click();
              }
            }
            const w=document.querySelector('[data-jav-world]');
            if(state.home&&w?.children.length&&!document.querySelector('[data-jav-home]')&&document.querySelector('[role=treeitem]')){
              const v=w.parentElement.getBoundingClientRect();
              state.firstHeight??=v.height;
              if(v.height>0){
                for(const root of w.children){
                  const b=root.getBoundingClientRect();
                  const x=b.x+b.width/2,y=b.y+Math.min(105,b.height/2);
                  if(x<v.left||x>=v.right||y<v.top||y>=v.bottom||!root.contains(document.elementFromPoint(x,y)))continue;
                  state.hit={x,y,root:root.dataset.javId,ms:performance.now(),height:v.height};
                  return;
                }
              }
              if(performance.now()-state.home>7000){state.stalled=true;return;}
            }
            requestAnimationFrame(tick);
          });
        });
        await p.goto(url,{waitUntil:'commit'});
        await p.waitForFunction(()=>window.measure?.hit||window.measure?.stalled,null,{timeout:20000});
        const row=await p.evaluate(()=>({...window.measure,start:performance.getEntriesByType('navigation')[0].responseEnd}));
        Object.assign(row,{i,version});
        if(row.hit){
          row.combinedMs=row.hit.ms-row.start;
          row.enterMs=row.hit.ms-row.click;
          await p.mouse.click(row.hit.x,row.hit.y);
          row.handle=await p.waitForSelector('[data-jav-handle]',{timeout:3000,state:'attached'}).then(()=>true,()=>false);
        }
        console.log(version,i,row.firstHeight,row.combinedMs,row.handle);
        if(i>=0){report.samples.push(row);await save();}
        if(i>=2&&report.samples.filter(s=>s.version===version&&s.stalled).length>=3)throw Error('Tres aperturas sin superficie accesible');
      }finally{await p.close();}
    }
  }
  return {complete:true};
}
