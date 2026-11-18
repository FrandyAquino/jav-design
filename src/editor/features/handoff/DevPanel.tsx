import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { devHandoffKey, DEV_ANNOTATION_MAX } from '../../../core/model/devHandoff.ts';
import { locate } from '../../../core/model/tree.ts';
import type { JavNode } from '../../../core/model/types.ts';
import { exportCode, type CodeFormat, type CodeResult } from '../../../core/export/code.ts';
import { codeRoots } from '../../../core/export/exportHtml.ts';
import { iconRefsIn } from '../../../core/render/iconRefs.ts';
import { preloadIconGlyphs } from '../../../core/render/iconSets.ts';
import { findResolved } from '../../../core/render/resolve.ts';
import { codeSelection } from '../../lib/codeTarget.ts';
import { sendConfirmedOps } from '../../services/net.ts';
import { useEditor } from '../../state/store.ts';
import { Section } from '../../ui/fields.tsx';

const field = 'w-full rounded border border-line bg-field p-2 text-xs text-fg';
const TokenSyncPanel = lazy(()=>import('./TokenSyncPanel.tsx'));
const CodeConnectSection = lazy(()=>import('./CodeConnectSection.tsx'));

export default function DevPanel() {
  const doc = useEditor(s => s.doc), docId = useEditor(s => s.docId);
  const hover = useEditor(s => s.hover), selection = useEditor(s => s.selection);
  const id = selection[0] ?? hover;
  const deferred = useDeferredValue(useMemo(()=>({doc,id}),[doc,id]));
  const [format, setFormat] = useState<CodeFormat>('html-css');
  const [copied, setCopied] = useState(false), [copyError, setCopyError] = useState('');
  type Outcome = (CodeResult & {widened:boolean}) | {error:string};
  const [loaded,setLoaded] = useState<{source:typeof deferred;format:CodeFormat;value:Outcome}|null>(null);
  const result=loaded?.source===deferred && loaded.format===format ? loaded.value : null;
  useEffect(()=>{
    let alive=true;setCopied(false);setCopyError('');
    const source=deferred.doc,id=deferred.id;
    if(!source||!id)return;
    const {ids,widened}=codeSelection(source,[id]);
    if(!ids.length)return;
    void (async()=>{
      try {
        const roots=codeRoots(source,{ids}).roots.map(r=>r.node);
        const icons=await preloadIconGlyphs(iconRefsIn(source,roots));
        const value={...exportCode(source,{ids},format,{assets:false},icons),widened};
        if(alive)setLoaded({source:deferred,format,value});
      } catch(error) {if(alive)setLoaded({source:deferred,format,value:{error:error instanceof Error?error.message:String(error)}});}
    })();
    return()=>{alive=false;};
  },[deferred,format]);
  const node = doc && id ? findResolved(doc,id) : null;
  const selected = doc && selection.length === 1 ? locate(doc,selection[0]!)?.node : null;
  return <div className="h-full overflow-y-auto" data-jav-dev-panel="">
    <Section title="Entrega a desarrollo">
      <p className="text-xs text-muted">{selection.length ? 'Inspección fijada en la selección. Haz clic en otra capa para cambiarla.' : 'Pasa el cursor para inspeccionar. Haz clic para fijar una capa y editar su entrega.'}</p>
      {selection.length>0 && <button className={field} onClick={()=>useEditor.getState().setSelection([])}>Inspeccionar al pasar el cursor</button>}
      {node && <p className="text-xs text-fg">{node.name ?? node.id} · {node.type}{node.devReady ? ' · Listo para dev' : ''}</p>}
      {!node && <p className="text-xs text-muted">Selecciona una capa en el lienzo o en Capas.</p>}
    </Section>
    {selected && <>
      <DevMetadata key={`${docId}:${selected.id}`} node={selected} />
      <Suspense fallback={null}><CodeConnectSection id={selected.id}/></Suspense>
    </>}
    <details data-jav-tokens-disclosure="" className="border-b border-line text-xs"><summary className="cursor-pointer p-3 font-medium">Sincronizar tokens con el repo</summary><Suspense fallback={<p className="p-3">Cargando tokens…</p>}><TokenSyncPanel/></Suspense></details>
    {!selected && selection[0]?.includes('/') && <Section title="Anotaciones"><p className="text-xs text-muted">Selecciona la instancia o el componente para anotar una capa del documento.</p></Section>}
    <Section title="Especificación y código">
      <label className="text-xs text-muted">Formato<select className={field} aria-label="Formato dev" value={format} onChange={e=>{setFormat(e.target.value as CodeFormat);setCopied(false);}}>
        <option value="html-css">HTML + CSS</option><option value="react-tailwind">React + Tailwind</option>
      </select></label>
      {result && 'error' in result ? <p role="alert" className="text-xs text-danger">{result.error}</p> : result ? <>
        {result.widened && <p className="text-xs text-muted">Código de la instancia completa: la capa inspeccionada pertenece a un componente.</p>}
        {result.warnings.map(w=><p key={w} className="text-xs text-muted">{w}</p>)}
        <button className={field} onClick={()=>{setCopyError('');void navigator.clipboard.writeText(result.code+(result.css ? `\n\n${result.css}` : '')).then(()=>setCopied(true),()=>setCopyError('No se pudo copiar. Selecciona el código para copiarlo manualmente.'));}}>{copied?'Copiado':'Copiar código'}</button>
        {copyError && <p role="alert" className="text-xs text-danger">{copyError}</p>}
        <pre tabIndex={0} className="max-h-96 overflow-auto rounded bg-field p-2 text-[10px] whitespace-pre select-text">{result.code.slice(0,60000)}</pre>
        {result.code.length>60000 && <p className="text-xs text-muted">Vista recortada; Copiar código incluye el resultado completo.</p>}
        {result.css && <pre tabIndex={0} className="max-h-48 overflow-auto rounded bg-field p-2 text-[10px] whitespace-pre select-text">{result.css.slice(0,30000)}</pre>}
      </> : null}
    </Section>
  </div>;
}

