/* global window,document,localStorage,DOMMatrix,CanvasRenderingContext2D,WheelEvent,Event */
// Usar el mismo documento de 50.000 nodos que en pan. Leer píxeles solo fuera del cronómetro.
import assert from 'node:assert/strict';
export {fixture} from './scale.mjs';

const map='[role="img"][aria-label="Minimapa"]';
export async function readMap(page){
  const info=await page.locator(map).evaluate(el=>{
    const r=el.getBoundingClientRect();
    const visible=el.checkVisibility({opacityProperty:true,visibilityProperty:true})&&r.width>0&&r.height>0;
    const c=el.querySelector('canvas');
    if(!c)return {visible,roots:el.querySelectorAll('rect').length,kind:'svg'};
    const ctx=c.getContext('2d');
    const pixels=ctx.getImageData(0,0,c.width,c.height).data;
    let ink=0;
    for(let i=3;i<pixels.length;i+=4)if(pixels[i])ink++;
    return {visible:visible&&c.checkVisibility({opacityProperty:true,visibilityProperty:true}),roots:Number(el.dataset.mapRoots),
      kind:'canvas',width:c.width,height:c.height,css:[c.clientWidth,c.clientHeight],ink,color:ctx.fillStyle,draws:window.mapDraws};
  });
  assert.ok(info.visible&&info.roots===5000);
  if(info.kind==='canvas')assert.ok(info.ink>0);
  return info;
}

export async function run({page:p,open,rpc,out,report}){
  await p.emulateMedia({reducedMotion:'reduce'});
  await open(()=>{
    localStorage.setItem('jav.minimap','1');
    localStorage.setItem('jav.camera.qa.page-1',JSON.stringify({zoom:1,x:64,y:64}));
    window.mapDraws=0;
    const draw=CanvasRenderingContext2D.prototype.fillRect;
    CanvasRenderingContext2D.prototype.fillRect=function(...args){
      if(this.canvas.closest('[aria-label="Minimapa"]'))window.mapDraws++;
      return draw.apply(this,args);
    };
  });
  const target=p.locator(map);
  const camera=()=>p.locator('[data-jav-world]').evaluate(w=>{
    const m=new DOMMatrix(w.style.transform);
    return {x:m.e,y:m.f,zoom:m.a,width:w.parentElement.clientWidth,height:w.parentElement.clientHeight};
  });
  const first=report.first=await readMap(p);
  assert.equal(first.kind,'canvas');
  assert.deepEqual([first.width,first.height],first.css.map(x=>Math.round(x*report.dpr)));
  await target.screenshot({path:out+'/map-'+report.dpr+'.png'});
  await p.mouse.move(700,400);
  await p.mouse.wheel(650,300);
  await p.waitForFunction(()=>new DOMMatrix(document.querySelector('[data-jav-world]').style.transform).e===-586);
  await p.evaluate(()=>document.querySelector('[data-jav-tool]').dispatchEvent(new WheelEvent('wheel',
    {deltaY:-80,ctrlKey:true,bubbles:true,cancelable:true,clientX:700,clientY:400})));
  await p.waitForFunction(()=>new DOMMatrix(document.querySelector('[data-jav-world]').style.transform).a!==1);
  // Alejar la cámara y pulsar en el margen, fuera de la textura de raíces.
  await p.mouse.wheel(-10000,0);
  await p.waitForFunction(()=>new DOMMatrix(document.querySelector('[data-jav-world]').style.transform).e>8000);
  const pre=await camera();
  const view={x:-pre.x/pre.zoom,y:-pre.y/pre.zoom,w:pre.width/pre.zoom,h:pre.height/pre.zoom};
  const r=await target.boundingBox();
  const click={x:Math.round(r.x+20),y:Math.round(r.y+47)};
  const px=Math.max(40,view.w*.077),py=Math.max(40,view.h*.083);
  const x=view.x-px+(click.x-r.x)/r.width*(5180-view.x+2*px);
  const y=-py+(click.y-r.y)/r.height*(54980+2*py);
  assert.ok(x<0&&view.y>0&&view.y+view.h<54980);
  await p.mouse.click(click.x,click.y);
  const post=await camera();
  const error=Math.hypot(post.x+x*pre.zoom-pre.width/2,post.y+y*pre.zoom-pre.height/2);
  report.navigation={pre,post,click,error};
  assert.ok(error<1&&post.zoom===pre.zoom);
  assert.equal((await readMap(p)).draws,first.draws);
  await p.locator('[data-jav-theme-toggle]').first().click();
  await p.waitForFunction(n=>window.mapDraws>n,first.draws);
  const other=report.other=await readMap(p);
  assert.notEqual(other.color,first.color);
  await target.screenshot({path:out+'/other-'+report.dpr+'.png'});
  await rpc('batch',{ops:[{op:'update',id:'f4999',props:{x:12000}}]});
  await p.waitForFunction(n=>window.mapDraws>n,other.draws);
  const edited=report.edited=await readMap(p);
  assert.notEqual(edited.ink,other.ink);
  assert.equal((await rpc('undo')).undone,true);
  await p.waitForFunction(n=>window.mapDraws>n,edited.draws);
  assert.equal((await readMap(p)).ink,other.ink);
  await p.locator('[aria-label="Ocultar minimapa"]').press('Enter');
  await target.waitFor({state:'detached'});
  await p.locator('[aria-label="Mostrar minimapa"]').press('Enter');
  await target.waitFor();
  await p.setViewportSize({width:880,height:900});
  await target.waitFor({state:'hidden'});
  await p.setViewportSize({width:1440,height:900});
  await target.waitFor();
  assert.equal((await readMap(p)).ink,other.ink);
  await target.locator('canvas').evaluate(c=>c.dispatchEvent(new Event('contextlost')));
  await target.locator('rect').first().waitFor({state:'attached'});
  const fallback=await readMap(p);
  assert.equal(fallback.kind,'svg');
  await target.screenshot({path:out+'/svg-'+report.dpr+'.png'});
  await target.click();
  assert.notDeepEqual(await camera(),post);
  return {fallback};
}
