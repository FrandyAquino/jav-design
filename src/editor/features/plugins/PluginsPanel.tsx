import { useEffect, useRef, useState } from "react";
import { PLUGIN_LIMITS, PluginSchema, type PluginInfo, type PluginPermission } from "../../../core/plugins/plugin.ts";
import { pluginList, pluginRequest, type PluginRequest } from "../../services/pluginsClient.ts";
import { useEditor } from "../../state/store.ts";
const field = "w-full rounded-md border border-line bg-field px-3 py-2 text-sm";
const button = "rounded-md border border-line px-3 py-2 text-sm disabled:opacity-40";
const labels: Record<PluginPermission, string> = { "document:read": "Leer el diseño (sin datos privados)", "design:write": "Modificar el diseño" };
export function PluginsPanel({ docId, close, request }: { docId: string; close: () => void; request: PluginRequest }) {
  const [items, setItems] = useState<PluginInfo[]>([]), [selected, setSelected] = useState("");
  const [grants, setGrants] = useState<PluginPermission[]>([]), [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(false), [running, setRunning] = useState(false), [notice, setNotice] = useState("");
  const mounted = useRef(false), locked = useRef(false), dialog = useRef<HTMLDivElement>(null);
  const connected = useEditor(s => s.connected);
  const plugin = items.find(p => p.id === selected);
  const valid = () => mounted.current && useEditor.getState().docId === docId && useEditor.getState().connected;
  const perform = async (work: () => Promise<void>) => {
    if (locked.current || !valid()) return;
    locked.current = true; setBusy(true); setNotice("");
    try { await work(); } catch (error) { if (valid()) setNotice(error instanceof Error ? error.message : "No se pudo completar."); }
    finally { locked.current = false; if (mounted.current) { setBusy(false); setRunning(false); } }
  };
  const load = async () => { const r = await pluginRequest(request, "list"); if (valid()) setItems(pluginList(r.plugins)); };
  useEffect(() => {
    mounted.current = true; dialog.current?.focus(); void perform(load);
    const off = useEditor.subscribe(s => { if (s.docId !== docId || !s.connected) close(); });
    return () => { mounted.current = false; off(); void request("cancel").catch(() => {}); };
  }, [docId, request, close]);
  useEffect(() => { setGrants([]); setApproved(false); }, [selected, plugin?.hash]);
  const install = async (file?: File) => {
    if (!file) return;
    await perform(async () => {
      if (file.size > PLUGIN_LIMITS.package) throw new Error("El archivo de plugin supera 192 KiB.");
      const parsed = PluginSchema.parse(JSON.parse(await file.text()));
      if (!valid()) return;
      if (items.some(p => p.id === parsed.id)) throw new Error("Elimina primero la versión instalada de ese plugin.");
      const r = await pluginRequest(request, "install", { plugin: parsed });
      if (valid()) { setItems(pluginList(r.plugins)); setSelected(parsed.id); setNotice("Plugin instalado. Revisa los permisos antes de ejecutarlo."); }
    });
  };
  return <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-3" onPointerDown={e => { if (e.target === e.currentTarget && !busy) close(); }}>
    <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="plugins-title" onPaste={e => e.stopPropagation()} className="flex max-h-[90vh] w-[min(640px,100%)] flex-col rounded-xl border border-line bg-panel text-fg shadow-xl" onKeyDown={e => {
      e.stopPropagation(); if (e.key === "Escape" && !busy) close();
      if (e.key === "Tab" && dialog.current) { const controls = [...dialog.current.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled)')]; const index = controls.indexOf(document.activeElement as HTMLElement); if (controls.length && ((e.shiftKey && index <= 0) || (!e.shiftKey && index === controls.length - 1))) { e.preventDefault(); controls[e.shiftKey ? controls.length - 1 : 0]?.focus(); } }
    }}>
      <div className="flex items-center justify-between border-b border-line px-5 py-3"><h2 id="plugins-title" className="font-semibold">Plugins</h2><button type="button" disabled={busy} onClick={close} className={button}>Cerrar</button></div>
      <div className="space-y-4 overflow-y-auto p-5">
        <p className="text-sm text-muted">Instala un archivo de plugin Jav. Se ejecuta aislado, sin red ni acceso a tus archivos. Los permisos se aprueban para cada ejecución.</p>
        <label className="block text-sm">Instalar plugin (.json)<input className={`${field} mt-1`} type="file" accept=".json,application/json" disabled={busy || !connected} onChange={e => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ""; void install(file); }} /></label>
        {items.length ? <label className="block text-sm">Plugin<select className={`${field} mt-1`} value={selected} disabled={busy} onChange={e => setSelected(e.target.value)}><option value="">Elige un plugin</option>{items.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}</select></label> : <p className="text-sm text-muted">No hay plugins instalados.</p>}
        {plugin ? <>
          <p className="break-all text-xs text-muted">API {plugin.apiVersion} · SHA-256 {plugin.hash}</p>
          <fieldset disabled={busy} className="space-y-2"><legend className="mb-2 text-sm font-medium">Permisos para esta ejecución</legend>{plugin.permissions.map(permission => <label key={permission} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={grants.includes(permission)} onChange={e => { setGrants(current => e.target.checked ? [...current, permission] : current.filter(p => p !== permission)); setApproved(false); }} />{labels[permission]}</label>)}</fieldset>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" disabled={busy} checked={approved} onChange={e => setApproved(e.target.checked)} />Apruebo ejecutar esta versión con los permisos seleccionados.</label>
          <div className="flex flex-wrap gap-2"><button type="button" className={`${button} bg-accent text-white`} disabled={busy || !connected || !approved} onClick={() => void perform(async () => { setRunning(true); setApproved(false); const r = await pluginRequest(request, "run", { pluginId: plugin.id, hash: plugin.hash, grants, docId }); if (valid()) setNotice(`${String(r.message)} · ${String(r.applied)} operaciones aplicadas.`); })}>Ejecutar</button><button type="button" className={button} disabled={busy} onClick={() => void perform(async () => { const r = await pluginRequest(request, "remove", { pluginId: plugin.id }); if (valid()) { setItems(pluginList(r.plugins)); setSelected(""); } })}>Eliminar plugin</button>{running ? <button type="button" className={button} onClick={() => void request("cancel").catch(() => {})}>Cancelar ejecución</button> : null}</div>
        </> : null}
        {notice ? <p role="status" className="whitespace-pre-wrap text-sm">{notice}</p> : null}
      </div>
    </div>
  </div>;
}
