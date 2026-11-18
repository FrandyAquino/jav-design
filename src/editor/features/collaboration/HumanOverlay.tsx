import { useEffect, useRef, useState } from 'react';
import { HUMAN_COLORS } from '../../../core/collaboration/presence.ts';
import { materialize } from '../../lib/canvasMount.ts';
import { nodeEl, worldEl, linearOfTransform } from '../../lib/dom.ts';
import { useHumanPresence } from '../../state/humanPresence.ts';
import { useEditor } from '../../state/store.ts';
import { useResponsive } from '../../state/responsive.ts';
import { publishHumanCursor } from '../../services/net.ts';

interface Box { key: string; color: string; x: number; y: number; width: number; height: number }
export default function HumanOverlay() {
  const host = useRef<HTMLDivElement>(null);
  const peers = useHumanPresence(s => s.peers), self = useHumanPresence(s => s.self);
  const doc = useEditor(s => s.doc), docId = useEditor(s => s.docId), page = useEditor(s => s.pageId), camera = useEditor(s => s.camera);
  const responsive = useResponsive(s => s.preview);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const visible = peers.filter(p => p.id !== self && p.docId === docId && p.pageId === page);
  const selectionKey = JSON.stringify(visible.map(p => [p.id, p.color, p.selection]));
  useEffect(() => {
    const viewport = host.current?.parentElement;
    if (!viewport) return;
    const move = (event: PointerEvent) => {
      const r = viewport.getBoundingClientRect(), c = useEditor.getState().camera;
      publishHumanCursor({ x: (event.clientX - r.left - c.x) / c.zoom, y: (event.clientY - r.top - c.y) / c.zoom });
    };
    const leave = () => publishHumanCursor(null);
    const visibility = () => { if (document.hidden) leave(); };
    viewport.addEventListener('pointermove', move);
    viewport.addEventListener('pointerleave', leave);
    window.addEventListener('blur', leave);
    document.addEventListener('visibilitychange', visibility);
    return () => { viewport.removeEventListener('pointermove', move); viewport.removeEventListener('pointerleave', leave); window.removeEventListener('blur', leave); document.removeEventListener('visibilitychange', visibility); leave(); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setBoxes([]);
    void (async () => {
      let release: (() => void) | undefined;
      try {
        const selected = useHumanPresence.getState().peers.filter(p => p.id !== self && p.docId === docId && p.pageId === page);
        const ids = [...new Set(selected.flatMap(p => p.selection))];
        if (!ids.length) return;
        release = await materialize({ ids }, controller.signal);
        controller.signal.throwIfAborted();
        const world = worldEl();
        if (!world) return;
        const origin = world.getBoundingClientRect(), zoom = linearOfTransform(getComputedStyle(world).transform)[0];
        if (zoom <= 0) return;
        const next: Box[] = [];
        for (const peer of selected) for (const id of peer.selection) {
          const r = nodeEl(id)?.getBoundingClientRect();
          if (r) next.push({ key: `${peer.id}/${id}`, color: HUMAN_COLORS[peer.color % 6], x: (r.left - origin.left) / zoom, y: (r.top - origin.top) / zoom, width: r.width / zoom, height: r.height / zoom });
        }
        setBoxes(next);
      } catch {} finally { release?.(); }
    })();
    return () => controller.abort();
  }, [selectionKey, doc, docId, page, self, responsive]);
  return <div ref={host} className="pointer-events-none absolute inset-0 overflow-hidden" aria-label="Presencia de personas">
    {boxes.map(b => <div key={b.key} className="absolute border-2" style={{ borderColor: b.color, left: camera.x + b.x * camera.zoom, top: camera.y + b.y * camera.zoom, width: b.width * camera.zoom, height: b.height * camera.zoom }} />)}
    {visible.filter(p => p.cursor).map(p => <div key={p.id} className="absolute" style={{ left: camera.x + p.cursor!.x * camera.zoom, top: camera.y + p.cursor!.y * camera.zoom, color: HUMAN_COLORS[p.color % 6] }}>
      <svg width="16" height="20" viewBox="0 0 16 20" aria-hidden="true"><path d="M1 1v15l4-4 4 7 3-2-4-6h6Z" fill="currentColor" stroke="white" /></svg>
      <span className="ml-3 rounded px-1.5 py-0.5 text-[11px] text-white" style={{ background: HUMAN_COLORS[p.color % 6] }}>{p.name}</span>
    </div>)}
  </div>;
}
