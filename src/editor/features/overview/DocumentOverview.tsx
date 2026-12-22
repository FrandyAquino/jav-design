import { visiblePages } from "../libraries/sharedLibrariesModel.ts";
import { memo, useEffect, useMemo, useState, type RefObject } from 'react';
import { useEditor } from '../../state/store.ts';
import { openPage } from '../../services/net.ts';
import { nodeEl } from '../../lib/dom.ts';
import { materialize, measuredRootBox } from '../../lib/canvasMount.ts';
import { modelBox } from '../canvas/cullModel.ts';
import { contentBounds, mapBounds, mapPoint, type MapBox } from './minimap.ts';
import { Minus, Plus } from 'lucide-react';
import styles from './DocumentOverview.module.css';

type Miniature = { id: string; box: MapBox };
const MinimapRoots = memo(function MinimapRoots({ boxes }: { boxes: Miniature[] }) {
  return boxes.map(({ id, box }) => <rect key={id} x={box.x} y={box.y} width={Math.max(1, box.w)} height={Math.max(1, box.h)} fill="var(--shell-rail)" opacity="0.7" />);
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
  const pct = (v: number, from: number, span: number) => `${((v - from) / span) * 100}%`;
  return <div data-jav-ignore className={`jav-glass ${styles.overview}`} data-collapsed={!shown || undefined} onPointerDown={e => e.stopPropagation()} onPointerMove={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()}>
    <div className={styles.head}>
      <button type="button" className={styles.title} aria-expanded={open} data-tip={open ? "Ocultar páginas y capas raíz" : "Ver páginas y capas raíz"} onClick={() => setOpen(!open)}>Vista general</button>
      <button type="button" className={styles.toggle} aria-label={shown ? "Ocultar minimapa" : "Mostrar minimapa"} data-tip={shown ? "Ocultar minimapa" : "Mostrar minimapa"} onClick={() => setShown(!shown)}>
        {shown ? <Minus size={12} aria-hidden /> : <Plus size={12} aria-hidden />}
      </button>
    </div>
    {shown && <div className={`jav-inset ${styles.map}`}>
      <svg aria-label="Minimapa" role="img" viewBox={`${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`} preserveAspectRatio="none" className={styles.mapSvg}
        onClick={e => { const r = e.currentTarget.getBoundingClientRect(); const point = mapPoint(bounds, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); useEditor.getState().setCamera({ ...camera, x: size.w / 2 - point.x * camera.zoom, y: size.h / 2 - point.y * camera.zoom }); }}>
        <MinimapRoots boxes={boxes} />
      </svg>
      {/* Marco de la vista en HTML: trazo de 1,5 px y radio constantes aunque el SVG se estire. */}
      <span aria-hidden className={styles.viewport} style={{ left: pct(viewport.x, bounds.x, bounds.w), top: pct(viewport.y, bounds.y, bounds.h), width: pct(bounds.x + viewport.w, bounds.x, bounds.w), height: pct(bounds.y + viewport.h, bounds.y, bounds.h) }} />
    </div>}
    {open && <div aria-label="Vista general del documento" data-jav-own-wheel="" className={styles.outline}>{visiblePages(doc).map(p => <div key={p.id} className={styles.page}><button type="button" className={styles.pageName} onClick={() => navigate(p.id)}>{p.name}</button><div className={styles.roots}>{p.children.filter(n => n.visible !== false).map(n => <button type="button" key={n.id} className={styles.root} onClick={() => navigate(p.id, n.id)}>{n.name ?? n.id}</button>)}</div></div>)}</div>}
  </div>;
}
