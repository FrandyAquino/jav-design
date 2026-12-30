import { panelField } from "../../ui/panelControls.ts";
import interFont from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?inline';
import { useEffect, useState } from 'react';
import type { RegistryPreviewView } from '../../../core/registries/protocol.ts';
import type { RegistryResolution } from '../../../core/registries/types.ts';
import { exportHtml } from '../../../core/export/exportHtml.ts';
import { iconRefsIn } from '../../../core/render/iconRefs.ts';
import { preloadIconGlyphs } from '../../../core/render/iconSets.ts';
import { compatibilityLabel, REGISTRY_BUTTON as button } from './model.ts';

export default function RegistryPreview({ preview, busy, resolve, install }: { preview: RegistryPreviewView; busy: boolean; resolve: (resolutions: Record<string, RegistryResolution>) => void; install: (acceptPartial: boolean) => void }) {
  const [selected, setSelected] = useState(0), [html, setHtml] = useState(''), [renderError, setRenderError] = useState('');
  const [accept, setAccept] = useState(false), [resolutions, setResolutions] = useState<Record<string, RegistryResolution>>({});
  const item = preview.items[selected];
  useEffect(() => { setSelected(0); setAccept(false); setResolutions({}); }, [preview.token]);
  useEffect(() => {
    let active = true; setHtml(''); setRenderError('');
    if (!item?.componentId) return;
    const roots = preview.document.pages.flatMap(page => page.children);
    void preloadIconGlyphs(iconRefsIn(preview.document, roots)).then(icons => {
      const source = exportHtml(preview.document, { id: item.componentId }, 'none', icons);
      // El iframe no ejecuta ni pide recursos. La vista se genera desde capas validadas, no desde TSX remoto.
      const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; script-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'">`;
      const font = `<style>@font-face{font-family:Inter;src:url(${interFont}) format('woff2');font-weight:100 900;font-style:normal}@font-face{font-family:"Inter Variable";src:url(${interFont}) format('woff2');font-weight:100 900;font-style:normal}</style>`;
      if (active) setHtml(source.replace(/<head>/i, `<head>${csp}${font}`));
    }).catch(() => { if (active) setRenderError('No se pudo dibujar la vista nativa. Revisa la conversión antes de importar.'); });
    return () => { active = false; };
  }, [preview.document, item]);
  const partial = preview.items.some(value => value.compatibility !== 'compatible');
  const conflicts = [...preview.conflicts, ...preview.consumers.flatMap(consumer => consumer.conflicts)];
  const unresolved = conflicts.filter(c => !resolutions[c.id]);
  return <section aria-label="Vista previa del registry" className="space-y-4 border-t border-line pt-4">
    <div><h3 className="text-sm font-semibold">{preview.name}</h3><p className="break-all text-xs text-muted">Revisión {preview.hash.slice(0, 12)} · {preview.changed ? 'Cambios preparados' : 'Sin cambios en el kit'}</p></div>
    <div className="flex flex-wrap gap-2">{preview.items.map((entry, index) => <button key={entry.url} className={button} aria-pressed={index === selected} onClick={() => setSelected(index)}>{entry.name} · {compatibilityLabel[entry.compatibility]}</button>)}</div>
    {item && <>
      <p className="text-xs text-muted">{item.nodes} capas nativas · {item.author ?? 'Autor no declarado'} · {item.license ? `Licencia: ${item.license}` : 'Licencia no declarada por el elemento'}</p>
      {item.dependencies?.length ? <p className="break-words text-xs text-muted">Dependencias: {item.dependencies.join(', ')}</p> : null}
      <div className="grid gap-3 md:grid-cols-2">
        <figure className="min-w-0"><figcaption className="mb-1 text-xs font-medium">Original renderizado</figcaption><div className="h-72 overflow-auto rounded-lg border border-line bg-white">{item.preview && /^data:image\/png;base64,/.test(item.preview) ? <img src={item.preview} alt={`Muestra original de ${item.name}`} className="max-w-none" /> : <p className="p-4 text-xs text-gray-600">Sin muestra renderizada.</p>}</div></figure>
        <figure className="min-w-0"><figcaption className="mb-1 text-xs font-medium">Resultado en capas editables</figcaption>{html ? <iframe title={`Capas editables de ${item.name}`} sandbox="" referrerPolicy="no-referrer" srcDoc={html} className="h-72 w-full rounded-lg border border-line bg-white" /> : <div className="h-72 rounded-lg border border-line p-4 text-xs text-muted">{renderError || (item.componentId ? 'Dibujando capas…' : 'Este elemento no produjo un componente nativo.')}</div>}</figure>
      </div>
      {item.reasons.length > 0 && <ul className="list-disc space-y-1 pl-5 text-xs text-muted">{item.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
    </>}
    {preview.warnings.length > 0 && <ul className="list-disc pl-5 text-xs text-muted">{preview.warnings.map(w => <li key={w}>{w}</li>)}</ul>}
    {conflicts.length > 0 && <div className="space-y-2"><h4 className="text-sm font-medium">Resolver conflictos</h4>{conflicts.map(conflict => <label key={conflict.id} className="flex flex-wrap items-center gap-2 rounded-md border border-line p-2 text-xs"><span className="min-w-0 flex-1"><strong>{conflict.name}</strong><span className="block text-muted">{conflict.reason}</span></span><select className={panelField} disabled={busy} aria-label={`Resolver ${conflict.name}`} value={resolutions[conflict.id] ?? ''} onChange={e => setResolutions(r => ({ ...r, [conflict.id]: e.target.value as RegistryResolution }))}><option value="">Elegir…</option><option value="local">Conservar local</option><option value="remote">Aceptar origen</option><option value="both">Mantener ambas</option></select></label>)}<button className={button} disabled={busy || unresolved.length > 0} onClick={() => resolve(resolutions)}>Revisar combinación</button></div>}
    {preview.consumers.length > 0 && <div><h4 className="text-xs font-semibold">Documentos consumidores</h4><ul className="mt-1 space-y-1 text-xs text-muted">{preview.consumers.map(c => <li key={c.docId}>{c.name}: {c.error ?? (c.conflicts.length ? `${c.conflicts.length} conflictos` : c.changed ? 'Actualización preparada' : 'Sin cambios')}</li>)}</ul></div>}
    {partial && <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={accept} onChange={e => setAccept(e.target.checked)} disabled={busy} /><span>Revisé los límites de los elementos parciales y las omisiones. Los no compatibles no se importarán como componentes completos.</span></label>}
    <button className={button} disabled={busy || conflicts.length > 0 || partial && !accept || !!renderError} onClick={() => install(accept)}>{preview.subscriptionId ? 'Aplicar actualización' : 'Importar kit editable'}</button>
  </section>;
}
