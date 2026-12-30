import { Check, CircleDashed, Clock, History, RefreshCw, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useId, useReducer, useRef, useState } from 'react';
import type { HandoffStatus } from '../../../core/handoff/receipts.ts';
import type { JavNode } from '../../../core/model/types.ts';
import { findResolved } from '../../../core/render/resolve.ts';
import { requestHandoff } from '../../services/net.ts';
import { useEditor } from '../../state/store.ts';
import { createStatusTracker } from './requirementsModel.ts';
import RequirementsSection from './RequirementsSection.tsx';
import { flowModel, mappedComponents, scoreLabel, STATUS_LABEL, type StepTone } from './handoffFlow.ts';

const TONE: Record<StepTone, { icon: typeof Check; color: string; label: string }> = {
  done: { icon: Check, color: 'text-[var(--shell-ok)]', label: 'Hecho' },
  waiting: { icon: Clock, color: 'text-[var(--shell-muted)]', label: 'Pendiente' },
  warning: { icon: TriangleAlert, color: 'text-[var(--shell-amber)]', label: 'Requiere revisión' },
  historical: { icon: History, color: 'text-[var(--shell-faint)]', label: 'Histórico' },
  unchecked: { icon: CircleDashed, color: 'text-[var(--shell-faint)]', label: 'Sin comprobar' },
};
const COMMANDS = 'jav handoff reference "$CONTEXT_ID" <ancho>\njav handoff compare "$CONTEXT_ID" <ancho> pantalla.png medidas.json <carpeta-nueva>';

/**
 * «Entregar al proyecto» (U3): recorrido guiado sobre el frame raíz. Solo presenta la proyección del servidor;
 * la aceptación es de la persona y el servidor la revalida contra documento, frame, revisión y recibo.
 */
