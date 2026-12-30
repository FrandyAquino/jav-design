/* global document, window, MutationObserver, requestAnimationFrame */
// Diagnóstico en páginas desechables. El banco de aceptación usa scale sin estos contadores.
import assert from 'node:assert/strict';
import {run as scale} from './scale.mjs';
export {fixture} from './scale.mjs';

function watchGesture() {
  const events = window.gestureEvents = [];
  const get = Map.prototype.get, has = Set.prototype.has;
  let pending;
  const observer = new MutationObserver(() => {
    if (!pending) return;
    Map.prototype.get = get;
    Set.prototype.has = has;
    const {row, start, world} = pending;
    pending = null;
    row.transformMs = performance.now() - start;
    row.transform = world.style.transform;
    row.mounted = world.childElementCount;
  });
  window.addEventListener('wheel', e => {
    if (!window.measure) return;
    const start = performance.now();
    const row = {deliveryMs:start-e.timeStamp, mapGets:0, setHas:0};
    events.push(row);
    const world = document.querySelector('[data-jav-world]');
    observer.observe(world, {attributes:true, attributeFilter:['style']});
    pending = {row, world, start};
    Map.prototype.get = function(key) { row.mapGets++; return get.call(this, key); };
    Set.prototype.has = function(key) { row.setHas++; return has.call(this, key); };
    requestAnimationFrame(() => { row.nextCallbackMs = performance.now() - start; });
  }, {capture:true, passive:true});
}

export async function run(args) {
  let last;
  const result = await scale({...args, makePage:async (...options) => {
    last = await args.makePage(...options);
    await last.addInitScript(watchGesture);
    return last;
  }});
  await last.waitForFunction(() => window.gestureEvents.at(-1)?.nextCallbackMs !== undefined);
  const events = await last.evaluate(() => window.gestureEvents);
  assert.equal(events.length,60);
  for (const [i,row] of events.entries()) {
    assert.equal(row.transform,`translate(64px, ${64-7*(i+1)}px) scale(1)`);
    assert.ok(row.mounted>0 && row.mapGets>0 && row.setHas>0);
  }
  return {...result,events};
}
