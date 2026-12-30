/* global DOMMatrix, WheelEvent, document, localStorage, requestAnimationFrame, window */
import {blankDocument} from '../../../../src/core/library/starter.ts';
import {pagesFixture} from '../../../../scripts/benchmark/pagesFixture.ts';
import {installGeometryProbe} from '../../../../scripts/benchmark/geometryReads.ts';

export function fixture(){
  const doc=blankDocument('Lazo');
  doc.pages[0].children=Array.from({length:400},(_,i)=>({id:'frame-'+i,type:'frame',name:'Frame '+i,x:i%26*190,y:Math.floor(i/26)*130,width:160,height:100,fill:'#f5f3ee',children:[
    {id:'title-'+i,type:'text',text:'Pantalla '+i,x:8,y:8,width:140,height:20,fontSize:14,color:'#222222'},
    ...Array.from({length:4},(_,j)=>({id:'cell-'+i+'-'+j,type:'rect',x:8+j*36,y:40,width:30,height:40,fill:'#8baacc'})),
  ]}));
  return doc;
}
// WebKit omite la línea de cabecera "Error" en la pila.
async function instrument(p,fn){
  const probe=installGeometryProbe.toString().replace(/\.slice\(2,\s*4\)/,'.slice(1,3)');
  if(!probe.includes('.slice(1,3)'))throw Error('Revisar formato de pila');
  await p.evaluate('void (window.stopProbe=('+probe+')())');
  await fn();
  await p.waitForTimeout(250);
  return p.evaluate(()=>{
    const {buckets,...counts}=window.stopProbe();
    const bySite={};
    for(const b of buckets){
      const row=bySite[b.caller]??={reads:0,repeated:0,changedOver1px:0};
      for(const key of Object.keys(row))row[key]+=b[key];
    }
    return {...counts,groups:buckets.length,bySite};
  });
}

export async function run({page,open,report,save,serve,makePage,rpc:selectionRpc,out}){
  await open(`(() => {
    const send=WebSocket.prototype.send;
    WebSocket.prototype.send=function(data){
      if(typeof data==='string'){
        const message=JSON.parse(data);
        if(message.type==='selection')window.published=message.ids;
      }
      return send.call(this,data);
    };
  })()`);
  const box=await page.evaluate(()=>{
    const roots=[...document.querySelector('[data-jav-world]').children].map(el=>el.getBoundingClientRect());
    return {x:Math.min(...roots.map(r=>r.left))-5,y:Math.min(...roots.map(r=>r.top))-30,
      right:Math.max(...roots.map(r=>r.right))+5,bottom:Math.max(...roots.map(r=>r.bottom))+5};
  });
  report.marquee=await instrument(page,async()=>{
    await page.mouse.move(box.x,box.y);
    await page.mouse.down();
    for(let i=1;i<=24;i++){
      await page.mouse.move(box.x+(box.right-box.x)*i/24,box.y+(box.bottom-box.y)*i/24);
      await page.waitForTimeout(8);
    }
    await page.mouse.up();
  });
  report.boxes=await page.locator('div[class*="border-[1.5px]"]').count();
  report.serverCount=(await selectionRpc('getState',{detail:'concise'})).selection.length;
  const selected=await page.evaluate(()=>window.published??[]);
  report.selected=selected.length;
  report.exact=new Set(selected).size===400&&fixture().pages[0].children.every(n=>selected.includes(n.id));
  await save();
  await page.close();
  const {base,rpc}=await serve(pagesFixture().doc);
  const p=await makePage(base);
  await p.addInitScript(()=>localStorage.setItem('jav.camera.qa.page-1',JSON.stringify({zoom:1.2,x:50,y:60})));
  await p.goto(base+'/?view=editor');
  await p.waitForSelector('[data-jav-type="text"]',{timeout:25000});
  await p.waitForTimeout(750);
  report.before=await p.evaluate(()=>{
    const boxes=[];
    for(let el=document.querySelector('[aria-label="Canvas de diseño"]');el;el=el.parentElement)
      boxes.push([el.nodeName,el.className,el.clientHeight]);
    return boxes;
  });
  const height=()=>p.evaluate(()=>document.querySelector('[aria-label="Canvas de diseño"]').clientHeight);
  if(!await height()){
    await p.screenshot({path:out+'/zero.png'});
    report.afterScreenshot=await height();
    await p.setViewportSize({width:1440,height:920});
    await p.waitForTimeout(800);
    report.afterResize=await height();
    if(!report.afterResize){
      await p.goto(base+'/?view=editor&repeat=1');
      await p.waitForSelector('[data-jav-type="text"]',{timeout:25000});
      await p.waitForTimeout(1500);
      report.afterReload=await height();
    }
  }
  await p.waitForFunction(()=>document.querySelector('[aria-label="Canvas de diseño"]')?.clientHeight>100,null,{timeout:5000});
  report.initial=await p.evaluate(()=>[document.querySelector('[data-jav-world]').style.transform,document.querySelector('[data-jav-type="text"]').getBoundingClientRect().toJSON()]);
  for(let i=0;i<45&&await p.evaluate(()=>new DOMMatrix(document.querySelector('[data-jav-world]').style.transform).a)<1.15;i++){
    await p.evaluate(()=>document.querySelector('[data-jav-world]').parentElement.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:700,clientY:440,deltaY:-80,ctrlKey:true})));
    await p.waitForTimeout(40);
  }
  await p.waitForTimeout(450);
  report.camera=await p.evaluate(()=>document.querySelector('[data-jav-world]').style.transform);
  report.target=await p.evaluate(()=>{
    const v=document.querySelector('[aria-label="Canvas de diseño"]').getBoundingClientRect();
    const list=[...document.querySelectorAll('[data-jav-world] [data-jav-type="text"][data-jav-id]')];
    const el=list.find(e=>{
      const b=e.getBoundingClientRect();
      return b.width>120&&b.left>v.left&&b.left<v.right-100&&b.top>v.top+50&&b.bottom<v.bottom&&
        e.contains(document.elementFromPoint(b.left+96,b.top+b.height/2));
    });
    return {viewport:v.toJSON(),count:list.length,first:list[0]?.getBoundingClientRect().toJSON(),id:el?.getAttribute('data-jav-id')};
  });
  const id=report.target.id;
  if(!id)throw Error('No se encontró texto visible');
  report.edits=0;
  report.text=await instrument(p,async()=>{
    for(let i=0;i<20;i++){
      const text=i%2?'Corto':'Texto sintético mucho más largo que antes para cambiar el número de líneas y el alto de toda la página.';
      await rpc('batch',{ops:[{op:'update',id,props:{text}}]});
      await p.waitForFunction(({id,text})=>document.querySelector('[data-jav-world] [data-jav-id="'+id+'"]')?.textContent===text,{id,text});
      await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))));
      report.edits++;
    }
  });
  return {complete:report.exact&&report.boxes===405&&report.edits===20};
}
