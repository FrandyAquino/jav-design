/* global localStorage,document */
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {pixels} from './overview.mjs';
export {fixture} from './scale.mjs';

// Firefox puede añadir metadatos distintos al codificar píxeles idénticos.
export async function run({page,base,makePage,rpc,out,report,save}){
  await page.close();
  const target='f1860';
  report.images=[];
  for(const compact of [false,true]){
    const p=await makePage(base);
    try {
      await p.addInitScript(enabled=>{
        localStorage.setItem('jav.overviewDetail',enabled?'on':'off');
        localStorage.setItem('jav.camera.qa.page-1',JSON.stringify({zoom:.05,x:230,y:-950}));
      },compact);
      await p.goto(base+'/?view=editor');
      await p.waitForSelector('[data-jav-id="f1860"]',{timeout:30000});
      await p.waitForTimeout(1100);
      assert.equal(await p.evaluate(()=>!!document.querySelector('[data-jav-id="f1860"] [data-jav-overview]')),compact);
      for(let i=0;i<3;i++){
        const {data}=await rpc('screenshot',{id:target,scale:1});
        const image=await p.evaluate(pixels,data);
        const bytes=Buffer.from(data,'base64');
        assert.ok(image.width===240&&image.height===200&&image.ink>0);
        report.images.push({compact,i,target,png:createHash('sha256').update(bytes).digest('hex'),...image});
        if(i===0)await writeFile(join(out,'root-'+compact+'.png'),bytes);
        await save();
        await p.waitForTimeout(350);
      }
    }finally{await p.close();}
  }
  assert.equal(new Set(report.images.map(s=>s.sha256)).size,1);
  return {equal:true};
}
