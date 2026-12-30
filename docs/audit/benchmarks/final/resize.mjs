/* global DOMMatrix, devicePixelRatio, document, requestAnimationFrame, window, localStorage */
import {pagesFixture} from '../../../../scripts/benchmark/pagesFixture.ts';
export function fixture(){
  const {doc}=pagesFixture({roots:1,sectionsPerRoot:10});
  Object.assign(doc.pages[0].children[0],{width:850,height:720,clip:true});
  return doc;
}
export async function run({page,open,rpc,out,report}){
  const id=fixture().pages[0].children[0].id;
  await open(()=>localStorage.setItem('jav.minimap','1'));
  const locate=selector=>page.locator(selector).first().evaluate(el=>{const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};});
  await page.locator('[data-jav-label="'+id+'"]').click();
  const se='[data-jav-handle="se"]';
  const map='[role="img"][aria-label="Minimapa"]';
  const zoom=()=>page.evaluate(()=>new DOMMatrix(document.querySelector('[data-jav-world]').style.transform).a);
  const read=async()=>(await rpc('getNodes',{ids:[id],depth:0})).nodes[0];
  const rows=report.gestures=[];
  for(const shown of [true,false]){
    if(!shown){
      await page.locator('[aria-label="Ocultar minimapa"]').press('Enter');
      await page.locator(map).waitFor({state:'detached'});
    }
    const dest=await locate(shown?map:'button[data-tip="Ver páginas y capas raíz"]');
    const z=await zoom(), start=await locate(se), root=await read();
    await rpc('batch',{ops:[{op:'update',id,props:{x:(root.x??0)+(dest.x-start.x)/z,y:(root.y??0)+(dest.y-start.y)/z}}]});
    await page.waitForFunction(({se,x,y})=>{const r=document.querySelector(se)?.getBoundingClientRect();return r&&Math.hypot(r.left+r.width/2-x,r.top+r.height/2-y)<2;},{se,...dest});
    const p=await locate(se);
    const hit=await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.dataset.javHandle,p);
    if(hit!=='se')throw Error('Tirador cubierto');
    await page.mouse.move(p.x,p.y);
    await page.mouse.down();
    await page.evaluate(()=>{window.steps=[];window.tracking=true;let prev;requestAnimationFrame(function tick(t){if(!window.tracking)return;if(prev)window.steps.push(t-prev);prev=t;requestAnimationFrame(tick);});});
    for(let i=1;i<=60;i++){
      await page.mouse.move(p.x-2*i,p.y-i);
      await page.waitForTimeout(10);
    }
    const frames=await page.evaluate(()=>{window.tracking=false;return window.steps;});
    await page.mouse.up();
    await page.waitForTimeout(220);
    const b=await read(),q=await locate(se);
    const offset=Math.hypot(q.x-p.x+120,q.y-p.y+60);
    const committed=Math.abs((root.width-b.width)*z-120)<=2&&Math.abs((root.height-b.height)*z-60)<=2;
    rows.push({shown,hit,z,committed,offset,frames});
    await page.screenshot({path:out+'/resize-'+report.dpr+'-'+shown+'.png'});
  }
  return {dpr:await page.evaluate(()=>devicePixelRatio)};
}
