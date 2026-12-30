/** Ejecutar en Node desde cada copia, con --base solo para 0e8d2310.
 * React DOM real sobre un árbol XML en memoria. Cajas, rAF y eventos sintéticos, sin layout ni pintura. */
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { DOMImplementation } from '@xmldom/xmldom';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import Overlay from '../../../src/editor/features/teams/TeamPresenceOverlay.tsx';
import { useEditor } from '../../../src/editor/state/store.ts';
import { setPreferences } from '../../../src/editor/state/editorPreferences.ts';
import { mountRequest, subscribeMount } from '../../../src/editor/lib/canvasMount.ts';

const base = process.argv.includes('--base');
const doc = new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml','html',null);
const prototype = Object.getPrototypeOf(doc.documentElement);
Object.assign(prototype, { addEventListener() {}, removeEventListener() {} });
Object.defineProperty(prototype, 'style', { get() { return this.css ??= { setProperty(k,v) { this[k] = v; } }; } });
const host = doc.createElement('div');
doc.documentElement.appendChild(host);
const queue = new Map();
let version = 0, seq = 0, observers = 0, disposed = 0, dy = 0;
const world = Object.assign(new globalThis.EventTarget(), {
  isConnected:true, children:[], hasAttribute:k => k==='data-jav-world',
  querySelector:q => nodes.get(q.split('"')[1]) ?? null,
});
// El EventTarget de Node requiere la opción capture explícita al quitar oyentes con captura.
class Viewport extends globalThis.EventTarget {
  removeEventListener(type,fn,options) { super.removeEventListener(type,fn,options===true?{capture:true}:options); }
}
const viewport = Object.assign(new Viewport(), {
  querySelector:()=>world, getBoundingClientRect:()=>({left:0,top:0,width:1200,height:720}),
});
const nodes = new Map(Array.from({length:5},(_,i) => ['f'+i, {
  closest(){return this;}, hasAttribute:k => k==='data-jav-id',
  offsetWidth:200, offsetHeight:300,
  getBoundingClientRect:()=>({left:32+i*228,top:120-dy,width:200,height:300}),
}]));
const win = Object.assign(new globalThis.EventTarget(), {
  HTMLIFrameElement:class {}, matchMedia:()=>new globalThis.EventTarget(), document:doc,
});
Object.assign(doc,{addEventListener(){},removeEventListener(){},defaultView:win,fonts:new globalThis.EventTarget(),querySelector:()=>world});
Object.assign(globalThis, {
  window:win, document:doc, CSS:{escape:String}, getComputedStyle:()=>({transform:'none'}),
  requestAnimationFrame:fn=>{queue.set(++seq,fn);return seq;}, cancelAnimationFrame:id=>queue.delete(id),
  ResizeObserver:class {constructor(){observers++;} observe(){} disconnect(){}},
  MutationObserver:class {
    current=version;
    observe(){}
    takeRecords(){const changed=this.current!==version; this.current=version; return changed?[{type:'childList'}]:[];}
    disconnect(){disposed++;}
  },
});
const frame = () => { const pending=[...queue.values()]; queue.clear(); for(const fn of pending)fn(performance.now()); };
const elements = tag => Array.from(host.getElementsByTagName(tag));
const label = () => elements('div').find(n=>n.getAttribute('data-agent-frame')==='f0');
const outline = () => elements('polygon').find(n=>n.getAttribute('data-agent-outline')==='f0');
const root = createRoot(host);
function project(count,phase='start',expiresAt) {
  const ids = [...nodes.keys()].slice(0,count);
  const entry = {agent:'Nova',frameIds:ids,frameId:'f0',nodeIds:ids,reading:phase==='start',at:Date.now(),expiresAt,
    docId:'d',pageId:'p',action:phase==='start'?'Leyendo':'Lectura completada',scan:{id:'read',phase,method:'getNodes'}};
  flushSync(()=>useEditor.setState({presence:{nova:entry}}));
}
useEditor.setState({docId:'d',pageId:'p',connected:true,camera:{zoom:1,x:0,y:0}});
let publications=0,gaps=0;
const off=subscribeMount(()=>{publications++;if(!mountRequest().ids.has('f0'))gaps++;});
try {
  project(1);
  flushSync(()=>root.render(createElement(Overlay,{viewportRef:{current:viewport},roots:[]})));
  frame();
  const first=label(), polygon=outline();
  assert.ok(first);
  if(!base) assert.ok(polygon);
  for(let i=1;i<24;i++){
    const n=i%2?5:1;
    project(n);
    assert.ok(label()===first);
    frame();
    assert.ok(label()===first);
    assert.equal(elements('div').filter(n=>n.hasAttribute('data-agent-frame')).length,n);
    if(!base)assert.ok(outline()===polygon);
  }
  off();
  const results = {base,updates:24,publications,gaps,observers,labelTop:first.style.top,retainedLabel:true};
  if (base) {
    assert.equal(gaps,23);
    assert.equal(observers,24);
  } else {
    assert.equal(observers,1);
    assert.equal(gaps,0);
    assert.equal(elements('animate').length,5);
    flushSync(()=>setPreferences({motion:'reduce'}));
    assert.equal(elements('animate').length,0);
    dy=20;
    world.dispatchEvent(new globalThis.Event('scroll'));
    frame();
    assert.equal(outline().getAttribute('points').split(' ')[0],'32,100');
    project(5,'done');
    frame();
    assert.ok(outline()===polygon && !polygon.hasAttribute('data-agent-scan'));
    if(process.argv.includes('--disjoint')){
      project(1);
      frame();
      const entry=useEditor.getState().presence.nova;
      flushSync(()=>useEditor.setState({presence:{nova:{...entry,frameId:'f4',frameIds:['f4'],nodeIds:['f4']}}}));
      assert.deepEqual(elements('polygon').map(n=>n.getAttribute('data-agent-outline')),['f4']);
      assert.equal(queue.size,0);
      results.disjointBeforeNextFrame=true;
    }
    flushSync(()=>useEditor.setState({connected:false}));
    assert.equal(label(),undefined);
    assert.equal(mountRequest().ids.size,0);
    assert.equal(queue.size,0);
    assert.ok(disposed>0);
    flushSync(()=>useEditor.setState({connected:true,presence:{}}));
    const delayed=nodes.get('f0');
    nodes.set('f0',null); version++;
    project(1);
    frame();
    await wait(130);
    frame();
    assert.match(host.textContent,/Sin ubicación/);
    nodes.set('f0',delayed); version++;
    doc.fonts.dispatchEvent(new globalThis.Event('loadingdone'));
    frame();
    assert.ok(outline());
    assert.doesNotMatch(host.textContent,/Sin ubicación/);
    project(1,'done',Date.now()+50);
    await wait(100);
    assert.equal(label(),undefined);
    assert.equal(mountRequest().ids.size,0);
    Object.assign(results,{retainedOutline:true,reduce:true,scroll:true,end:true,disconnect:true,recovered:true,expired:true});
  }
  console.log(JSON.stringify(results));
} finally { off();root.unmount(); }
