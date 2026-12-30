import { useEffect, useRef, useState } from 'react';
import type { RegistryPreviewView, RegistrySubscriptionView } from '../../../core/registries/protocol.ts';
import { requestRegistry } from '../../services/net.ts';
import { runRegistryJob } from '../../services/registryClient.ts';
import { refreshLibraries } from '../../state/libraries.ts';
import { useEditor } from '../../state/store.ts';
import RegistryCatalog from './RegistryCatalog.tsx';
import RegistryPreview from './RegistryPreview.tsx';
import RegistrySubscriptions from './RegistrySubscriptions.tsx';
import RegistrySettings from './RegistrySettings.tsx';
import { registrySelection, REGISTRY_BUTTON as button, REGISTRY_INPUT as input, type CatalogView, type OriginView } from './model.ts';

export default function RegistriesDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), inputRef = useRef<HTMLInputElement>(null);
  const alive = useRef(true), pending = useRef(false), applying = useRef(false), generation = useRef(0), controller = useRef<AbortController | null>(null);
  const [tab, setTab] = useState<'import' | 'kits' | 'settings'>('import');
  const [url, setUrl] = useState(''), [name, setName] = useState(''), [catalog, setCatalog] = useState<CatalogView | null>(null), [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState<RegistryPreviewView | null>(null), [items, setItems] = useState<RegistrySubscriptionView[]>([]), [origins, setOrigins] = useState<OriginView[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const close = () => { if (applying.current) return; controller.current?.abort(); void requestRegistry('cancel').catch(() => {}); onClose(); };
  const refresh = async () => {
    const result = await requestRegistry('list');
    if (alive.current) { setItems(result.subscriptions as RegistrySubscriptionView[]); setOrigins(result.origins as OriginView[]); }
  };
  useEffect(() => {
    const initial = document.activeElement;
    alive.current = true; dialog.current?.showModal(); inputRef.current?.focus();
    void refresh().then(() => requestRegistry('poll')).catch(e => { if (alive.current) setError(e instanceof Error ? e.message : 'No se pudieron cargar los registries.'); });
    let identity = useEditor.getState();
    const unsub = useEditor.subscribe(state => {
      if (state.docId === identity.docId && state.doc === identity.doc && state.connected === identity.connected) return;
      const changed = state.docId !== identity.docId || state.doc !== identity.doc || !state.connected; identity = state;
      if (!changed || applying.current) return;
      generation.current++; controller.current?.abort(); pending.current = false; setBusy(false); setPreview(null);
      setNotice('El documento o la conexión cambió. Vuelve a comprobar antes de importar o sincronizar.');
    });
    return () => { alive.current = false; generation.current++; controller.current?.abort(); unsub(); if (initial instanceof HTMLElement && initial.isConnected) initial.focus(); };
  }, []);
  const run = async (action: string, params: Record<string, unknown> = {}): Promise<unknown> => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(''); setNotice('');
    const g = ++generation.current; const abort = new AbortController(); controller.current = abort;
    applying.current = ['install', 'configure', 'disconnect'].includes(action);
    try {
      const result = ['catalog', 'prepare', 'check', 'rollback'].includes(action)
        ? await runRegistryJob(requestRegistry, action, params, abort.signal)
        : await requestRegistry(action, params);
      if (!alive.current || generation.current !== g) return;
      if (action === 'catalog') { const next = result as CatalogView; setCatalog(next); setSelected(next.individual && next.items[0] ? [next.items[0].name] : []); setName(next.name); setPreview(null); }
      if (['prepare', 'check', 'rollback', 'resolve'].includes(action)) { setPreview(result as RegistryPreviewView); setTab('import'); }
      if (action === 'install') {
        setPreview(null); setNotice('Kit guardado. Abre Librerías compartidas para insertar sus componentes por clic o arrastre.');
        const consumers = (result as { consumers?: {ok:boolean;error?:string}[] }).consumers ?? [];
        if (consumers.some(c => !c.ok)) setNotice('Kit guardado. Algunos documentos conservan cambios pendientes; revisa sus conflictos antes de actualizarlos.');
        await refreshLibraries();
      }
      if (['install', 'configure', 'disconnect'].includes(action)) await refresh();
      return result;
    } catch (e) {
      if (!alive.current || generation.current !== g) return;
      setError(e instanceof Error ? e.message : 'No se pudo completar la operación del registry.');
      if (action === 'install') { setPreview(null); setNotice('Comprueba el estado instalado antes de preparar otra operación. Una escritura sin confirmación no se repite automáticamente.'); await refresh().catch(() => {}); }
    } finally {
      if (generation.current === g) { pending.current = false; applying.current = false; controller.current = null; if (alive.current) setBusy(false); }
    }
  };
  const prepare = () => {
    try {
      if (!catalog) return;
      const references = registrySelection(selected).map(item => catalog.itemUrls[item]);
      if (references.some(ref => !ref)) throw new Error('El catálogo no indica una URL para cada elemento seleccionado.');
      void run('prepare', { references, name: name.trim() || catalog.name });
    } catch (e) { setError(e instanceof Error ? e.message : 'Selección inválida.'); }
  };
  return <dialog ref={dialog} aria-labelledby="registries-title" data-jav-registries="" className="m-auto flex max-h-[90dvh] w-[min(1000px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl border border-line bg-panel p-0 text-fg shadow-2xl backdrop:bg-black/50" onCancel={e => { e.preventDefault(); close(); }} onClick={e => { if (e.target === e.currentTarget) { const r = e.currentTarget.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close(); } }}>
    <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line p-4"><div><h2 id="registries-title" className="text-sm font-semibold">Registries de shadcn</h2><p className="mt-1 text-xs text-muted">Convierte componentes en capas editables y conserva el vínculo con su origen.</p></div><button className={button} disabled={busy && applying.current} onClick={close}>Cerrar</button></header>
    <nav aria-label="Secciones de registries" className="flex shrink-0 flex-wrap gap-2 border-b border-line px-4 py-2">{([['import','Importar y revisar'],['kits','Kits sincronizados'],['settings','Orígenes y tokens']] as const).map(([value, label]) => <button key={value} className={`${button} aria-pressed:border-transparent aria-pressed:bg-panel-hi aria-pressed:font-medium`} disabled={busy} aria-pressed={tab === value} onClick={() => { setTab(value); if (value !== 'settings') void refresh().catch(() => {}); }}>{label}</button>)}</nav>
    <div className="min-h-0 space-y-4 overflow-auto p-4">
      {error && <p role="alert" className="rounded-md border border-danger/30 p-3 text-xs text-danger">{error}</p>}{notice && <p role="status" className="text-xs text-muted">{notice}</p>}
      {busy && <div role="status" className="flex flex-wrap items-center gap-2 text-xs text-muted"><span>{applying.current ? 'Confirmando cambios…' : 'Preparando el registry y sus muestras…'}</span>{!applying.current && <button className={button} onClick={() => controller.current?.abort()}>Cancelar trabajo</button>}</div>}
      {tab === 'import' && <>
        <form onSubmit={e => { e.preventDefault(); void run('catalog', { url }); }} className="space-y-2">
          <label className="grid gap-1 text-xs">URL o elemento @namespace/nombre<input ref={inputRef} className={input} value={url} onChange={e => { setUrl(e.target.value); setPreview(null); setCatalog(null); setSelected([]); }} maxLength={2048} spellCheck={false} disabled={busy} placeholder="https://ejemplo.com/r/registry.json" required /></label>
          <div className="flex flex-wrap gap-2"><button className={button} disabled={busy || !url.trim()}>Explorar registry</button>{origins.map(origin => <button type="button" key={origin.id} className={button} disabled={busy} onClick={() => { setUrl(origin.url); setPreview(null); setCatalog(null); setSelected([]); void run('catalog', { url: origin.url }); }}>{origin.name}</button>)}</div>
        </form>
        {catalog && <><label className="grid gap-1 text-xs">Nombre del kit<input className={input} maxLength={100} value={name} onChange={e => { setName(e.target.value); setPreview(null); }} disabled={busy} /></label><RegistryCatalog catalog={catalog} selected={selected} busy={busy} select={selection => { setSelected(selection); setPreview(null); }} prepare={prepare} /></>}
        {preview && <RegistryPreview preview={preview} busy={busy} resolve={resolutions => { void run('resolve', { token: preview.token, resolutions }); }} install={acceptPartial => { void run('install', { token: preview.token, acceptPartial }); }} />}
      </>}
      {tab === 'kits' && <RegistrySubscriptions items={items} busy={busy} act={run} />}
      {tab === 'settings' && <RegistrySettings />}
    </div>
  </dialog>;
}
