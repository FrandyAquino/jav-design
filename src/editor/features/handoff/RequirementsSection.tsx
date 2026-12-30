import { CircleDashed, History, Link2, Plus, Trash2, TriangleAlert, UserCheck } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { REQUIREMENT_LIMITS, requirementsKey } from '../../../core/model/devRequirements.ts';
import type { HandoffStatus } from '../../../core/handoff/receipts.ts';
import type { JavNode } from '../../../core/model/types.ts';
import { findResolved } from '../../../core/render/resolve.ts';
import { requestHandoff, sendConfirmedOps } from '../../services/net.ts';
import { useEditor } from '../../state/store.ts';
import { addDraft, draftOf, draftValue, linkableLayers, requirementRows, type DraftRow, type Evidence } from './requirementsModel.ts';

const EVIDENCE: Record<Evidence, { icon: typeof UserCheck; color: string; label: string }> = {
  current: { icon: UserCheck, color: 'text-[var(--shell-ok)]', label: 'Comprobado por una persona en esta revisión' },
  historical: { icon: History, color: 'text-[var(--shell-faint)]', label: 'Comprobado en una revisión anterior · vuelve a comprobarlo' },
  none: { icon: CircleDashed, color: 'text-[var(--shell-faint)]', label: 'Sin comprobar' },
};

/**
 * Requisitos de aceptación del frame entregado (U11). Editar usa las ops de diseño normales; comprobar es una acción
 * humana por el WS del editor que el servidor liga a documento, frame, revisión y lista exacta.
 */
