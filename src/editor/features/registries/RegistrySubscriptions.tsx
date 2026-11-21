import { useState } from 'react';
import type { RegistrySubscriptionView } from '../../../core/registries/protocol.ts';
import { REGISTRY_BUTTON as button } from './model.ts';
export default function RegistrySubscriptions({ items, busy, act }: { items: RegistrySubscriptionView[]; busy: boolean; act: (action: string, params: Record<string, unknown>) => Promise<unknown> }) {
  const [confirm, setConfirm] = useState(''), [history, setHistory] = useState<{ id: string; revisions: { hash: string; createdAt: string }[] } | null>(null);
  const [selected, setSelected] = useState('');
  return <section aria-label="Kits sincronizados" className="space-y-3">
    <h3 className="text-sm font-semibold">Kits sincronizados</h3>
    {!items.length && <p className="text-xs text-muted">Todavía no has importado registries. Los kits aparecerán también en Librerías compartidas.</p>}
    {items.map(item => <article key={item.id} className="space-y-2 rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-center gap-2"><strong className="text-sm">{item.name}</strong><span className="text-xs text-muted">{item.policy === 'paused' ? 'Pausado' : item.policy === 'automatic' ? 'Automático seguro' : 'Solo avisar'}{item.pinnedHash ? ' · revisión fijada' : ''}</span></div>
      <p className="break-all text-xs text-muted">{item.url}</p><p className="text-xs text-muted">Instalada: {item.installedHash.slice(0, 12)}{item.availableHash ? ` · Disponible: ${item.availableHash.slice(0, 12)}` : ''}</p>
      {item.lastCheckedAt && <p className="text-xs text-muted">Última consulta: {new Date(item.lastCheckedAt).toLocaleString()}</p>}{item.error && <p className="text-xs text-danger">{item.error}</p>}
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={busy} onClick={() => void act('check', { id: item.id })}>Sincronizar ahora</button>
        <label className="flex items-center gap-1 text-xs">Actualizaciones<select className="rounded-md border border-line bg-field p-1.5" aria-label={`Actualizaciones de ${item.name}`} value={item.policy} disabled={busy} onChange={e => void act('configure', { id: item.id, revision: item.revision, patch: { policy: e.target.value } })}><option value="notify">Solo avisar</option><option value="automatic">Aplicar compatibles</option><option value="paused">Pausar</option></select></label>
        <button className={button} disabled={busy} onClick={() => void act('configure', { id: item.id, revision: item.revision, patch: { pinnedHash: item.pinnedHash ? null : item.installedHash } })}>{item.pinnedHash ? 'Quitar revisión fija' : 'Fijar revisión'}</button>
        <button className={button} disabled={busy} onClick={() => { void act('history', { id: item.id }).then(result => { if (!result) return; setHistory({ id: item.id, revisions: (result as {revisions:{hash:string;createdAt:string}[]}).revisions }); setSelected(''); }); }}>Revisiones anteriores</button>
        <button className={button} disabled={busy} onClick={() => setConfirm(item.id)}>Desconectar…</button>
      </div>
      {history?.id === item.id && <div className="flex flex-wrap items-center gap-2"><select aria-label="Revisión a recuperar" className="max-w-full rounded-md border border-line bg-field p-2 text-xs" disabled={busy} value={selected} onChange={e => setSelected(e.target.value)}><option value="">Seleccionar revisión…</option>{history.revisions.map(r => <option key={r.hash} value={r.hash}>{r.hash.slice(0, 12)} · {new Date(r.createdAt).toLocaleString()}</option>)}</select><button className={button} disabled={busy || !selected} onClick={() => void act('rollback', { id: item.id, hash: selected })}>Previsualizar recuperación</button></div>}
      {confirm === item.id && <div className="flex flex-wrap items-center gap-2 text-xs"><span>Se conservarán el kit y los componentes usados.</span><button className={button} disabled={busy} onClick={() => { void act('disconnect', { id: item.id, revision: item.revision }).then(() => setConfirm('')); }}>Desconectar origen</button><button className={button} disabled={busy} onClick={() => setConfirm('')}>Cancelar</button></div>}
    </article>)}
  </section>;
}
