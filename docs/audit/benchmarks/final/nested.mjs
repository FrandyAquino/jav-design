/* global document, window */
import {blankDocument} from '../../../../src/core/library/starter.ts';
import {install,names} from './team.mjs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

export function fixture(){
  const doc=blankDocument('Recorte y desplazamiento');
  doc.pages[0].children=[{id:'f0',type:'frame',width:420,height:300,overflow:'scroll-y',fill:'#ffffff',children:[
    ...names.map((_,i)=>({type:'frame',id:'qa'+i,width:60,height:100,x:14+i*80,y:90,fill:'#296ac2',rotation:27,
      children:[{type:'text',id:'txt'+i,x:4,y:8,fontSize:14,text:'Título '+i,color:'#ffffff'}]})),
    {type:'rect',id:'foot',width:300,height:40,x:15,y:510,fill:'#53789c'},
  ]}];
  return doc;
}
export async function run({page,open,rpc,out,report}){
  const png=async()=>createHash('sha256').update((await rpc('screenshot',{id:'f0',scale:1})).data,'base64').digest('hex');
  const camera=process.argv[7]==='auto'?'':`;localStorage.setItem('jav.camera.qa.page-1',JSON.stringify({zoom:1,x:48,y:92}))`;
  await open('('+install.toString()+')('+JSON.stringify(names)+')'+camera);
  await page.waitForFunction(()=>window.qaTeam?.ready());
  const original=await png();
  await page.evaluate(()=>window.qaTeam.update({mode:'read'}));
  await page.waitForFunction(()=>document.querySelectorAll('[data-agent-scan]').length===5);
  report.equal=original===await png();
  async function check(){
    return page.evaluate(()=>{
      const root=document.querySelector('[data-jav-id="f0"]'),rect=root.getBoundingClientRect();
      const viewport=document.querySelector('[data-team-presence] svg').getBoundingClientRect();
      const marks=[...document.querySelectorAll('[data-agent-outline]')];
      const points=marks.map(m=>m.getAttribute('points').split(' ').map(pair=>{
        const [x,y]=pair.split(',').map(Number);
        return [x+viewport.x,y+viewport.y];
      }));
      return {width:viewport.width,height:viewport.height,scroll:root.scrollTop,marks:marks.length,top:marks.length?Math.min(...points.flat().map(p=>p[1])):null,
        clipped:marks.length>0&&points.flat().every(([x,y])=>x>=rect.left-1&&x<=rect.right+1&&y>=rect.top-1&&y<=rect.bottom+1&&
          x>=viewport.left-1&&x<=viewport.right+1&&y>=viewport.top-1&&y<=viewport.bottom+1),
        rotated:points.some(p=>p.some(([x,y],i)=>Math.abs(x-p[(i+1)%p.length][0])>1&&Math.abs(y-p[(i+1)%p.length][1])>1)),
        visible:document.querySelectorAll('[data-presence-label="outside"]').length};
    });
  }
  const transform=()=>page.locator('[data-jav-world]').evaluate(el=>el.style.transform);
  report.camera=await transform();
  report.start=await check();
  if(!report.start.height){
    await page.screenshot({path:out+'/nested-start-'+report.dpr+'.png'});
    await page.waitForTimeout(220);
    report.startAfterShot=await check();
  }
  await page.evaluate(()=>{document.querySelector('[data-jav-id="f0"]').scrollTop=140;});
  await page.waitForTimeout(200);
  report.scrolled=await check();
  await page.setViewportSize({width:960,height:600});
  await page.waitForTimeout(300);
  report.small=await check();
  await page.screenshot({path:out+'/nested-'+report.dpr+'.png'});
  await page.waitForTimeout(200);
  report.smallAfterShot=await check();
  await page.setViewportSize({width:1440,height:900});
  await page.evaluate(()=>{document.querySelector('[data-jav-id="f0"]').scrollTop=0;window.qaTeam.update({mode:'scope',offset:1,round:2});});
  await page.waitForTimeout(500);
  report.restored=await check();
  await page.screenshot({path:out+'/restored-'+report.dpr+'.png'});
  await page.waitForFunction(()=>document.querySelectorAll('[data-agent-outline]').length===5);
  report.afterScreenshot=await check();
  report.assignments=await page.locator('[data-agent-frame]').evaluateAll(list=>Object.fromEntries(list.map(n=>[n.dataset.agentFrame,n.textContent])));
  await page.evaluate(()=>window.qaTeam.update({phase:'stopped'}));
  await page.waitForFunction(()=>!document.querySelector('[data-agent-outline]'));
  await rpc('batch',{agent:'Confirmado',ops:names.map((_,i)=>({op:'update',id:'qa'+i,props:{fill:'#4788ce'}}))});
  await page.waitForSelector('.jav-flash',{state:'attached'});
  await page.waitForTimeout(100);
  report.flashes=await page.locator('.jav-flash').count();
  await page.waitForSelector('.jav-flash',{state:'detached'});
  assert.ok(names.every((name,i)=>report.assignments['qa'+((i+1)%5)]?.includes(name)));
  const origin=report.startAfterShot??report.start;
  assert.ok(origin.marks===5&&origin.rotated&&report.scrolled.scroll===140&&report.scrolled.top<origin.top);
  assert.ok(report.equal&&report.flashes===1&&report.scrolled.clipped&&report.smallAfterShot.clipped&&report.smallAfterShot.width<origin.width);
  return {complete:true};
}
