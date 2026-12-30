import { cloneDocumentData } from "../model/clone.ts";
import { prototypeFrames, prototypeHotspots } from "../model/prototype.ts";
import { walk } from "../model/tree.ts";
import type { JavDocument } from "../model/types.ts";
import type { IconResolver } from "../render/iconSets.ts";
import { escapeHtml, htmlDocument, prototypeFrameHtml } from "./exportHtml.ts";

/** Explicit export; the static HTML exporter is unchanged. Only declarative links enter the runtime. */
export function exportPrototypeHtml(input: JavDocument, startId?: string, icons?: IconResolver): { html: string; warnings: string[] } {
  const doc = cloneDocumentData(input);
  for (const page of doc.pages) walk(page.children, (n) => { delete n.href; delete n.speakerNotes; });
  const frames = prototypeFrames(doc);
  const statesWarning = "Los estados hover, pressed y focus de componentes solo se reproducen al reproducir el prototipo en el editor; este HTML conserva la variante base y los enlaces.";
  const start = startId ?? frames[0]?.id;
  if (!start || !frames.some((n) => n.id === start)) throw new Error("Prototipo: elige un frame raíz visible");
  const heads = new Set<string>();
  const templates = frames.map((n) => {
    const rendered = prototypeFrameHtml(doc, n, icons); heads.add(rendered.head);
    return `<template data-frame="${escapeHtml(n.id)}">${rendered.body}</template>`;
  }).join("\n");
  const data = JSON.stringify({ start, frames: frames.map((n) => ({ id: n.id, width: typeof n.width === "number" ? n.width : 800, height: typeof n.height === "number" ? n.height : 600,
    hotspots: prototypeHotspots(doc, n.id).map((h) => ({ id: h.id, links: h.prototype })) })) }).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  const body = `<nav aria-label="Prototipo"><button id="back">Volver</button><button id="restart">Reiniciar</button><button id="fullscreen">Pantalla completa</button><span role="status" id="notice">Fuentes, imágenes e iconos externos pueden requerir red. ${statesWarning}</span></nav><main id="stage" aria-label="Prototipo interactivo"></main>${templates}<script type="application/json" id="prototype-data">${data}</script><script>${PROTOTYPE_RUNTIME}</script>`;
  const css = `<style>nav{position:fixed;inset:0 0 auto;z-index:10;display:flex;gap:12px;padding:12px;background:#222;color:white}button{font:inherit;cursor:pointer}#stage{position:fixed;inset:60px 0 0;background:#171717}.prototype-layer{position:absolute;inset:0;display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);place-items:center;overflow:hidden}.prototype-layer.overlay{background:#0009}.prototype-frame{position:relative;flex:none;transform-origin:center}[data-prototype-click]{cursor:pointer}[data-prototype-click]:focus-visible{outline:3px solid #38bdf8}</style>`;
  const html = htmlDocument(`${doc.name} · Prototipo`, [...heads, css].join("\n"), "#171717", "", body);
  return { html, warnings: [statesWarning, "Las fuentes, imágenes o iconos externos del documento pueden requerir red; la navegación funciona sin el servidor Jav."] };
}

