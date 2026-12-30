import { memo, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ScanEye } from 'lucide-react';
import { useReducedMotion } from '../../ui/useReducedMotion.ts';
import { presenceLabel } from '../../lib/teamPresenceIdentity.ts';
import { useTeams } from '../../state/teams.ts';
import { useEditor } from '../../state/store.ts';
import { retainCanvasIds } from '../../lib/canvasMount.ts';
import { nodeEl, orientedRect } from '../../lib/dom.ts';
import { observeCanvas } from '../canvas/observeCanvas.ts';
import { RULER_SIZE } from '../canvas/rulerModel.ts';
import { framePresenceModel, ordinaryTeamMember, sameFramePresence, scanColor, type FramePresence } from './teamModel.ts';
import { clipPolygon, presenceLabels, type FrameGeometry, type Point, type RootBounds } from './presenceGeometry.ts';

type Viewport = RefObject<HTMLDivElement | null>;
interface Measurement { frames: FrameGeometry[]; width: number; height: number; missing: string[] }

export default function TeamPresenceOverlay({ viewportRef, roots }: { viewportRef: Viewport; roots: RootBounds }) {
  const presence = useTeams(s => s.presence), teams = useTeams(s => s.teams);
  const docId = useEditor(s => s.docId), pageId = useEditor(s => s.pageId), connected = useEditor(s => s.connected);
  const ordinary = useEditor(s => s.presence), threads = useEditor(s => s.threads);
  const doc = useEditor(s => s.doc);
  const now = Date.now();
  const visible = framePresenceModel(presence, teams, ordinary, threads, docId, pageId, now, doc);
  const notices = Object.entries(ordinary).filter(([, p]) =>
    p.scan && !p.frameId && !ordinaryTeamMember(p, threads, teams) && p.docId === docId &&
    (!p.pageId || p.pageId === pageId) && (p.expiresAt ?? p.at + 9000) > now);
  const [, expire] = useState(0);
  const deadline = Math.min(...visible.map(p => p.expiresAt ?? Infinity), ...notices.map(([, p]) => p.expiresAt ?? p.at + 9000));
  useEffect(() => {
    if (!connected || !Number.isFinite(deadline)) return;
    const timer = setTimeout(() => expire(n => n + 1), Math.max(1, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [connected, deadline]);

  if (!connected) return null;
  return <div data-team-presence="" aria-label="Presencia del equipo" className="pointer-events-none absolute inset-0 overflow-hidden">
    {notices.length > 0 && <div role="status" className="absolute top-8 left-1/2 max-w-72 -translate-x-1/2 rounded border border-line bg-panel px-2 py-1 text-xs text-fg shadow-sm">
      {notices.slice(-3).map(([id, p]) => <div key={id} className="truncate">{presenceLabel(p)} · {p.action}</div>)}
    </div>}
    {visible.length > 0 && <FrameMarks key={JSON.stringify([docId, pageId])} viewportRef={viewportRef} roots={roots} visible={visible} />}
  </div>;
}

function measureFrames(viewport: HTMLElement, ids: readonly string[]): Measurement {
  const container = viewport.getBoundingClientRect(), zoom = useEditor.getState().camera.zoom;
  const { width, height } = container;
  const corners = (el: HTMLElement): Point[] => {
    const r = orientedRect(el, container, zoom);
    return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y]) => ({
      x: r.cx + r.m[0]*x*r.w/2 + r.m[2]*y*r.h/2,
      y: r.cy + r.m[1]*x*r.w/2 + r.m[3]*y*r.h/2,
    }));
  };
  const frames: FrameGeometry[] = [], missing: string[] = [];
  for (const id of ids) {
    const el = nodeEl(id);
    if (!el) { missing.push(id); continue; }
    let points = corners(el);
    let rootId: string | undefined;
    for (let parent = el.parentElement; parent && !parent.hasAttribute('data-jav-world'); parent = parent.parentElement) {
      if (parent.dataset.javId) rootId = parent.dataset.javId;
      const style = getComputedStyle(parent);
      if (['hidden','clip','auto','scroll'].some(v => style.overflowX === v || style.overflowY === v)) {
        points = clipPolygon(points, corners(parent));
      }
    }
    points = clipPolygon(points, [{x:0,y:0},{x:width,y:0},{x:width,y:height},{x:0,y:height}]);
    if (points.length >= 3) frames.push({ id, rootId, points });
  }
  return { frames, width, height, missing };
}