export default function RequirementsSection({ frame, status, fresh, busy, onStatus }: {
  frame: JavNode; status: HandoffStatus | null; fresh: boolean; busy: boolean; onStatus: (s: HandoffStatus, sentFor: unknown) => void;
}) {
  const docId = useEditor((s) => s.docId), page = useEditor((s) => s.pageId), connected = useEditor((s) => s.connected);
  const [draft, setDraft] = useState<{ rows: DraftRow[]; expected: string } | null>(null);
  const [saving, setSaving] = useState(false), [checking, setChecking] = useState<string | null>(null), [error, setError] = useState('');
  const once = useRef(false);
  const headId = useId();
  const rows = requirementRows(frame, status, fresh);
  const stale = !!draft && draft.expected !== requirementsKey(frame);

  const save = () => {
    if (!draft || once.current) return;
    let value;
    try { value = draftValue(draft.rows); } catch (e) { setError((e as Error).message); return; }
    once.current = true; setSaving(true); setError('');
    sendConfirmedOps({ docId, page, intent: 'Requisitos de aceptación', ops: [{ op: 'update', id: frame.id, expectedRequirements: draft.expected, props: { devRequirements: value } }] })
      .then(() => setDraft(null), (e: Error) => setError(e.message))
      .finally(() => { once.current = false; setSaving(false); });
  };
  const check = (requirementId: string, action: 'check' | 'withdraw') => {
    if (!status?.requirementsKey || checking) return;
    setChecking(requirementId); setError('');
    const sent = useEditor.getState().doc;
    requestHandoff({ type: 'handoff:requirement', docId, frameId: frame.id, revision: status.revision, requirementsKey: status.requirementsKey, requirementId, action })
      .then((value) => onStatus(value as HandoffStatus, sent), (e: Error) => setError(e.message))
      .finally(() => setChecking(null));
  };
  const canAct = fresh && !busy && connected && !!status?.requirementsKey && checking === null;
  const reveal = (id: string) => {
    const editor = useEditor.getState();
    if (editor.doc && findResolved(editor.doc, id)) editor.setSelection([id]);
  };
  const edit = (index: number, patch: Partial<DraftRow>) => draft && setDraft({ ...draft, rows: draft.rows.map((r, i) => (i === index ? { ...r, ...patch } : r)) });

  if (draft) {
    const layers = linkableLayers(frame);
    return <section className="flex min-w-0 flex-col gap-2" aria-labelledby={headId} data-jav-requirements="edit">
      <p id={headId} className="text-[12px] leading-[15px] font-semibold text-[var(--shell-ink)]">Requisitos de aceptación · {draft.rows.length}/{REQUIREMENT_LIMITS.max}</p>
      <p className="text-[11px] leading-[14px] text-[var(--shell-muted)]">Frases breves que una persona comprobará en la implementación. Son texto: no ejecutan nada ni dan permisos.</p>
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {draft.rows.map((row, i) => <li key={row.id} className="jav-card flex min-w-0 flex-col gap-1.5 px-2 py-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <input aria-label={`Requisito ${i + 1}`} className="jav-well min-w-0 flex-1 text-[12px]" maxLength={REQUIREMENT_LIMITS.text} value={row.text} disabled={saving}
              placeholder="Ej.: el botón principal se ve sin desplazar" onChange={(e) => edit(i, { text: e.target.value.replace(/[\r\n]+/g, ' ') })}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }} />
            <button type="button" className="jav-btn jav-btn-square" aria-label={`Quitar el requisito ${i + 1}`} data-tip="Quitar" disabled={saving}
              onClick={() => setDraft({ ...draft, rows: draft.rows.filter((_, j) => j !== i) })}><Trash2 size={13} aria-hidden /></button>
          </div>
          <label className="flex min-w-0 items-center gap-1.5 text-[11px] text-[var(--shell-muted)]">
            <Link2 size={12} aria-hidden className="shrink-0" />
            <span className="sr-only">Capa enlazada al requisito {i + 1}</span>
            <select className="jav-well min-w-0 flex-1 text-[11px]" value={row.layer} disabled={saving} onChange={(e) => edit(i, { layer: e.target.value })}>
              <option value="">Sin capa enlazada</option>
              {row.layer && !layers.some((l) => l.id === row.layer) && <option value={row.layer}>Capa no encontrada ({row.layer})</option>}
              {layers.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
            </select>
          </label>
          <span className="self-end text-[10px] text-[var(--shell-faint)] tabular-nums" aria-hidden>{row.text.length}/{REQUIREMENT_LIMITS.text}</span>
        </li>)}
      </ol>
      <button type="button" className="jav-btn self-start" disabled={saving || draft.rows.length >= REQUIREMENT_LIMITS.max} onClick={() => setDraft({ ...draft, rows: addDraft(draft.rows) })}>
        <Plus size={12} aria-hidden /> {draft.rows.length >= REQUIREMENT_LIMITS.max ? `Máximo ${REQUIREMENT_LIMITS.max} requisitos` : 'Añadir requisito'}
      </button>
      {stale && <p role="alert" className="text-[11px] text-[var(--shell-danger)]">Los requisitos cambiaron mientras editabas. Cancela para cargar el cambio recibido.</p>}
      {error && <p role="alert" className="text-[11px] text-[var(--shell-danger)]">{error}</p>}
      <div className="flex gap-2">
        <button type="button" className="jav-btn jav-btn-primary flex-1" disabled={saving || stale || !connected} onClick={save}>{saving ? 'Guardando…' : 'Guardar requisitos'}</button>
        <button type="button" className="jav-btn" disabled={saving} onClick={() => { setDraft(null); setError(''); }}>Cancelar</button>
      </div>
    </section>;
  }

  return <section className="flex min-w-0 flex-col gap-1.5" aria-labelledby={headId} data-jav-requirements="view">
    <div className="flex min-w-0 items-center gap-2">
      <p id={headId} className="flex-1 text-[12px] leading-[15px] font-semibold text-[var(--shell-ink)]">Requisitos de aceptación{rows.length ? ` · ${rows.length}` : ''}</p>
      <button type="button" className="jav-btn" disabled={!connected} onClick={() => { setError(''); setDraft({ rows: draftOf(frame).length ? draftOf(frame) : addDraft([]), expected: requirementsKey(frame) }); }}>
        {rows.length ? 'Editar' : 'Añadir'}
      </button>
    </div>
    {!rows.length ? <p className="text-[11px] leading-[14px] text-[var(--shell-muted)]">Sin requisitos. Añade hasta {REQUIREMENT_LIMITS.max} frases breves para que el cliente externo las reciba con el contexto y una persona las compruebe.</p> : <>
      <ol className="m-0 flex list-none flex-col gap-1.5 p-0" aria-live="polite">
        {rows.map((row) => {
          const ev = EVIDENCE[row.evidence], Icon = ev.icon;
          return <li key={row.req.id} className="flex min-w-0 gap-2" data-jav-requirement={row.req.id} data-evidence={row.evidence} data-link={row.link}>
            <Icon size={13} aria-hidden className={`mt-0.5 shrink-0 ${ev.color}`} />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <p className="text-[12px] leading-[15px] break-words text-[var(--shell-ink)]">{row.req.text}</p>
              <p className="text-[11px] leading-[14px] text-[var(--shell-muted)]">
                {ev.label}{row.at ? ` · ${new Date(row.at).toLocaleString('es')}` : ''}
              </p>
              {row.link === 'linked' && <button type="button" className="jav-btn max-w-full self-start truncate" onClick={() => reveal(row.req.layer!)} data-tip="Seleccionar la capa">
                <Link2 size={12} aria-hidden /> {row.layerName}
              </button>}
              {row.link === 'orphaned' && <p className="flex items-center gap-1 text-[11px] text-[var(--shell-amber)]"><TriangleAlert size={12} aria-hidden /> La capa enlazada ya no está en este frame. Edita el requisito para enlazar otra.</p>}
              {row.evidence !== 'current' ? <button type="button" className="jav-btn self-start" disabled={!canAct}
                onClick={() => check(row.req.id, 'check')} aria-label={`Marcar como comprobado: ${row.req.text}`} data-jav-requirement-action="check">
                {checking === row.req.id ? 'Registrando…' : 'Lo he comprobado'}
              </button> : <button type="button" className="jav-btn self-start" disabled={!canAct}
                onClick={() => check(row.req.id, 'withdraw')} aria-label={`Retirar mi comprobación: ${row.req.text}`} data-jav-requirement-action="withdraw"
                data-tip="Si lo marcaste por error. Las comprobaciones de revisiones anteriores se conservan.">
                {checking === row.req.id ? 'Retirando…' : 'Retirar comprobación'}
              </button>}
            </div>
          </li>;
        })}
      </ol>
      {!fresh && <p role="status" className="text-[11px] text-[var(--shell-muted)]">Estado de los requisitos sin confirmar para este cambio. Se actualiza solo; si falla, usa Reintentar.</p>}
      <p className="text-[11px] leading-[14px] text-[var(--shell-faint)]">Solo una persona marca un requisito. La comparación visual del frame no comprueba requisitos uno a uno y cualquier cambio del diseño deja las comprobaciones como históricas.</p>
    </>}
    {error && <p role="alert" className="text-[11px] text-[var(--shell-danger)]">{error}</p>}
  </section>;
}
