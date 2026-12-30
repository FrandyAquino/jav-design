/* global document,window */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {install,names} from './team.mjs';

// El paquete opcional se sirve solo en esta página. Nunca se incorpora al editor compilado.
export async function run({page,open,report,base}){
  const body=await readFile(process.env.JAV_READER_MODULE);
  report.digest=createHash('sha256').update(body).digest('hex');
  await page.route(base+'/qa-reader.mjs',route=>route.fulfill({contentType:'text/javascript',body}));
  await open('('+install.toString()+')('+JSON.stringify(names)+')');
  await page.waitForFunction(()=>window.qaTeam?.ready());
  await page.getByRole('tab',{name:'Agente',exact:true}).click();
  await page.evaluate(()=>window.qaTeam.update({phase:'working'}));
  const card=page.locator('[data-team-id="qa-team"]');
  await card.waitFor();
  const details=card.getByRole('button',{name:/^Detalles/});
  await details.focus();
  await page.evaluate(async()=>{
    const {virtual}=await import('/qa-reader.mjs');
    window.reader=virtual;
    await virtual.start({container:window.qaTeam.card()});
    await virtual.clearSpokenPhraseLog();
  });
  const read=async phase=>{
    await page.evaluate(phase=>window.qaTeam.update({phase}),phase);
    await page.waitForTimeout(220);
    return page.evaluate(async()=>{
      const phrases=await window.reader.spokenPhraseLog();
      await window.reader.clearSpokenPhraseLog();
      return phrases;
    });
  };
  report.review=await read('reviewing');
  report.same=await read('reviewing');
  report.focus=await details.evaluate(el=>document.activeElement===el);
  report.approved=await read('completed');
  report.traversal=await page.evaluate(async()=>{
    const reader=window.reader;
    for(let i=0;i<35;i++){
      await reader.next();
      if(reader.activeNode===window.qaTeam.card()||reader.activeNode===null)break;
    }
    const phrases=await reader.spokenPhraseLog();
    await reader.stop();
    return phrases;
  });
  report.accessibility=await card.ariaSnapshot();
  assert.ok(report.focus);
  assert.equal(report.same.length,0);
  assert.ok(report.review.join(' ').includes('Revisando')&&report.approved.join(' ').includes('Completado'));
  assert.match(report.traversal.join(' '),/Aprobadas.*5/i);
  return {reader:'@guidepup/virtual-screen-reader 0.36.0',complete:true};
}