// Cambiar de documento, página o conexión descarta toda geometría. Un cambio de destinos conserva la intersección.
const FrameMarks = memo(function FrameMarks({ viewportRef, visible, roots }: { viewportRef: Viewport; visible: FramePresence; roots: RootBounds }) {
  const [geometry, setGeometry] = useState<Measurement>({ frames: [], width: 0, height: 0, missing: [] });
  const targets = useRef<((ids: string[]) => void) | null>(null);
  const frameSet = JSON.stringify([...new Set(visible.map(p => p.frameId))].sort());
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const retain = retainCanvasIds();
    let ids: string[] = [];
    let retryAt = 0;
    const measure = () => {
      const next = measureFrames(viewport, ids);
      // Una capa puede estar aún montándose. Tras un reintento, la siguiente mutación del mundo la recupera.
      if (!next.missing.length) retryAt = 0;
      else if (!retryAt) retryAt = Date.now() + 100;
      const waiting = retryAt > Date.now();
      if (waiting) next.missing = [];
      setGeometry(prev => JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
      if (waiting) return retryAt;
    };
    const observer = observeCanvas(viewport, measure, { watchPresence: false });
    targets.current = next => {
      ids = next;
      retryAt = 0;
      retain(ids);
      // La proyección del WS ya llegó en un cuadro. Medir los destinos montados antes de
      // pintar evita un cuadro vacío al cambiar de ámbito. El observador recoge el montaje tardío.
      if (measure() !== undefined) observer.invalidate();
    };
    return () => { targets.current = null; observer(); retain([]); };
  }, [viewportRef]);
  useLayoutEffect(() => { targets.current?.(JSON.parse(frameSet)); }, [frameSet, viewportRef]);
  const reduce = useReducedMotion();
  const inset = useEditor(s => s.showRulers ? RULER_SIZE + 4 : 4);
  return <PresenceMarks roots={roots} geometry={geometry} visible={visible} reduce={reduce} inset={inset} />;
}, (a, b) => a.viewportRef === b.viewportRef && a.roots === b.roots && sameFramePresence(a.visible, b.visible));

export function PresenceMarks({ geometry, visible, reduce, inset, roots }: {
  geometry: Measurement; visible: FramePresence; reduce: boolean; inset: number; roots?: RootBounds;
}) {
  const participants = new Map<string, FramePresence>();
  for (const entry of visible) {
    const list = participants.get(entry.frameId) ?? [];
    list.push(entry);
    participants.set(entry.frameId, list);
  }
  const marks = geometry.frames.filter(f => participants.has(f.id));
  const labels = presenceLabels(marks, geometry.width, geometry.height, inset, roots);
  const missing = geometry.missing.filter(id => participants.has(id));
  return <>
    {missing.length > 0 && <span role="status" className="sr-only">Sin ubicación en el lienzo para {missing.length} destinos. Se actualizarán al estar disponibles.</span>}
    <svg className="absolute inset-0 h-full w-full" aria-hidden="true">
      {marks.map(({ id, points }) => {
        const names = participants.get(id)!;
        const reader = scanColor(names);
        return <polygon key={id} data-agent-outline={id} data-agent-scan={reader ? id : undefined} fill="none" strokeWidth={1}
          points={points.map(p => p.x + ',' + p.y).join(' ')} style={{ stroke: reader ?? names[0].color }}
          strokeDasharray={names.length > 1 ? '6 3' : undefined}>
          {reader && !reduce && <animate attributeName="stroke-opacity" values="1;0.55;1" dur="2.4s" repeatCount="indefinite" />}
        </polygon>;
      })}
    </svg>
    {marks.map(({ id }) => {
      const names = participants.get(id)!;
      const lead = names.find(p => p.reading) ?? names[0];
      const label = labels.get(id);
      const compact = label && label.width < 160;
      return <div key={id} data-agent-frame={id} data-presence-label={label ? 'outside' : 'hidden'} style={label}
        className={label ? `absolute flex items-center gap-1 overflow-hidden rounded-md border border-line bg-panel text-xs text-fg shadow-sm ${compact ? 'px-1' : 'px-2'}` : 'sr-only'}>
        <span aria-hidden="true" className="shrink-0" style={{ color: lead.color }}>
          {lead.reading ? <ScanEye size={14} /> : '●'}
        </span>
        <span className="min-w-0 truncate">{lead.name}<span className={compact ? 'sr-only' : undefined}> · {lead.activity}</span></span>
        {names.length > 1 && <span aria-hidden="true" className="ml-auto w-[3ch] shrink-0 text-right tabular-nums">+{names.length - 1}</span>}
        {names.filter(p => p !== lead).map(p => <span key={p.id} className="sr-only">{p.name} · {p.activity}</span>)}
      </div>;
    })}
  </>;
}