/** Trusted local runtime, never assembled from document code. Every state change cancels old callbacks. */
export const PROTOTYPE_RUNTIME = String.raw`(()=>{
const data=JSON.parse(document.getElementById('prototype-data').textContent),stage=document.getElementById('stage'),notice=document.getElementById('notice');
const frames=new Map(data.frames.map(f=>[f.id,f])),templates=new Map(Array.from(document.querySelectorAll('template[data-frame]')).map(t=>[t.dataset.frame,t]));
let base=data.start,overlays=[],history=[],timers=[],observers=[],epoch=0;
const cancel=()=>{epoch++;timers.forEach(clearTimeout);timers=[];observers.forEach(o=>o.disconnect());observers=[];};
function act(l){if(l.action==='back'){const p=history.pop();if(!p)return;base=p.base;overlays=p.overlays;}
else{if(!frames.has(l.targetId)||(l.action==='overlay'&&overlays.length>=16))return;history.push({base,overlays:overlays.slice()});history=history.slice(-100);if(l.action==='navigate'){base=l.targetId;overlays=[];}else overlays.push(l.targetId);}render();}
function render(){cancel();stage.replaceChildren();const ids=[base,...overlays];ids.forEach((id,index)=>{const f=frames.get(id),layer=document.createElement('div'),box=document.createElement('div');layer.className='prototype-layer'+(index?' overlay':'');box.className='prototype-frame';box.style.width=f.width+'px';box.style.height=f.height+'px';box.append(templates.get(id).content.cloneNode(true));layer.append(box);stage.append(layer);const active=index===ids.length-1;layer.inert=!active;
const painted=box.firstElementChild;function measure(){if(painted){box.style.width=Math.max(1,painted.offsetWidth)+'px';box.style.height=Math.max(1,painted.offsetHeight)+'px';}fit();}function fit(){box.style.transform='scale('+Math.min(stage.clientWidth/parseFloat(box.style.width),stage.clientHeight/parseFloat(box.style.height),1)+')';}measure();if(painted){const token=epoch,o=new ResizeObserver(()=>{if(epoch===token)measure();});o.observe(painted);observers.push(o);}
if(!active)return;const links=new Map(f.hotspots.map(h=>[h.id,h.links]));
const hit=(target,trigger)=>{let el=target instanceof Element?target:null;while(el&&box.contains(el)){const l=(links.get(el.getAttribute('data-jav-id'))||[]).find(l=>l.trigger===trigger);if(l)return {el,l};el=el.parentElement;}return null;};
box.addEventListener('click',e=>{e.preventDefault();const h=hit(e.target,'click');if(h)act(h.l);});
box.addEventListener('pointerover',e=>{const h=hit(e.target,'hover');if(h&&!(e.relatedTarget instanceof Node&&h.el.contains(e.relatedTarget)))act(h.l);});
box.addEventListener('keydown',e=>{if(e.key!=='Enter'&&e.key!==' ')return;const h=hit(e.target,'click');if(h){e.preventDefault();act(h.l);}});
for(const h of f.hotspots){const el=Array.from(box.querySelectorAll('[data-jav-id]')).find(el=>el.getAttribute('data-jav-id')===h.id);if(el&&h.links.some(l=>l.trigger==='click')){el.tabIndex=0;el.setAttribute('role','button');el.setAttribute('aria-label',el.textContent.trim()||'Activar enlace');el.setAttribute('data-prototype-click','');}const l=h.links.find(l=>l.trigger==='afterDelay');if(l){const token=epoch;timers.push(setTimeout(()=>{if(epoch===token)act(l);},l.delayMs));}}
box.querySelector('[data-prototype-click]')?.focus({preventScroll:true});
});window.lucide?.createIcons();}
document.getElementById('back').onclick=()=>act({action:'back'});document.getElementById('restart').onclick=()=>{base=data.start;overlays=[];history=[];render();};
document.getElementById('fullscreen').onclick=()=>{if(document.fullscreenElement)document.exitFullscreen();else (()=>{try{document.documentElement.requestFullscreen().catch(()=>{notice.textContent='Pantalla completa no disponible; puedes reintentar.';});}catch{notice.textContent='Pantalla completa no disponible; puedes reintentar.';}})();};
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!document.fullscreenElement&&overlays.length){e.preventDefault();act({action:'back'});}});window.addEventListener('resize',()=>{for(const box of stage.querySelectorAll('.prototype-frame')){box.style.transform='scale('+Math.min(stage.clientWidth/parseFloat(box.style.width),stage.clientHeight/parseFloat(box.style.height),1)+')';}});window.addEventListener('pagehide',cancel);render();})();`;
