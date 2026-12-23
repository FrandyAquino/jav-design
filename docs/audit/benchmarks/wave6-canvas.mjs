/** Node con React de producción. Copiar a la raíz de una copia desechable. No crea ventanas. */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { validateDocument } from "./src/core/model/schema.ts";
import { blankDocument } from "./src/core/library/starter.ts";
import { cullGeometry, modelPaintBounds, mountedRoots, nodesById, viewBox, INNER_MARGIN, OUTER_MARGIN } from "./src/editor/features/canvas/cullModel.ts";
import { useEditor } from "./src/editor/state/store.ts";
const hooks = registerHooks({load(url,context,next) {
  if(url.endsWith(".css")) return {source:"export default {}",format:"module",shortCircuit:true};
  return next(url,context);
}});
const {NodeView}=await import("./src/editor/features/canvas/NodeView.tsx");
const variant = process.argv[2];
assert.ok(["base","candidate"].includes(variant));
assert.equal(process.env.NODE_ENV,"production");
const repetitions = Number(process.argv[3] ?? 20);
const stats = times => {
  const sorted=times.toSorted((a,b)=>a-b);
  return {n:times.length,p50:sorted[Math.ceil(times.length/2)-1],...(times.length>=20?{p95:sorted[Math.ceil(times.length*.95)-1]}:{}),max:sorted.at(-1),samples:times};
};
function fixture(kind) {
  const doc=blankDocument("Escala");
  if(kind==="scale") {
    doc.pages[0].children=Array.from({length:5000},(_,i)=>({type:"frame",id:"f"+i,name:"Tarjeta "+i,x:(i%20)*260,y:Math.floor(i/20)*220,width:240,height:200,clip:true,fill:"#f0f0f0",children:Array.from({length:9},(_,j)=>({type:"text",id:"t"+i+"-"+j,x:8,y:4+j*20,text:"Fila "+j,fontSize:14,color:"#123456"}))}));
  } else {
    const grouped=kind==="sections";
    const leaf=i=>({id:"leaf-"+i,type:"rect",x:i%10*100,y:Math.floor((grouped?i%100:i)/10)*40,width:90,height:30,fill:"#123456"});
    const children=grouped?Array.from({length:100},(_,row)=>({id:"section-"+row,type:"frame",x:0,y:row*400,width:1000,height:400,clip:true,...(row===1?{layout:"horizontal"}:row===2?{layout:"vertical"}:row===3?{rotation:15}:row===4?{backdropBlur:2}:row===5?{overflow:"scroll-y"}:{}),children:Array.from({length:100},(_,i)=>leaf(row*100+i))})):Array.from({length:10000},(_,i)=>leaf(i));
    doc.pages[0].children=[{id:"giant",type:"frame",width:1000,height:40000,clip:true,children}];
  }
  return validateDocument(doc);
}
function measure(kind, zoom) {
  const query=[], build=[], cpu=[], samples=[];
  for(let run=-1;run<repetitions;run++){
    const doc=fixture(kind), roots=doc.pages[0].children;
    Object.assign(useEditor.getInitialState(),{doc,docId:"qa",pageId:doc.pages[0].id});
    const w=1000,h=710;
    const camera={zoom,x:(w-5180*zoom)/2,y:(h-(kind==="scale"?54980:40000)*zoom)/2};
    const start=performance.now();
    const geometry=cullGeometry({doc,roots,byId:nodesById(doc),cache:new Map(),settled:true,modelBounds:modelPaintBounds});
    const mounted=mountedRoots({roots,...geometry,pinned:new Set(),inner:viewBox(camera,w,h,INNER_MARGIN),outer:viewBox(camera,w,h,OUTER_MARGIN),regions:[],previous:new Set()});
    const selected=performance.now();
    const before=process.cpuUsage();
    const markup=renderToStaticMarkup(createElement(Fragment,null,roots.map(node=>mounted.has(node.id)
      ?createElement(NodeView,{key:node.id,node,parentLayout:"root",codeSurface:true,overview:variant==="candidate" && zoom<=0.1}):null)));
    const elapsed=performance.now()-selected, usage=process.cpuUsage(before);
    const counts={roots:mounted.size,designNodes:markup.match(/data-jav-id=/g)?.length??0,elements:markup.match(/<(?:div|svg|path|span)\b/g)?.length??0,textRows:markup.match(/Fila [0-8]/g)?.length??0,bytes:Buffer.byteLength(markup)};
    if(kind==="scale")assert.equal(counts.textRows,9*counts.roots);
    if(zoom<1 && variant==="candidate"){
      const original=kind==="scale"?counts.roots*10:kind==="sections"?10101:10001;
      assert.ok(counts.elements<=original/2);
      if(kind!=="scale")assert.equal((markup.match(/Z/g)??[]).length + counts.designNodes-(kind==="sections"?101:1),10000);
    }
    if(zoom===1 || variant==="base")assert.equal(counts.designNodes,kind==="scale"?counts.roots*10:kind==="sections"?10101:10001);
    if(run>=0){query.push(selected-start);build.push(elapsed);cpu.push((usage.system+usage.user)/1000);samples.push(counts);}
  }
  assert.ok(samples.every(s=>JSON.stringify(s)===JSON.stringify(samples[0])));
  return {kind,zoom,counts:samples[0],queryMs:stats(query),ssrMs:stats(build),cpuMs:stats(cpu)};
}
const cases=[["scale",.05],["scale",1],["flat",.05],["sections",.05]];
try {for(const [kind,z] of cases) console.log(JSON.stringify({variant,...measure(kind,z)}));}
finally {hooks.deregister();}