function DevMetadata({node}:{node:JavNode}) {
  const docId=useEditor(s=>s.docId), page=useEditor(s=>s.pageId), connected=useEditor(s=>s.connected);
  const [draft,setDraft]=useState<{text:string;ready:boolean;expected:string}|null>(null);
  const [pending,setPending]=useState(false),[error,setError]=useState('');
  const saving=useRef(false);
  const current=draft ?? {text:node.devAnnotation??'',ready:node.devReady??false,expected:devHandoffKey(node)};
  const change=(patch:Partial<typeof current>)=>setDraft({...current,...patch});
  const stale=!!draft && draft.expected!==devHandoffKey(node);
  return <Section title="Anotación de implementación">
    <textarea aria-label="Anotación dev" maxLength={DEV_ANNOTATION_MAX} rows={4} className={field} disabled={pending} value={current.text} onChange={e=>change({text:e.target.value.replace(/\r\n?/g,'\n')})}/>
    {node.type==='frame' && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={current.ready} disabled={pending} onChange={e=>change({ready:e.target.checked})}/>Listo para dev</label>}
    <p className="text-[11px] text-muted">La anotación sigue a esta capa y se oculta por debajo del 50% de zoom.</p>
    {stale && <p role="alert" className="text-xs text-danger">La entrega cambió mientras editabas. Cancela para cargar el cambio recibido.</p>}
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    {draft && <div className="flex gap-2 text-xs">
      <button className={field} disabled={pending||stale||!connected} onClick={()=>{
        if(saving.current)return;saving.current=true;
        setPending(true);setError('');
        void sendConfirmedOps({docId,page,intent:'Entrega a desarrollo',ops:[{op:'update',id:node.id,expectedDev:draft.expected,props:{devAnnotation:draft.text||null,...(node.type==='frame'?{devReady:draft.ready}:{})}}]}).then(()=>setDraft(null),e=>setError(e.message)).finally(()=>{saving.current=false;setPending(false);});
      }}>{pending?'Guardando…':'Guardar entrega'}</button>
      <button disabled={pending} onClick={()=>{setDraft(null);setError('');}}>Cancelar</button>
    </div>}
  </Section>;
}
