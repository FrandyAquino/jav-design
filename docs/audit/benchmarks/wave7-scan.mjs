/** Solo Node. Ejecutar desde el candidato con tsx, pasando como argumento la ruta de la base. */
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as candidate from '../../../src/editor/lib/canvasMount.ts';
import { receivePresence } from '../../../src/editor/services/agentPresence.ts';
import { framePresenceModel } from '../../../src/editor/features/teams/teamModel.ts';
import { PresenceMarks } from '../../../src/editor/features/teams/TeamPresenceOverlay.tsx';

assert.ok(process.argv[2], 'Falta la ruta de la base');
const base = await import(pathToFileURL(resolve(process.argv[2], 'src/editor/lib/canvasMount.ts')).href);
assert.ok(!base.retainCanvasIds, 'La referencia debe ser anterior al cambio de reservas');
const frames = Array.from({ length: 12 }, (_, i) => {
  const x = 32 + i%4 * 256, y = 76 + Math.floor(i/4)*252;
  return { id:'f'+i, points:[{x,y},{x:x+220,y},{x:x+220,y:y+180},{x,y:y+180}] };
});
const ids = frames.map(f=>f.id);
function stats(samples) {
  const sorted = samples.toSorted((a,b)=>a-b);
  return { n:samples.length, p50:sorted[Math.ceil(.5*samples.length)-1], p95:sorted[Math.ceil(.95*samples.length)-1],
    worst:sorted.at(-1), samples };
}

// Reproduce los dos ciclos de reserva. No monta React ni atribuye parpadeos al DOM.
async function replay(api) {
  let release = () => {}, publications = 0, gaps = 0;
  const retain = api.retainCanvasIds?.();
  const off = api.subscribeMount(() => {
    publications++;
    if (!api.mountRequest().ids.has('f0')) gaps++;
  });
  try {
    for (let i=0; i<24; i++) {
      const target = ids.slice(0, i%2 ? 5 : 1);
      if (retain) retain(target);
      else {
        release();
        const controller = new AbortController();
        release = () => controller.abort();
        await api.materialize({ids:target}, controller.signal);
      }
      assert.deepEqual([...api.mountRequest().ids], target);
    }
  } finally { off(); release(); retain?.([]); }
  assert.equal(api.mountRequest().ids.size, 0);
  return { publications, gaps };
}

const roots = frames.map(({points:[p]}) => ({r:{x:p.x,y:p.y,w:220,h:180}}));
const results = { node:process.version, reactMode:process.env.NODE_ENV, simulated:true, reservations:{}, projection:{} };
const pairs = [{name:'base',api:base,ms:[]},{name:'candidate',api:candidate,ms:[]}];
for (let i=-1; i<30; i++) {
  for (const row of i%2 ? pairs.toReversed() : pairs) {
    const start = performance.now();
    const counts = await replay(row.api);
    if (i>=0) row.ms.push(performance.now()-start);
    assert.equal(counts.gaps,row.name==='base'?23:0);
    results.reservations[row.name] = { ...counts, changes:24 };
  }
}
for (const row of pairs) results.reservations[row.name].ms = stats(row.ms);

// Coste del modelo y marcado del candidato a partir de un par inicio/fin, con cajas conocidas.
for (const n of [1,5,12]) {
  const geometry = {frames:frames.slice(0,n),width:1060,height:810,missing:[]};
  const ms = [];
  for (let i=-1; i<30; i++) {
    const target = ids.slice(0,n);
    const entry = {agent:'Nova', action:'Leyendo', frameIds:target, frameId:'f0', nodeIds:target,
      pageId:'p',docId:'d',reading:true,scan:{id:String(i),phase:'start',method:'getNodes'},expiresAt:5000};
    const start = performance.now();
    let current = receivePresence({},entry,100);
    const draw = () => renderToStaticMarkup(createElement(PresenceMarks, { geometry, roots, reduce:false, inset:24,
      visible:framePresenceModel([],{},current,{},'d','p',110) }));
    const active = draw();
    current = receivePresence(current,{...entry,action:'Lectura completada',scan:{...entry.scan,phase:'done'}},105);
    const done = draw();
    if (i>=0) ms.push(performance.now()-start);
    assert.equal(active.match(/data-agent-scan=/g)?.length,n);
    assert.equal(active.match(/data-presence-label="outside"/g)?.length,n);
    assert.equal(done.match(/data-agent-frame=/g)?.length,n);
    assert.doesNotMatch(done,/animate|data-agent-scan/);
    assert.deepEqual(framePresenceModel([],{},current,{},'d','p',1605),[]);
  }
  results.projection[n] = stats(ms);
}
console.log(JSON.stringify(results,null,2));
