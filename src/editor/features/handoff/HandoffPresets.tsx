import { Bookmark, Trash2, TriangleAlert } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { requirementsKey } from '../../../core/model/devRequirements.ts';
import { locate } from '../../../core/model/tree.ts';
import type { JavNode } from '../../../core/model/types.ts';
import type { FormatTicket } from './formatGate.ts';
import { sendConfirmedOps } from '../../services/net.ts';
import { useEditor } from '../../state/store.ts';
import { loadPresets, PRESET_LIMITS, presetFromCurrent, removePreset, reviewPreset, savePreset, storePresets, type PresetFormat, type PresetStore } from './handoffPresets.ts';

const FORMAT_LABEL: Record<PresetFormat, string> = { 'html-css': 'HTML + CSS', 'react-tailwind': 'React + Tailwind' };
const newId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).replace(/[^a-z0-9-]/gi, '').slice(0, 36);

/**
 * Presets de entrega (U14). Cargar uno solo abre la revisión: el formato es local y el checklist se escribe en el
 * frame actual con una op atómica y solo si la persona lo marca y confirma. Nunca cambia el destino, el proveedor
 * ni las comprobaciones humanas.
 */
export default function HandoffPresets({ frame, format, formatTicket, formatInvalidate, onFormat }: {
  frame: JavNode; format: PresetFormat; formatTicket: () => FormatTicket; formatInvalidate: () => void;
  /** `false` si el destino cambió o hubo una elección manual desde el ticket: entonces no toca el formato. */
  onFormat: (ticket: FormatTicket, f: PresetFormat) => boolean;
}) {
  const doc = useEditor((s) => s.doc), docId = useEditor((s) => s.docId), page = useEditor((s) => s.pageId), connected = useEditor((s) => s.connected);
  const [store, setStore] = useState<PresetStore>(loadPresets);
  const [picked, setPicked] = useState('');
  const [name, setName] = useState('');
  const [writeChecklist, setWriteChecklist] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  // Lista que la persona vio al revisar: si cambia antes de aplicar, la revisión es obsoleta.
  const [seenKey, setSeenKey] = useState<string | null>(null);
  const once = useRef(false);
  const selectId = useId(), nameId = useId();
  const preset = store.presets.find((p) => p.id === picked) ?? null;
  const review = preset && doc ? reviewPreset(preset, { docId, frame, format, doc }) : null;
  const stale = !!review && seenKey !== null && seenKey !== requirementsKey(frame);
  const selectRef = useRef<HTMLSelectElement>(null);
  // El selector está deshabilitado mientras se aplica: el foco vuelve cuando deja de estarlo.
  const refocus = useRef(false);
  // Al desmontar (plegar la entrega, cambiar de destino) una confirmación pendiente ya no toca el formato.
  useEffect(() => formatInvalidate, [formatInvalidate]);
  useEffect(() => { if (!busy && refocus.current) { refocus.current = false; selectRef.current?.focus(); } }, [busy]);

  const notice = (ok: string, err = '') => { setMessage(ok); setError(err); };
  /** Escribe primero y solo entonces cambia la vista: un fallo deja el almacén y la revisión como estaban. */
  const persist = (next: PresetStore | null, ok: string): boolean => {
    if (!next) { notice('', 'El preset no cabe en el espacio local (16 KiB). Borra otro preset o acorta el checklist; no se cambió nada.'); return false; }
    if (!storePresets(next)) { notice('', 'No se pudo guardar en este navegador. Los presets no cambiaron.'); return false; }
    setStore(next); notice(ok); return true;
  };
  /** Abrir o cerrar la revisión no toca los avisos: los limpia la siguiente acción de la persona. */
  const pick = (id: string) => { setPicked(id); setWriteChecklist(false); setSeenKey(id ? requirementsKey(frame) : null); };
  const save = () => {
    if (!doc || !name.trim()) return;
    const p = presetFromCurrent({ name, docId, frame, format, id: newId(), doc });
    if (persist(savePreset(store.corrupt ? { presets: [], corrupt: false } : store, p), `Preset «${p.name}» guardado en este equipo.`)) setName('');
  };
  const apply = () => {
    if (!review || !preset || once.current || stale) return;
    const live = useEditor.getState();
    if (live.docId !== docId || !live.doc || requirementsKey(locate(live.doc, frame.id)?.node) !== seenKey) { notice('', 'La entrega cambió durante la revisión. Vuelve a elegir el preset.'); return; }
    const ops = writeChecklist && review.checklistOps ? [review.checklistOps] : [];
    const target = preset.format, changeFormat = review.formatChange;
    if (!ops.length) { const done = onFormat(formatTicket(), target); notice(!done ? 'No se aplicó: hubo una elección más reciente.' : changeFormat ? 'Formato aplicado. El frame no cambió.' : 'Nada que aplicar.'); pick(''); selectRef.current?.focus(); return; }
    // El formato solo cambia tras la confirmación del checklist: nunca un preset aplicado a medias.
    // El ticket se toma al enviar: si mientras tanto cambia la entrega o eliges otro formato, esa elección manda.
    const ticket = formatTicket();
    once.current = true; setBusy(true); notice('');
    sendConfirmedOps({ docId, page, intent: 'Aplicar preset de entrega', ops })
      .then(() => {
        // Toda aplicación pasa por la puerta, también si el formato coincidía al enviar: otra petición pudo cambiarlo.
        const kept = !onFormat(ticket, target);
        notice(kept ? 'Checklist aplicado. El formato no cambió: hubo una elección o una petición más reciente, o cambió la entrega, mientras se confirmaba.' : 'Preset aplicado. Puedes deshacer el checklist con ⌘Z.');
        pick(''); refocus.current = true;
      },
        (e: Error) => notice('', `No se aplicó el preset (${e.message}). Si el resultado es dudoso, revisa los requisitos del frame antes de volver a aplicar; no se reintenta solo.`))
      .finally(() => { once.current = false; setBusy(false); });
  };
  const cancel = () => { pick(''); notice(''); selectRef.current?.focus(); };

  return <section className="flex min-w-0 flex-col gap-1.5" aria-label="Presets de entrega" data-jav-handoff-presets="">
    <p className="flex items-center gap-1.5 text-[12px] leading-[15px] font-semibold text-[var(--shell-ink)]"><Bookmark size={12} aria-hidden /> Presets de entrega</p>
    {store.corrupt && <div role="alert" className="flex items-start gap-2 text-[11px] text-[var(--shell-amber)]">
      <TriangleAlert size={12} aria-hidden className="mt-0.5 shrink-0" />
      <span className="flex-1">Los presets guardados están dañados o son de otra versión y se ignoraron.</span>
      <button type="button" className="jav-btn" onClick={() => persist({ presets: [], corrupt: false }, 'Presets restablecidos.')}>Restablecer</button>
    </div>}
    {store.presets.length > 0 ? <div className="flex min-w-0 items-center gap-1.5">
      <label htmlFor={selectId} className="sr-only">Preset de entrega</label>
      <select id={selectId} className="jav-well min-w-0 flex-1 text-[12px]" value={picked} disabled={busy} ref={selectRef} onChange={(e) => { notice(''); pick(e.target.value); }} data-jav-preset-select="">
        <option value="">Elegir un preset…</option>
        {store.presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      {preset && <button type="button" className="jav-btn jav-btn-square" aria-label={`Borrar el preset «${preset.name}»`} data-tip="Borrar preset" disabled={busy}
        onClick={() => { if (persist(removePreset(store, preset.id), `Preset «${preset.name}» borrado.`)) { pick(''); selectRef.current?.focus(); } }}><Trash2 size={13} aria-hidden /></button>}
    </div> : !store.corrupt && <p className="text-[11px] leading-[14px] text-[var(--shell-muted)]">Sin presets. Guarda el formato y el checklist actuales para repetirlos en otra entrega.</p>}

    {review && preset && <div className="jav-card flex min-w-0 flex-col gap-1.5 px-2.5 py-2" data-jav-preset-review="" role="group" aria-label={`Revisión del preset «${preset.name}»`}>
      <p className="text-[11px] font-semibold text-[var(--shell-ink)]">Revisa antes de aplicar</p>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 text-[11px] leading-[14px]">
        <dt className="text-[var(--shell-faint)]">Raíz</dt>
        <dd className="m-0 min-w-0 break-words text-[var(--shell-ink)]" data-jav-preset-root={review.root}>
          {frame.name ?? frame.id}{review.root === 'other' && <span className="text-[var(--shell-amber)]"> · se guardó para otro frame o documento; se usará este</span>}
        </dd>
        <dt className="text-[var(--shell-faint)]">Formato</dt>
        <dd className="m-0 text-[var(--shell-ink)]">{FORMAT_LABEL[preset.format]}{review.formatChange ? ` (ahora ${FORMAT_LABEL[format]})` : ' · sin cambios'}</dd>
        <dt className="text-[var(--shell-faint)]">Mapeos</dt>
        <dd className="m-0 text-[var(--shell-ink)]" data-jav-preset-mappings={review.mappings}>
          {review.mappings === 'same' ? 'Code Connect igual que al guardar' : <span className="text-[var(--shell-amber)]">Code Connect cambió desde que se guardó. Revísalo en cada componente; el preset no lo modifica.</span>}
        </dd>
        <dt className="text-[var(--shell-faint)]">Checklist</dt>
        <dd className="m-0 min-w-0 text-[var(--shell-ink)]">
          {preset.checklist.length ? <ul className="m-0 list-disc pl-4">{preset.checklist.map((t, i) => <li key={i} className="break-words">{t}</li>)}</ul> : 'Sin checklist'}
        </dd>
        <dt className="text-[var(--shell-faint)]">Destino</dt>
        <dd className="m-0 text-[var(--shell-muted)]">Lo decide el cliente externo autorizado al leer el contexto. El preset no elige proveedor ni concede permisos.</dd>
      </dl>
      {review.checklistOps && <label className="flex items-start gap-2 text-[11px] text-[var(--shell-ink)]">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={writeChecklist} disabled={busy} onChange={(e) => setWriteChecklist(e.target.checked)} data-jav-preset-write="" />
        <span>Escribir el checklist como requisitos de este frame{review.invalidatesChecks && <span className="text-[var(--shell-amber)]"> · sustituye los requisitos actuales y sus comprobaciones quedarán históricas</span>}</span>
      </label>}
      {!review.formatChange && !review.checklistOps && <p className="text-[11px] text-[var(--shell-muted)]">Coincide con la entrega actual: no hay nada que aplicar.</p>}
      {stale && <p role="alert" className="text-[11px] text-[var(--shell-danger)]">Los requisitos del frame cambiaron durante la revisión. Vuelve a elegir el preset.</p>}
      <div className="flex gap-2">
        <button type="button" className="jav-btn jav-btn-primary flex-1" data-jav-preset-apply=""
          disabled={busy || stale || (writeChecklist && !connected) || (!review.formatChange && !(writeChecklist && review.checklistOps))} onClick={apply}>
          {busy ? 'Aplicando…' : 'Aplicar'}
        </button>
        <button type="button" className="jav-btn" disabled={busy} onClick={cancel}>Cancelar</button>
      </div>
    </div>}

    {!preset && <div className="flex min-w-0 items-center gap-1.5">
      <label htmlFor={nameId} className="sr-only">Nombre del preset</label>
      <input id={nameId} className="jav-well min-w-0 flex-1 text-[12px]" maxLength={PRESET_LIMITS.name} placeholder="Nombre del preset" value={name} disabled={busy}
        onChange={(e) => { setName(e.target.value); if (error) notice(''); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }} />
      <button type="button" className="jav-btn" disabled={busy || !name.trim()} onClick={save} data-jav-preset-save="">Guardar</button>
    </div>}
    {error && <p role="alert" className="text-[11px] text-[var(--shell-danger)]">{error}</p>}
    {message && <p role="status" className="text-[11px] text-[var(--shell-muted)]">{message}</p>}
    <p className="text-[10px] leading-3 text-[var(--shell-faint)]">Se guardan solo en este equipo: formato, checklist y una huella de los mapeos. Sin rutas, claves ni comprobaciones.</p>
  </section>;
}
