import { useEffect, useRef, useState } from 'react';
import { freehandNode, type DrawingPoint } from '../../../core/model/freehand.ts';
import { useDrawing } from '../../state/drawing.ts';
import { useEditor } from '../../state/store.ts';
import { sendConfirmedOps } from '../../services/net.ts';
import { hasForegroundLayer, isEditableTarget } from '../../lib/keyboardScope.ts';

export default function DrawingOverlay() {
  const mode = useDrawing(s => s.mode), draft = useDrawing(s => s.draft), camera = useEditor(s => s.camera);
  const docId = useEditor(s => s.docId), page = useEditor(s => s.pageId);
  const points = useRef<DrawingPoint[]>([]), active = useRef<number | null>(null);
  const [preview, setPreview] = useState('');
  const clear = () => { points.current = []; active.current = null; setPreview(''); };
  useEffect(() => { clear(); }, [docId, page, mode]);

  useEffect(() => {
    const cancel = (e: KeyboardEvent) => {
      // Los diálogos conservan sus propios niveles de Escape, incluso con el lienzo montado detrás.
      if (hasForegroundLayer() || (active.current === null && isEditableTarget(e.target))) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); clear(); useDrawing.getState().setMode(null); }
    };
    window.addEventListener('keydown', cancel, true);
    return () => window.removeEventListener('keydown', cancel, true);
  }, []);
  const sameTarget = draft?.docId === docId && draft.page === page;
  const persist = async () => {
    const current = useDrawing.getState().draft;
    if (!current || current.status === 'saving' || current.docId !== docId || current.page !== page) return;
    useDrawing.getState().setDraft({ ...current, status: 'saving', error: undefined });
    try {
      await sendConfirmedOps({ docId: current.docId, page: current.page, intent: 'Dibujar trazo', ops: [{ op: 'insert', parent: null, node: current.node }] });
      if (useDrawing.getState().draft?.id === current.id) useDrawing.getState().setDraft(null);
    } catch (error) {
      if (useDrawing.getState().draft?.id === current.id) useDrawing.getState().setDraft({ ...current, status: 'error', error: String(error) });
    }
  };
  if (!mode && !draft) return null;
  const append = (clientX: number, clientY: number, el: SVGSVGElement) => {
    const box = el.getBoundingClientRect();
    const point = { x: (clientX - box.left - camera.x) / camera.zoom, y: (clientY - box.top - camera.y) / camera.zoom };
    const last = points.current.at(-1);
    if (last && Math.hypot(last.x - point.x, last.y - point.y) < 0.5 / camera.zoom) return;
    if (points.current.length >= 5000) points.current = points.current.filter((_, i) => i % 2 === 0);
    points.current.push(point);
    setPreview(points.current.map(p => `${p.x},${p.y}`).join(' '));
  };
  return <div data-jav-ignore className="pointer-events-none absolute inset-0 z-30">
    <svg aria-label={`Dibujar con ${mode === 'pencil' ? 'lápiz' : 'pincel'}`} className={`h-full w-full touch-none ${mode && !draft ? 'pointer-events-auto cursor-crosshair' : ''}`}
      onPointerDown={e => { e.stopPropagation(); if (e.button !== 0 || !mode || useDrawing.getState().draft) return; clear(); active.current = e.pointerId; e.currentTarget.setPointerCapture(e.pointerId); append(e.clientX, e.clientY, e.currentTarget); }}
      onPointerMove={e => { e.stopPropagation(); if (active.current !== e.pointerId) return; append(e.clientX, e.clientY, e.currentTarget); }}
      onPointerUp={e => {
        e.stopPropagation(); if (active.current !== e.pointerId || !mode) return;
        append(e.clientX, e.clientY, e.currentTarget);
        const id = `stroke-${crypto.randomUUID()}`, captured = [...points.current];
        const node = { ...freehandNode(captured, mode), id };
        useDrawing.getState().setDraft({ id, docId, page, mode, points: captured, node, status: 'ready' });
        clear(); void persist();
      }}
      onPointerCancel={clear} onLostPointerCapture={clear}>
      <g transform={`translate(${camera.x} ${camera.y}) scale(${camera.zoom})`}><polyline points={sameTarget && draft ? draft.points.map(p => `${p.x},${p.y}`).join(' ') : preview} fill="none" stroke="#172033" strokeWidth={(draft?.mode ?? mode) === 'pencil' ? 2 : 10} strokeLinecap="round" strokeLinejoin="round" /></g>
    </svg>
    <div className="pointer-events-auto absolute left-3 top-3 max-w-sm space-y-2 rounded bg-panel px-3 py-2 text-xs shadow">
      {mode && <button onClick={() => { clear(); useDrawing.getState().setMode(null); }}>Terminar dibujo · Esc</button>}
      {draft && <>
        <p role="status">{draft.status === 'saving' ? 'Guardando trazo…' : sameTarget ? 'Trazo conservado sin confirmación.' : 'Hay un trazo pendiente en otro documento o página. Vuelve allí para guardarlo.'}</p>
        {draft.error && <p role="alert">{draft.error} Revisa si el trazo ya aparece antes de reintentar.</p>}
        {draft.status !== 'saving' && <div className="flex gap-3"><button disabled={!sameTarget} onClick={() => void persist()}>Reintentar guardado</button><button onClick={() => useDrawing.getState().setDraft(null)}>Descartar trazo</button></div>}
      </>}
    </div>
  </div>;
}
