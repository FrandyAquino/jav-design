import { useEffect, useRef, useState } from 'react';
import { requestRegistry } from '../../services/net.ts';
import { REGISTRY_BUTTON as button, REGISTRY_INPUT as input, type OriginView } from './model.ts';

/** Las claves solo viven en el borrador de este formulario y se borran tras confirmar. */
export default function RegistrySettings() {
  const [origins, setOrigins] = useState<OriginView[]>([]);
  const [id, setId] = useState(''), [name, setName] = useState(''), [url, setUrl] = useState('');
  const [namespace, setNamespace] = useState(''), [template, setTemplate] = useState(''), [token, setToken] = useState('');
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState(''); const pending = useRef(false), alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    void requestRegistry('list').then(r => { if (alive.current) setOrigins(r.origins as OriginView[]); }).catch(e => { if (alive.current) setError(e instanceof Error ? e.message : 'No se pudieron cargar los orígenes.'); });
    return () => { alive.current = false; };
  }, []);
  const reset = () => { setId(''); setName(''); setUrl(''); setNamespace(''); setTemplate(''); setToken(''); setRemove(''); };
  const choose = (origin: OriginView) => { setId(origin.id); setName(origin.name); setUrl(origin.url); setNamespace(origin.namespace ?? ''); setTemplate(origin.template ?? ''); setToken(''); setRemove(''); setError(''); setNotice(''); };
  const save = async (clearToken = false, deleting = false) => {
    if (pending.current) return; pending.current = true; setBusy(true); setError(''); setNotice('');
    try {
      const settings = deleting ? { id, remove: true } : { ...(id ? { id } : {}), name, url, namespace: namespace || undefined, template: template || undefined, ...(clearToken ? { token: null } : token ? { token } : {}) };
      const r = await requestRegistry('settings', { settings });
      if (!alive.current) return;
      setOrigins(r.origins as OriginView[]); setToken(''); setNotice(deleting ? 'Origen eliminado. Los kits instalados se conservan.' : clearToken ? 'Token eliminado.' : 'Origen guardado. La clave no se muestra ni se comparte con agentes.');
      if (deleting) reset();
    } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : 'No se pudieron guardar los ajustes.'); }
    finally { pending.current = false; if (alive.current) setBusy(false); }
  };
  let recipient = '';
  try { const parsed = new URL(url); if (parsed.protocol === 'https:') recipient = parsed.origin; } catch { /* La validación final pertenece al servidor. */ }
  const selected = origins.find(o => o.id === id);
  return <section aria-label="Orígenes y tokens de registries" className="space-y-3">
    <p className="text-xs text-muted">Conecta varios orígenes y namespaces. Los tokens privados son opcionales y solo se envían al origen HTTPS indicado.</p>
    {origins.length > 0 && <div className="flex flex-wrap gap-2">{origins.map(origin => <button key={origin.id} type="button" className={button} disabled={busy} aria-pressed={origin.id === id} onClick={() => choose(origin)}>{origin.name}{origin.configured ? ' · token guardado' : ''}</button>)}</div>}
    <form className="grid gap-2" onSubmit={e => { e.preventDefault(); void save(); }}>
      <label className="grid gap-1 text-xs">Nombre<input className={input} maxLength={120} value={name} onChange={e => setName(e.target.value)} disabled={busy} required /></label>
      <label className="grid gap-1 text-xs">URL del catálogo o elemento<input className={input} type="url" placeholder="https://ejemplo.com/r/registry.json" maxLength={2048} value={url} onChange={e => setUrl(e.target.value)} disabled={busy} required /></label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 text-xs">Namespace (opcional)<input className={input} placeholder="@equipo" value={namespace} maxLength={65} onChange={e => setNamespace(e.target.value)} disabled={busy} /></label>
        <label className="grid gap-1 text-xs">Plantilla de elementos<input className={input} placeholder="https://ejemplo.com/r/{name}.json" value={template} maxLength={2048} onChange={e => setTemplate(e.target.value)} disabled={busy} /></label>
      </div>
      <label className="grid gap-1 text-xs">{selected?.configured ? 'Reemplazar token Bearer (opcional)' : 'Token Bearer (opcional)'}<input className={input} type="password" autoComplete="new-password" spellCheck={false} value={token} maxLength={4096} onChange={e => setToken(e.target.value)} disabled={busy} /></label>
      <p className="break-all text-xs text-muted">{recipient ? `El token se enviará exclusivamente a ${recipient}.` : 'Introduce un origen HTTPS válido antes de guardar un token.'} Dejar vacío conserva la clave solo si se mantiene el mismo origen.</p>
      <div className="flex flex-wrap gap-2"><button className={button} disabled={busy || !name.trim() || !recipient}>{busy ? 'Guardando…' : 'Guardar origen'}</button><button type="button" className={button} disabled={busy} onClick={reset}>Nuevo origen</button>{selected?.configured && <button type="button" className={button} disabled={busy} onClick={() => void save(true)}>Borrar token</button>}</div>
    </form>
    {id && <div><button type="button" className={button} disabled={busy} onClick={() => setRemove(id)}>Eliminar origen…</button>{remove === id && <div className="mt-2 flex flex-wrap items-center gap-2 text-xs"><span>Los kits y sus componentes se conservarán.</span><button className={button} disabled={busy} onClick={() => void save(false, true)}>Confirmar eliminación</button><button className={button} disabled={busy} onClick={() => setRemove('')}>Cancelar</button></div>}</div>}
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}{notice && <p role="status" className="text-xs text-muted">{notice}</p>}
  </section>;
}
