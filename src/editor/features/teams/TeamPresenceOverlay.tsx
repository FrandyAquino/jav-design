import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { useReducedMotion } from '../../ui/useReducedMotion.ts';
import { presenceLabel } from '../../lib/teamPresenceIdentity.ts';
import { useTeams } from '../../state/teams.ts';
import { useEditor } from '../../state/store.ts';
import { materialize } from '../../lib/canvasMount.ts';
import { nodeEl, orientedRect } from '../../lib/dom.ts';
import { observeCanvas } from '../canvas/observeCanvas.ts';
import { framePresenceModel, ordinaryTeamMember, sameFramePresence, scanColor, type FramePresence } from './teamModel.ts';
import { clipPolygon, type Point } from './presenceGeometry.ts';

interface Geometry { id: string; points: Point[] }
interface Mark extends Geometry { names: FramePresence; reader?: string }
export default function TeamPresenceOverlay({viewportRef}:{viewportRef:RefObject<HTMLDivElement|null>}) {
  const presence=useTeams(s=>s.presence), teams=useTeams(s=>s.teams);
  const docId=useEditor(s=>s.docId),pageId=useEditor(s=>s.pageId), connected=useEditor(s=>s.connected);
  const ordinary=useEditor(s=>s.presence),threads=useEditor(s=>s.threads);
  const doc = useEditor(s => s.doc);
  const nextPresence=framePresenceModel(presence,teams,ordinary,threads,docId,pageId,Date.now(),doc);
  const notices = Object.entries(ordinary).filter(([, p]) =>
    p.scan && !p.frameId && !ordinaryTeamMember(p, threads, teams) && p.docId === docId && (!p.pageId || p.pageId === pageId));
  const stablePresence=useRef(nextPresence);
  if(!sameFramePresence(stablePresence.current,nextPresence))stablePresence.current=nextPresence;
  const visible=stablePresence.current;
  const [geometry, setGeometry] = useState<Geometry[]>([]);
  const participants = new Map<string, FramePresence>();
  for (const entry of visible) {
    const list = participants.get(entry.frameId) ?? [];
    list.push(entry);
    participants.set(entry.frameId, list);
  }
  // El final de una lectura apaga la onda de inmediato, incluso antes de la siguiente medida.
  const marks: Mark[] = geometry.flatMap(item => {
    const names = participants.get(item.id);
    return names ? [{ ...item, names, reader: scanColor(names) }] : [];
  });
  const uid=useId().replace(/[^a-zA-Z0-9_-]/g,'');
  const reduceMotion=useReducedMotion();
  // Renovar una sesión no debe soltar ni ocultar los frames que siguen activos.
  const frameSet = JSON.stringify([...participants.keys()].sort());
  useEffect(() => {
    if (!connected || frameSet === '[]') return;
    const controller = new AbortController();
    const ids: string[] = JSON.parse(frameSet);
    // materialize suelta el lote al abortar, incluso durante la espera del montaje.
    void materialize({ ids }, controller.signal).catch(error => {
      if (!controller.signal.aborted) console.warn('[jav] No se pudieron preparar los frames de presencia', error);
    });
    return () => controller.abort();
  }, [frameSet, docId, pageId, connected]);

  const [, expire] = useState(0);
  useEffect(() => {
    const deadline = Math.min(...visible.map(p => p.expiresAt ?? Infinity));
    if (!Number.isFinite(deadline)) return;
    const timer = setTimeout(() => expire(n => n + 1), Math.max(1, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [visible]);
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !connected || frameSet === '[]') { setGeometry([]); return; }
    const ids: string[] = JSON.parse(frameSet);
    return observeCanvas(viewport, () => {
      const container = viewport.getBoundingClientRect(), zoom = useEditor.getState().camera.zoom;
      const corners=(el:HTMLElement):Point[]=>{
        const r=orientedRect(el,container,zoom);
        return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y])=>({x:r.cx+r.m[0]*x*r.w/2+r.m[2]*y*r.h/2,y:r.cy+r.m[1]*x*r.w/2+r.m[3]*y*r.h/2}));
      };
      const next:Geometry[]=[];
      for(const id of ids) {
        const el=nodeEl(id);
        if(!el)continue;
        let points=corners(el);
        for(let parent=el.parentElement;parent && !parent.hasAttribute('data-jav-world');parent=parent.parentElement) {
          const style=getComputedStyle(parent);
          if(['hidden','clip','auto','scroll'].some(v=>style.overflowX===v || style.overflowY===v)) points=clipPolygon(points,corners(parent));
        }
        points=clipPolygon(points,[{x:0,y:0},{x:container.width,y:0},{x:container.width,y:container.height},{x:0,y:container.height}]);
        if(points.length) next.push({id, points});
      }
      setGeometry(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
    });
  }, [frameSet, docId, pageId, connected, viewportRef]);
  return <div data-team-presence="" aria-label="Presencia del equipo" className="pointer-events-none absolute inset-0 overflow-hidden">
    {notices.length > 0 && <div role="status" className="absolute top-8 left-1/2 max-w-72 -translate-x-1/2 rounded border border-line bg-panel px-2 py-1 text-[11px] text-fg shadow-sm">
      {notices.slice(-3).map(([id, p]) => <div key={id} className="truncate">{presenceLabel(p)} · {p.action}</div>)}
    </div>}
    <svg className="absolute inset-0 h-full w-full" aria-hidden="true">{marks.map((m,i)=><g key={m.id}>
      {m.reader && <ScanEffect mark={m} color={m.reader} uid={`${uid}-${i}`} still={reduceMotion}/>}
      <polygon points={m.points.map(p=>`${p.x},${p.y}`).join(' ')} fill="none" style={{stroke:m.reader ?? m.names[0].color}} strokeWidth={2} strokeDasharray={m.names.length>1?'6 3':undefined}/>
    </g>)}</svg>
    {marks.map(m=><div key={m.id} data-agent-frame={m.id} className="absolute max-w-72 rounded border border-line bg-panel px-2 py-1 text-[11px] shadow-sm" style={{left:Math.max(4,Math.min(...m.points.map(p=>p.x))),top:Math.max(4,Math.min(...m.points.map(p=>p.y)))}}>{m.names.map(p=><div key={p.id}><span style={{color:p.color}}>● </span>{p.name} · {p.activity}</div>)}</div>)}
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
function ScanEffect({mark,color,uid,still}:{mark:Mark;color:string;uid:string;still:boolean}) {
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
