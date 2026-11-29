import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { useReducedMotion } from '../../ui/useReducedMotion.ts';
import { useTeams } from '../../state/teams.ts';
import { useEditor } from '../../state/store.ts';
import { materialize } from '../../lib/canvasMount.ts';
import { nodeEl, orientedRect } from '../../lib/dom.ts';
import { observeCanvas } from '../canvas/observeCanvas.ts';
import { framePresenceModel, sameFramePresence } from './teamModel.ts';
import { clipPolygon, type Point } from './presenceGeometry.ts';

interface Mark {id:string;points:Point[];scanning:boolean;names:{name:string;activity:string;color:string}[]}
export default function TeamPresenceOverlay({viewportRef}:{viewportRef:RefObject<HTMLDivElement|null>}) {
  const presence=useTeams(s=>s.presence), teams=useTeams(s=>s.teams);
  const docId=useEditor(s=>s.docId),pageId=useEditor(s=>s.pageId), connected=useEditor(s=>s.connected);
  const ordinary=useEditor(s=>s.presence),threads=useEditor(s=>s.threads);
  const nextPresence=framePresenceModel(presence,teams,ordinary,threads,docId,pageId,Date.now());
  const stablePresence=useRef(nextPresence);
  if(!sameFramePresence(stablePresence.current,nextPresence))stablePresence.current=nextPresence;
  const visible=stablePresence.current;
  const [marks,setMarks]=useState<Mark[]>([]);
  const uid=useId().replace(/[^a-zA-Z0-9_-]/g,'');
  const reduceMotion=useReducedMotion();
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
            if(points.length)next.push({id,points,scanning:participants.some(p=>p.reading),names:participants.map(p=>({name:p.name,activity:p.activity,color:p.color}))});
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
    <svg className="absolute inset-0 h-full w-full" aria-hidden="true">{marks.map((m,i)=><g key={m.id}>
      {m.scanning && <ScanEffect mark={m} uid={`${uid}-${i}`} still={reduceMotion}/>}
      <polygon points={m.points.map(p=>`${p.x},${p.y}`).join(' ')} fill="none" style={{stroke:m.names[0].color}} strokeWidth={2} strokeDasharray={m.names.length>1?'6 3':undefined}/>
    </g>)}</svg>
    {marks.map(m=><div key={m.id} className="absolute max-w-72 rounded border border-line bg-panel px-2 py-1 text-[11px] shadow-sm" style={{left:Math.max(4,Math.min(...m.points.map(p=>p.x))),top:Math.max(4,Math.min(...m.points.map(p=>p.y)))}}>{m.names.map((p,i)=><div key={i}><span style={{color:p.color}}>● </span>{p.name} · {p.activity}</div>)}</div>)}
  </div>;
}

/** Ida y vuelta de la ola sobre el frame (lenta: se lee como «estudiando», no como alarma). */
const SWEEP_MS = 6400;
/** Una longitud de onda desplazándose en horizontal. */
const FLOW_MS = 2600;
/** Respiración del sombreado. */
const BREATH_MS = 5200;

/** Onda senoidal de `0` a `width` (más una longitud de onda a cada lado para desplazarla sin cortes). */
function wavePath(width: number, wavelength: number, amplitude: number, close?: number): string {
  const step = Math.max(4, wavelength / 16);
  const points: string[] = [];
  for (let x = -wavelength; x <= width + wavelength; x += step) points.push(`${x.toFixed(1)},${(Math.sin((x / wavelength) * Math.PI * 2) * amplitude).toFixed(1)}`);
  const line = `M${points.join(' L')}`;
  // Cerrada hacia arriba: el área iluminada detrás de la cresta.
  return close === undefined ? line : `${line} L${(width + wavelength).toFixed(1)},${-close} L${-wavelength},${-close} Z`;
}

/**
 * Agente leyendo el frame (mirar, capturar, buscar): sombreado de su color recortado al frame visible y una ola
 * que lo recorre despacio de arriba abajo y vuelve, con dos crestas que fluyen en sentidos opuestos. Con
 * movimiento reducido queda solo el sombreado. Es overlay de presencia: no está en el mundo exportable ni recibe
 * eventos.
 */
function ScanEffect({mark,uid,still}:{mark:Mark;uid:string;still:boolean}) {
  const color=mark.names[0].color;
  const xs=mark.points.map(p=>p.x), ys=mark.points.map(p=>p.y);
  const x=Math.min(...xs), y=Math.min(...ys), w=Math.max(...xs)-x, h=Math.max(...ys)-y;
  const band=Math.max(32,Math.min(200,h*0.34));
  const wavelength=Math.max(70,Math.min(220,w/2.5));
  const amplitude=Math.max(4,Math.min(12,band*0.09));
  const points=mark.points.map(p=>`${p.x},${p.y}`).join(' ');
  // La cresta va del borde superior al inferior y vuelve: nunca sale del frame (sin tramos muertos).
  const top=y+amplitude, bottom=y+h-amplitude;
  const ease='0.45 0 0.55 1;0.45 0 0.55 1';
  return <g data-agent-scan={mark.id}>
    <defs>
      <clipPath id={`${uid}-clip`}><polygon points={points}/></clipPath>
      <linearGradient id={`${uid}-band`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" style={{stopColor:color,stopOpacity:0}}/>
        <stop offset="0.7" style={{stopColor:color,stopOpacity:0.16}}/>
        <stop offset="1" style={{stopColor:color,stopOpacity:0.42}}/>
      </linearGradient>
    </defs>
    <g clipPath={`url(#${uid}-clip)`}>
      <polygon points={points} style={{fill:color,fillOpacity:0.07}}>
        {!still && <animate attributeName="fill-opacity" values="0.04;0.11;0.04" dur={`${BREATH_MS}ms`} calcMode="spline" keyTimes="0;0.5;1" keySplines={ease} repeatCount="indefinite"/>}
      </polygon>
      {!still && <g>
        <animateTransform attributeName="transform" type="translate" values={`0 ${top};0 ${bottom};0 ${top}`} keyTimes="0;0.5;1" calcMode="spline" keySplines={ease} dur={`${SWEEP_MS}ms`} repeatCount="indefinite"/>
        <g>
          <animateTransform attributeName="transform" type="translate" from={`${x} 0`} to={`${x-wavelength} 0`} dur={`${FLOW_MS}ms`} repeatCount="indefinite"/>
          <path d={wavePath(w,wavelength,amplitude,band)} fill={`url(#${uid}-band)`}/>
          <path d={wavePath(w,wavelength,amplitude)} fill="none" style={{stroke:color,strokeOpacity:0.9}} strokeWidth={1.75} strokeLinecap="round"/>
        </g>
        <g opacity={0.55}>
          {/* Desplazarse exactamente una longitud de onda propia hace que el bucle no salte. */}
          <animateTransform attributeName="transform" type="translate" from={`${x-wavelength*1.3} ${-band*0.38}`} to={`${x} ${-band*0.38}`} dur={`${FLOW_MS*1.6}ms`} repeatCount="indefinite"/>
          <path d={wavePath(w,wavelength*1.3,amplitude*0.7)} fill="none" style={{stroke:color,strokeOpacity:0.6}} strokeWidth={1.25} strokeLinecap="round"/>
        </g>
      </g>}
    </g>
  </g>;
}
