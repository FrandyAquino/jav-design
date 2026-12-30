import { visiblePages } from "../libraries/sharedLibrariesModel.ts";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent, type RefObject } from 'react';
import { getPreferences, subscribePreferences } from '../../state/editorPreferences.ts';
import { useEditor } from '../../state/store.ts';
import { openPage } from '../../services/net.ts';
import { nodeEl } from '../../lib/dom.ts';
import { materialize, measuredRootBox } from '../../lib/canvasMount.ts';
import { modelBox } from '../canvas/cullModel.ts';
import { contentBounds, mapBounds, mapPoint, mapTransform, type MapBox } from './minimap.ts';
import { Minus, Plus } from 'lucide-react';
import styles from './DocumentOverview.module.css';

type Miniature = { id: string; box: MapBox };
const MinimapRoots = memo(function MinimapRoots({ boxes }: { boxes: Miniature[] }) {
  return boxes.map(({ id, box }) => <rect key={id} x={box.x} y={box.y} width={Math.max(1, box.w)} height={Math.max(1, box.h)} fill="var(--shell-rail)" opacity="0.7" />);
});

interface MapProps {
  boxes: Miniature[];
  bounds: MapBox;
  onClick: (e: MouseEvent<SVGSVGElement | HTMLDivElement>) => void;
}

function VectorMap({ boxes, bounds, onClick }: MapProps) {
  return <svg aria-label="Minimapa" role="img" viewBox={`${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`} preserveAspectRatio="none" className={styles.mapSvg} onClick={onClick}>
    <MinimapRoots boxes={boxes} />
  </svg>;
}

/** El contenido depende de las raíces, no de la cámara. Firefox vuelve a recorrer miles
 * de rectángulos SVG al pintar el lienzo incluso si el viewBox no ha cambiado. */
function DenseMap(props: MapProps & { extent: MapBox }) {
  const { boxes, extent, bounds, onClick } = props;
  const ref = useRef<HTMLCanvasElement>(null);
  const [fallback, setFallback] = useState(false);
  const theme = useSyncExternalStore(subscribePreferences, () => getPreferences().prefs.theme);
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) { setFallback(true); return; }
    let painted = false;
    const paint = () => {
      const width = Math.round(canvas.clientWidth * window.devicePixelRatio);
      const height = Math.round(canvas.clientHeight * window.devicePixelRatio);
      if (!width || !height || (painted && width === canvas.width && height === canvas.height)) return;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = getComputedStyle(canvas).getPropertyValue('--shell-rail').trim();
      ctx.globalAlpha = 0.7;
      const sx = width / (extent.w + 1), sy = height / (extent.h + 1);
      for (const { box } of boxes) {
        ctx.fillRect((box.x - extent.x) * sx, (box.y - extent.y) * sy, Math.max(1, box.w) * sx, Math.max(1, box.h) * sy);
      }
      painted = true;
    };
    const lose = () => setFallback(true);
    // Al cambiar de pantalla puede variar solo el DPR, sin un cambio de tamaño CSS.
    const resolution = () => window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    let density = resolution();
    const onDensity = () => {
      density.removeEventListener('change', onDensity);
      density = resolution();
      density.addEventListener('change', onDensity);
      paint();
    };
    density.addEventListener('change', onDensity);
    const resize = new ResizeObserver(paint);
    resize.observe(canvas);
    paint();
    canvas.addEventListener('contextlost', lose);
    return () => {
      resize.disconnect();
      density.removeEventListener('change', onDensity);
      canvas.removeEventListener('contextlost', lose);
    };
  }, [boxes, extent, theme, fallback]);
  if (fallback) return <VectorMap {...props} />;
  return <div aria-label="Minimapa" role="img" data-map-roots={boxes.length} className={styles.mapSvg} onClick={onClick}>
    <canvas ref={ref} aria-hidden="true" style={{ width: '100%', height: '100%', display: 'block', pointerEvents: 'none',
      transformOrigin: '0 0', transform: mapTransform(extent, bounds) }} />
  </div>;
}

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
  const navigateMap: MapProps['onClick'] = e => {
    const r = e.currentTarget.getBoundingClientRect();
    const point = mapPoint(bounds, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    useEditor.getState().setCamera({ ...camera, x: size.w / 2 - point.x * camera.zoom, y: size.h / 2 - point.y * camera.zoom });
  };
  const navigate = (pageId: string, id?: string) => {
    const s = useEditor.getState();
    if (pageId !== s.pageId) { s.setPage(pageId); openPage(pageId); }
    useEditor.getState().setSelection(id ? [id] : []);
    useEditor.getState().requestFit(id ? [id] : undefined);
    setOpen(false);
  };
  const pct = (v: number, from: number, span: number) => `${((v - from) / span) * 100}%`;
  return <div data-jav-ignore data-jav-chrome="" className={`jav-glass ${styles.overview}`} data-collapsed={!shown || undefined} onPointerDown={e => e.stopPropagation()} onPointerMove={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()}>
    <div className={styles.head}>
      <button type="button" className={styles.title} aria-expanded={open} data-tip={open ? "Ocultar páginas y capas raíz" : "Ver páginas y capas raíz"} onClick={() => setOpen(!open)}>Vista general</button>
      <button type="button" className={styles.toggle} aria-label={shown ? "Ocultar minimapa" : "Mostrar minimapa"} data-tip={shown ? "Ocultar minimapa" : "Mostrar minimapa"} onClick={() => setShown(!shown)}>
        {shown ? <Minus size={12} aria-hidden /> : <Plus size={12} aria-hidden />}
      </button>
    </div>
    {shown && <div className={`jav-inset ${styles.map}`}>
      {boxes.length >= 500 && extent
        ? <DenseMap boxes={boxes} bounds={bounds} extent={extent} onClick={navigateMap} />
        : <VectorMap boxes={boxes} bounds={bounds} onClick={navigateMap} />}
      {/* Marco de la vista en HTML: trazo de 1,5 px y radio constantes aunque el SVG se estire. */}
      <span aria-hidden className={styles.viewport} style={{ left: pct(viewport.x, bounds.x, bounds.w), top: pct(viewport.y, bounds.y, bounds.h), width: pct(bounds.x + viewport.w, bounds.x, bounds.w), height: pct(bounds.y + viewport.h, bounds.y, bounds.h) }} />
    </div>}
    {open && <div aria-label="Vista general del documento" data-jav-own-wheel="" className={styles.outline}>{visiblePages(doc).map(p => <div key={p.id} className={styles.page}><button type="button" className={styles.pageName} onClick={() => navigate(p.id)}>{p.name}</button><div className={styles.roots}>{p.children.filter(n => n.visible !== false).map(n => <button type="button" key={n.id} className={styles.root} onClick={() => navigate(p.id, n.id)}>{n.name ?? n.id}</button>)}</div></div>)}</div>}
  </div>;
}
