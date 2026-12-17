import { useLayoutEffect, useMemo, useState, type RefObject } from 'react';
import { walk } from '../../../core/model/tree.ts';
import { pageRoots } from '../../lib/doc.ts';
import { nodeEl } from '../../lib/dom.ts';
import { useEditor } from '../../state/store.ts';
import { observeCanvas } from '../canvas/observeCanvas.ts';

interface Label {id:string;text:string;x:number;y:number}
interface Measure {id:string;w:number;h:number;x:number;y:number;css:string}

/** Solo mide capas montadas: las anotaciones fuera del viewport no necesitan forzar el renderer. */
export default function DevOverlay({viewportRef}:{viewportRef:RefObject<HTMLDivElement|null>}) {
  const doc=useEditor(s=>s.doc),pageId=useEditor(s=>s.pageId),camera=useEditor(s=>s.camera);
  const patches=useEditor(s=>s.patches), hover=useEditor(s=>s.hover), selection=useEditor(s=>s.selection);
  const [labels,setLabels]=useState<Label[]>([]),[measure,setMeasure]=useState<Measure|null>(null);
  const annotated=useMemo(()=>{
    const list:{id:string;text:string}[]=[];
    walk(pageRoots(doc,pageId),node=>{if(node.devAnnotation||node.devReady)list.push({id:node.id,text:[node.devReady?'✓ Listo para dev':'',node.devAnnotation].filter(Boolean).join(' · ')});});
    return list;
  },[doc,pageId]);
  // Con una capa fijada, sus medidas están en el panel Dev (Pen ha4WG · Estado 13): la ficha flotante es del hover.
  const id=selection.length?null:hover;
  useLayoutEffect(()=>{
    const viewport=viewportRef.current;if(!viewport)return;
    const read=()=>{
      const outer=viewport.getBoundingClientRect();
      setLabels(camera.zoom<0.5?[]:annotated.flatMap(a=>{
        const el=nodeEl(a.id);if(!el)return[];
        const rect=el.getBoundingClientRect();
        if(!rect.width||!rect.height||rect.right<outer.left||rect.left>outer.right||rect.bottom<outer.top||rect.top>outer.bottom)return[];
        return [{...a,x:Math.max(4,Math.min(outer.width-244,rect.left-outer.left)),y:Math.max(4,rect.top-outer.top-30)}];
      }));
      const el=id?nodeEl(id):null;
      if(!el){setMeasure(null);return;}
      const style=getComputedStyle(el);
      setMeasure({id:id!,w:el.offsetWidth,h:el.offsetHeight,x:el.offsetLeft,y:el.offsetTop,css:['display','gap','padding','font-family','font-size','color','background-color','border-radius'].map(key=>`${key}: ${style.getPropertyValue(key)};`).join('\n')});
    };
    return observeCanvas(viewport,read);
  },[viewportRef,annotated,camera,id,patches]);
  return <div className="pointer-events-none absolute inset-0 z-20" data-jav-dev-overlay="">
    {labels.map(l=><div key={l.id} data-jav-dev-annotation={l.id} className="absolute max-w-60 truncate rounded border border-accent/50 bg-panel px-2 py-1 text-[11px] text-fg shadow" style={{left:l.x,top:l.y}}>{l.text}</div>)}
    {measure && <div className="absolute bottom-8 left-4 max-w-[min(320px,90%)] rounded-lg border border-line bg-panel p-3 text-[11px] text-fg shadow-lg" data-jav-dev-measure="">
      <p className="font-semibold">{measure.w} × {measure.h} px</p>
      <p className="text-muted">X {measure.x} · Y {measure.y} · posición en contenedor</p>
      <pre className="mt-2 overflow-hidden text-[10px]">{measure.css}</pre>
      <p className="mt-2 text-muted">CSS y Tailwind completos en el panel Dev</p>
    </div>}
  </div>;
}
