import { visiblePages } from "../libraries/sharedLibrariesModel.ts";
import { memo, useEffect, useMemo, useState, type RefObject } from 'react';
import { useEditor } from '../../state/store.ts';
import { openPage } from '../../services/net.ts';
import { nodeEl } from '../../lib/dom.ts';
import { materialize, measuredRootBox } from '../../lib/canvasMount.ts';
import { modelBox } from '../canvas/cullModel.ts';
import { contentBounds, mapBounds, mapPoint, type MapBox } from './minimap.ts';

type Miniature = { id: string; box: MapBox };
const MinimapRoots = memo(function MinimapRoots({ boxes }: { boxes: Miniature[] }) {
  return boxes.map(({ id, box }) => <rect key={id} x={box.x} y={box.y} width={Math.max(1, box.w)} height={Math.max(1, box.h)} fill="#94a3b8" opacity="0.7" />);
});

export default function DocumentOverview({ viewportRef }: { viewportRef: RefObject<HTMLDivElement | null> }) {
  const doc = useEditor(s => s.doc), page = useEditor(s => s.pageId), camera = useEditor(s => s.camera);
  const docId = useEditor(s => s.docId), responsive = useEditor(s => s.fitRequest);
  const [open, setOpen] = useState(false), [shown, setShown] = useState(true);
  const [size, setSize] = useState({ w: 1, h: 1 });
  const [boxes, setBoxes] = useState<Miniature[]>([]);
  const extent = useMemo(() => contentBounds(boxes.map(b => b.box)), [boxes]);
  const roots = useMemo(() => doc?.pages.find(p => p.id === page)?.children.filter(n => n.visible !== false) ?? [], [doc, page]);
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    observer.observe(el); return () => observer.disconnect();
  }, [viewportRef]);
  useEffect(() => {
    let cancelled = false;
    const abort = new AbortController();
    // Caja exacta del modelo o la medida vigente del culling: así el minimapa no remonta raíces que el culling
    // desmontó (con un `materialize` por cada lote). Solo se mide el DOM de las que no tienen ninguna.
    const fixed = roots.flatMap(n => { const box = modelBox(n) ?? measuredRootBox(n); return box ? [{ id: n.id, box }] : []; });
    setBoxes(fixed);
    const known = new Set(fixed.map(b => b.id));
    const unknown = roots.filter(n => !known.has(n.id));
    if (unknown.length && shown) void (async () => {
      const release = await materialize({ ids: unknown.map(n => n.id) }, abort.signal);
      try {
        await document.fonts.ready;
        if (cancelled) return;
        const vp = viewportRef.current?.getBoundingClientRect();
        if (!vp) return;
        const c = useEditor.getState().camera;
        const measured = unknown.flatMap(n => { const el = nodeEl(n.id); if (!el) return []; const r = el.getBoundingClientRect(); return [{ id: n.id, box: { x: (r.left - vp.left - c.x) / c.zoom, y: (r.top - vp.top - c.y) / c.zoom, w: r.width / c.zoom, h: r.height / c.zoom } }]; });
        setBoxes([...fixed, ...measured]);
      } finally { release(); }
    })().catch(() => {});
    return () => { cancelled = true; abort.abort(); };
  }, [roots, docId, shown, viewportRef, responsive]);
  if (!doc) return null;
  const viewport = { x: -camera.x / camera.zoom, y: -camera.y / camera.zoom, w: size.w / camera.zoom, h: size.h / camera.zoom };
  const bounds = mapBounds(extent ? [extent] : [], viewport);
  const navigate = (pageId: string, id?: string) => {
    const s = useEditor.getState();
    if (pageId !== s.pageId) { s.setPage(pageId); openPage(pageId); }
    useEditor.getState().setSelection(id ? [id] : []);
    useEditor.getState().requestFit(id ? [id] : undefined);
    setOpen(false);
  };
  return <div data-jav-ignore className="jav-glass-surface absolute bottom-4 right-3 z-40 w-48 max-w-[calc(100%-24px)] rounded-lg border border-line bg-panel shadow-lg" onPointerDown={e => e.stopPropagation()} onPointerMove={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()}>
    <div className="flex justify-between p-2 text-[11px]"><button aria-expanded={open} onClick={() => setOpen(!open)}>Vista general</button><button aria-label={shown ? 'Ocultar minimapa' : 'Mostrar minimapa'} onClick={() => setShown(!shown)}>{shown ? '−' : '+'}</button></div>
    {shown && <svg aria-label="Minimapa" role="img" viewBox={`${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`} preserveAspectRatio="none" className="h-28 w-full cursor-crosshair border-t border-line"
      onClick={e => { const r = e.currentTarget.getBoundingClientRect(); const point = mapPoint(bounds, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); useEditor.getState().setCamera({ ...camera, x: size.w / 2 - point.x * camera.zoom, y: size.h / 2 - point.y * camera.zoom }); }}>
      <MinimapRoots boxes={boxes} />
      <rect x={viewport.x} y={viewport.y} width={viewport.w} height={viewport.h} fill="var(--color-accent)" fillOpacity="0.12" stroke="var(--color-accent)" strokeWidth={Math.max(bounds.w / 190, bounds.h / 110)} />
    </svg>}
    {open && <div aria-label="Vista general del documento" className="max-h-72 overflow-auto border-t border-line p-2 text-xs">{visiblePages(doc).map(p => <div key={p.id} className="mb-3"><button className="font-semibold" onClick={() => navigate(p.id)}>{p.name}</button><div className="mt-1 flex flex-col gap-1 pl-2">{p.children.filter(n => n.visible !== false).map(n => <button key={n.id} className="truncate text-left text-muted hover:text-fg" onClick={() => navigate(p.id, n.id)}>{n.name ?? n.id}</button>)}</div></div>)}</div>}
  </div>;
}
