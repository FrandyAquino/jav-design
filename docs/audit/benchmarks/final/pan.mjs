/* global window,localStorage,requestAnimationFrame,document */
// Repetir exactamente el recorrido de scale al 100 % en ambos sentidos. No descartar el primer gesto.
import assert from 'node:assert/strict';
import {readMap} from './minimap.mjs';
export {fixture} from './scale.mjs';
export async function run({page:p,open,report,save}){
  const individual=process.argv.includes('--individual');
  await open(individual
    ? ()=>{ localStorage.setItem('jav.minimap','1'); localStorage.setItem('jav.overviewDetail','off'); localStorage.setItem('jav.camera.qa.page-1',JSON.stringify({zoom:1,x:64,y:64})); }
    : ()=>{ localStorage.setItem('jav.minimap','1'); localStorage.setItem('jav.camera.qa.page-1',JSON.stringify({zoom:1,x:64,y:64})); });
  await p.waitForTimeout(180);
  const transform=hidden=>p.locator('[data-jav-world]').evaluate((w,hidden)=>{
    const map=document.querySelector('[aria-label="Minimapa"]');
    if(hidden ? map : !map?.checkVisibility({opacityProperty:true,visibilityProperty:true}))throw Error('Visibilidad incorrecta');
    return w.style.transform;
  },hidden);
  const hideMap=process.argv.includes('--diagnose');
  report.samples=[];
  for(let i=0;i<20;i++){
    const hidden=hideMap&&[1,2].includes(Math.floor(i/2)%4);
    if(hidden&&i%2===0)await p.locator('[aria-label="Ocultar minimapa"]').click();
    await p.mouse.move(700,400);
    if(i)await p.waitForTimeout(200);
    const before=await transform(hidden);
    await p.evaluate(()=>{
      window.gaps=[];window.measure=true;let prev;
      requestAnimationFrame(function f(t){
        if(!window.measure)return;
        if(prev)window.gaps.push(t-prev);
        prev=t;requestAnimationFrame(f);
      });
    });
    const dy=i%2?-7:7;
    for(let j=0;j<60;j++){
      await p.mouse.wheel(0,dy);
      await p.waitForTimeout(11);
    }
    const gaps=await p.evaluate(()=>{window.measure=false;return window.gaps;});
    const after=await transform(hidden);
    const a=gaps.toSorted((a,b)=>a-b);
    const result={i,hidden,before,after,n:a.length,p50:a[Math.floor(.5*a.length)],p95:a[Math.ceil(a.length*.95)-1],max:a.at(-1)};
    console.log(JSON.stringify(result));
    report.samples.push({...result,gaps});
    await save();
    if(hidden&&i%2===1)await p.locator('[aria-label="Mostrar minimapa"]').click();
  }
  const map=await readMap(p);
  assert.equal(map.roots,5000);
  return {diagnostic:hideMap,individual,map};
}
