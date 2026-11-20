import { useEffect, useRef, useState, type RefObject } from 'react';
import { useTeams } from '../../state/teams.ts';
import { useEditor } from '../../state/store.ts';
import { materialize } from '../../lib/canvasMount.ts';
import { nodeEl, orientedRect } from '../../lib/dom.ts';
import { observeCanvas } from '../canvas/observeCanvas.ts';
import { framePresenceModel, sameFramePresence } from './teamModel.ts';
import { clipPolygon, type Point } from './presenceGeometry.ts';

interface Mark {id:string;points:Point[];names:{name:string;activity:string;color:string}[]}
export default function TeamPresenceOverlay({viewportRef}:{viewportRef:RefObject<HTMLDivElement|null>}) {
  const presence=useTeams(s=>s.presence), teams=useTeams(s=>s.teams);
  const docId=useEditor(s=>s.docId),pageId=useEditor(s=>s.pageId), connected=useEditor(s=>s.connected);
  const ordinary=useEditor(s=>s.presence),threads=useEditor(s=>s.threads);
  const nextPresence=framePresenceModel(presence,teams,ordinary,threads,docId,pageId,Date.now());
  const stablePresence=useRef(nextPresence);
  if(!sameFramePresence(stablePresence.current,nextPresence))stablePresence.current=nextPresence;
  const visible=stablePresence.current;
  const [marks,setMarks]=useState<Mark[]>([]);
  useEffect(()=>{
    const viewport=viewportRef.current;
    if(!viewport || !connected) {setMarks([]);return;}
    const controller=new AbortController();
    let cleanup:(()=>void)|undefined;
    setMarks([]);
    void (async()=>{
      const mounted=new Map<string,()=>void>();
      try {
        const live=()=>visible.filter(p=>p.expiresAt===undefined || p.expiresAt>Date.now());
        const ids=[...new Set(live().map(p=>p.frameId))];
        if(!ids.length)return;
        for(const id of ids) mounted.set(id,await materialize({ids:[id]},controller.signal));
        controller.signal.throwIfAborted();
        cleanup=observeCanvas(viewport,()=>{
          const current=live(), container=viewport.getBoundingClientRect(),zoom=useEditor.getState().camera.zoom;
          const corners=(el:HTMLElement):Point[]=>{
            const r=orientedRect(el,container,zoom);
            return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y])=>({x:r.cx+r.m[0]*x*r.w/2+r.m[2]*y*r.h/2,y:r.cy+r.m[1]*x*r.w/2+r.m[3]*y*r.h/2}));
          };
          const next:Mark[]=[];
          for(const id of ids) {
            const participants=current.filter(p=>p.frameId===id),el=nodeEl(id);
            if(!participants.length || !el)continue;
            let points=corners(el);
            for(let parent=el.parentElement;parent && !parent.hasAttribute('data-jav-world');parent=parent.parentElement) {
              const style=getComputedStyle(parent);
              if(['hidden','clip','auto','scroll'].some(v=>style.overflowX===v || style.overflowY===v)) points=clipPolygon(points,corners(parent));
            }
            points=clipPolygon(points,[{x:0,y:0},{x:container.width,y:0},{x:container.width,y:container.height},{x:0,y:container.height}]);
            if(points.length)next.push({id,points,names:participants.map(p=>({name:p.name,activity:p.activity,color:p.color}))});
          }
          setMarks(previous=>JSON.stringify(previous)===JSON.stringify(next)?previous:next);
          for(const [id,release] of mounted) if(!current.some(p=>p.frameId===id)){release();mounted.delete(id);}
          if(!current.length)return;
          const external=current.filter(p=>p.expiresAt!==undefined);
          return external.length?Math.min(...external.map(p=>p.expiresAt!)):undefined;
        });
        await new Promise<void>(resolve=>controller.signal.addEventListener('abort',()=>resolve(),{once:true}));
      } catch {} finally {cleanup?.();for(const release of mounted.values())release();}
    })();
    return ()=>{controller.abort();cleanup?.();};
  },[visible,docId,pageId,connected,viewportRef]);
  return <div data-team-presence="" aria-label="Presencia del equipo" className="pointer-events-none absolute inset-0 overflow-hidden">
    <svg className="absolute inset-0 h-full w-full" aria-hidden="true">{marks.map(m=><polygon key={m.id} points={m.points.map(p=>`${p.x},${p.y}`).join(' ')} fill="none" stroke={m.names[0].color} strokeWidth={2} strokeDasharray={m.names.length>1?'6 3':undefined}/>)}</svg>
    {marks.map(m=><div key={m.id} className="absolute max-w-72 rounded border border-line bg-panel px-2 py-1 text-[11px] shadow-sm" style={{left:Math.max(4,Math.min(...m.points.map(p=>p.x))),top:Math.max(4,Math.min(...m.points.map(p=>p.y)))}}>{m.names.map((p,i)=><div key={i}><span style={{color:p.color}}>● </span>{p.name} · {p.activity}</div>)}</div>)}
  </div>;
}