export default function HandoffFlow({ frame }: { frame: JavNode }) {
  const docId = useEditor((s) => s.docId), doc = useEditor((s) => s.doc), connected = useEditor((s) => s.connected);
  const [status, setStatus] = useState<HandoffStatus | null>(null);
  // U11: orden común de lecturas y mutaciones y vigencia por snapshot + cambios privados (`createStatusTracker`).
  const tracker = useRef(createStatusTracker()).current;
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const docRef = useRef(doc);
  docRef.current = doc;
  // Error de consulta (se limpia al recargar) y de aceptación (se conserva tras recargar para explicar el rechazo).
  const [loadError, setLoadError] = useState(''), [acceptError, setAcceptError] = useState(''), [loading, setLoading] = useState(false);
  const [reviewedFor, setReviewedFor] = useState<string | null>(null), [accepting, setAccepting] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const reviewId = useId();
  const frameId = frame.id;

  /** Toda petición que devuelve el estado pasa por aquí: solo la última se aplica y solo un éxito confirma. */
  const send = useCallback((body: Parameters<typeof requestHandoff>[0], read: boolean) => {
    const ticket = tracker.begin(docRef.current);
    if (read) setLoading(true);
    return requestHandoff(body).then(
      (value) => { if (tracker.confirm(ticket)) { setStatus(value as HandoffStatus); setNow(Date.now()); if (read) setLoadError(''); } },
      (e: Error) => { if (tracker.isLatest(ticket)) rerender(); throw e; },
    ).finally(() => { if (tracker.isLatest(ticket)) setLoading(false); });
  }, [tracker]);
  const load = useCallback(() => {
    if (!docId || !connected) return;
    send({ type: 'handoff:status', docId, frameId }, true).catch((e: Error) => setLoadError(e.message));
  }, [docId, frameId, connected, send]);
  const mutate = useCallback((body: Parameters<typeof requestHandoff>[0]) => send(body, false).catch((e: Error) => { load(); throw e; }), [send, load]);

  // Cualquier cambio del documento puede dejar histórico el recibo: se vuelve a pedir el estado (agrupado).
  useEffect(() => {
    const timer = setTimeout(load, 250);
    return () => clearTimeout(timer);
  }, [load, doc]);
  useEffect(() => {
    // Cambio privado (p. ej. otra ventana comprobó o retiró): invalida al instante, antes de recargar.
    const changed = (e: Event) => { if ((e as CustomEvent<string>).detail === docId) { tracker.invalidate(); rerender(); load(); } };
    window.addEventListener('jav:handoff-changed', changed);
    return () => window.removeEventListener('jav:handoff-changed', changed);
  }, [docId, load, tracker]);
  // Al caducar un contexto la vista cambia sin esperar a otra petición.
  useEffect(() => {
    const next = Math.min(...(status?.contexts.map((c) => c.expires).filter((t) => t > now) ?? []));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(next - now + 50, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [status, now]);
  const stale = !!status && (status.docId !== docId || status.frameId !== frameId);
  const model = status && !stale ? flowModel(status, now) : null;
  const current = model?.current;
  const reviewed = !!current && reviewedFor === current.id;

  const accept = () => {
    if (!current || !status || accepting) return;
    setAccepting(true);
    setAcceptError('');
    mutate({ type: 'handoff:accept', docId, frameId, revision: status.revision, receiptId: current.id })
      .catch((e: Error) => setAcceptError(e.message))
      .finally(() => setAccepting(false));
  };
  const review = (id: string) => {
    const editor = useEditor.getState();
    if (editor.doc && findResolved(editor.doc, id)) editor.setSelection([id]);
  };
  const mapped = mappedComponents(frame);

  return <div className="flex min-w-0 flex-col gap-2" data-jav-handoff-flow="">
    <div className="jav-card flex min-w-0 flex-col gap-1 px-2.5 py-2">
      <p className="truncate text-[13px] leading-4 font-semibold text-[var(--shell-ink)]">{frame.name ?? frame.id}</p>
      <p className="text-[11px] leading-[14px] text-[var(--shell-muted)]">
        Revisión <span className="font-mono tabular-nums">{status && !stale ? status.revision.split('-').pop() : '…'}</span>
        {' · '}{mapped ? `${mapped} ${mapped === 1 ? 'componente conectado' : 'componentes conectados'}` : 'Sin Code Connect: se usará la representación generada'}
      </p>
    </div>
    {!connected && <p role="status" className="text-[11px] text-[var(--shell-muted)]">Sin conexión con el servidor. El estado se actualizará al reconectar.</p>}
    {loadError && <div role="alert" className="flex items-start gap-2 text-[11px] text-[var(--shell-danger)]">
      <span className="flex-1">{loadError}</span>
      <button type="button" className="jav-btn" onClick={load} disabled={loading || !connected}>Reintentar</button>
    </div>}
    {acceptError && <p role="alert" className="text-[11px] text-[var(--shell-danger)]">{acceptError}</p>}
    {model ? <>
      <ol className="m-0 flex list-none flex-col gap-1.5 p-0" aria-label="Pasos de la entrega" aria-live="polite">
        {model.steps.map((step) => {
          const tone = TONE[step.tone], Icon = tone.icon;
          return <li key={step.key} className="flex min-w-0 gap-2" data-jav-handoff-step={step.key} data-tone={step.tone}>
            <Icon size={13} aria-hidden className={`mt-0.5 shrink-0 ${tone.color}`} />
            <div className="flex min-w-0 flex-col gap-px">
              <p className="text-[12px] leading-[15px] font-semibold text-[var(--shell-ink)]">{step.title} <span className="sr-only">· {tone.label}</span></p>
              <p className="text-[11px] leading-[14px] text-[var(--shell-muted)]">{step.detail}</p>
            </div>
          </li>;
        })}
      </ol>
      <RequirementsSection frame={frame} status={status} busy={loading || accepting} fresh={tracker.fresh(doc, loading)}
        mutate={mutate} />
      {current && current.status !== 'match' && current.failedRegions?.length ? <div className="flex flex-col gap-1">
        <p className="text-[11px] font-semibold text-[var(--shell-ink)]">Capas con diferencias</p>
        <ul className="m-0 flex list-none flex-wrap gap-1 p-0">
          {current.failedRegions.map((id) => {
            const exists = !!doc && !!findResolved(doc, id);
            return <li key={id}><button type="button" className="jav-btn max-w-40 truncate" disabled={!exists} onClick={() => review(id)}
              data-tip={exists ? 'Seleccionar la capa' : 'La capa ya no existe'}>{exists ? (findResolved(doc!, id)?.name ?? id) : id}</button></li>;
          })}
        </ul>
      </div> : null}
      {current && <p className="text-[11px] text-[var(--shell-muted)]">
        {STATUS_LABEL[current.status]} a {current.viewportWidth} px · {current.consumer}
        {current.score !== undefined && ` · ${scoreLabel(current.score)} % dentro de tolerancia`}
        {current.regions && ` · ${current.regions.failed} de ${current.regions.checked} capas fallan`}
        {current.actualSize && current.referenceSize && (current.actualSize.width !== current.referenceSize.width || current.actualSize.height !== current.referenceSize.height) &&
          ` · tamaño ${current.actualSize.width}×${current.actualSize.height} frente a ${current.referenceSize.width}×${current.referenceSize.height}`}
        {' · informe '}<span className="font-mono">{current.artifact.slice(0, 12)}</span>
      </p>}
      {model.canAccept && <div className="flex flex-col gap-1.5">
        {current!.status === 'different' && <label className="flex items-center gap-2 text-[12px] text-[var(--shell-ink)]" htmlFor={reviewId}>
          <input id={reviewId} type="checkbox" className="size-4" checked={reviewed} onChange={(e) => setReviewedFor(e.target.checked ? current!.id : null)} />
          He revisado las diferencias
        </label>}
        <button type="button" className="jav-btn jav-btn-primary" disabled={accepting || !connected || (current!.status === 'different' && !reviewed)} onClick={accept}>
          {accepting ? 'Aceptando…' : current!.status === 'different' ? 'Aceptar con diferencias' : 'Aceptar la entrega'}
        </button>
      </div>}
      {model.history.length > 0 && <details className="text-[11px]">
        <summary className="cursor-pointer text-[var(--shell-muted)]">Comparaciones históricas ({model.history.length})</summary>
        <ul className="m-0 mt-1 flex list-none flex-col gap-0.5 p-0">
          {model.history.slice(0, 5).map((r) => <li key={r.id} className="text-[var(--shell-faint)]">
            {new Date(r.at).toLocaleString('es')} · {STATUS_LABEL[r.status]} · {r.viewportWidth} px{r.accepted ? ' · aceptada entonces' : ''} · histórico
          </li>)}
        </ul>
      </details>}
    </> : !loadError && <p role="status" className="text-[11px] text-[var(--shell-muted)]">Cargando el estado de la entrega…</p>}
    <details className="text-[11px]">
      <summary className="cursor-pointer text-[var(--shell-muted)]">Cómo comparar desde el proyecto</summary>
      <p className="mt-1 text-[var(--shell-muted)]">El cliente externo autorizado obtiene el contexto. Desde la raíz del proyecto, la utilidad local compara y envía el recibo a Jav. Jav nunca abre el repositorio.</p>
      <pre className="jav-well mt-1 overflow-x-auto rounded-md p-2 font-mono text-[10px] whitespace-pre">{COMMANDS}</pre>
    </details>
    <button type="button" className="jav-btn self-start" onClick={load} disabled={loading || !connected} aria-label="Actualizar el estado de la entrega">
      <RefreshCw size={12} aria-hidden className={loading ? 'animate-spin motion-reduce:animate-none' : ''} /> Actualizar
    </button>
  </div>;
}
