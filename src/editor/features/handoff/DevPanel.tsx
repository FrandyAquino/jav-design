import { Check, ChevronDown, ChevronRight, Copy, GitBranch, MousePointer2, Pin } from 'lucide-react';
import { lazy, Suspense, useDeferredValue, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { devHandoffKey, DEV_ANNOTATION_MAX } from '../../../core/model/devHandoff.ts';
import { locate } from '../../../core/model/tree.ts';
import type { JavNode } from '../../../core/model/types.ts';
import { exportCode, type CodeFormat, type CodeResult } from '../../../core/export/code.ts';
import { codeRoots } from '../../../core/export/exportHtml.ts';
import { iconRefsIn } from '../../../core/render/iconRefs.ts';
import { preloadIconGlyphs } from '../../../core/render/iconSets.ts';
import { findResolved, resolveValue } from '../../../core/render/resolve.ts';
import { modesAt } from '../../../core/render/theme.ts';
import { codeSelection } from '../../lib/codeTarget.ts';
import { sendConfirmedOps } from '../../services/net.ts';
import { useEditor } from '../../state/store.ts';
import { Segmented, Switch } from '../../ui/fields.tsx';
import { CodeBlock } from '../code/CodeBlock.tsx';
import { devSpecs } from './devSpecs.ts';
import { handoffTarget } from './handoffFlow.ts';
import { createFormatGate, type FormatTicket } from './formatGate.ts';

const TokenSyncPanel = lazy(()=>import('./TokenSyncPanel.tsx'));
const CodeConnectSection = lazy(()=>import('./CodeConnectSection.tsx'));
const HandoffFlow = lazy(()=>import('./HandoffFlow.tsx'));
const HandoffPresets = lazy(()=>import('./HandoffPresets.tsx'));
const FORMATS: { value: CodeFormat; label: string }[] = [{ value: 'html-css', label: 'HTML + CSS' }, { value: 'react-tailwind', label: 'React + Tailwind' }];
/** Vista del código: el resto se copia entero. */
const SHOWN = 60000;

/** Bloque plegable del panel (Pen ha4WG · «Section Head»): chevron, título 13/600 y resumen opcional. */
function Block({ title, meta, children }: { title: string; meta?: string; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  const body = useId();
  return <section className="flex min-w-0 flex-col gap-2" aria-label={title}>
    <h3 className="m-0 flex min-w-0">
      <button type="button" aria-expanded={open} aria-controls={body} onClick={() => setOpen(!open)} className="jav-block-head w-full">
        <ChevronDown size={13} aria-hidden className={`transition-transform duration-150 motion-reduce:transition-none ${open ? '' : '-rotate-90'}`} />
        <span className="jav-block-title">{title}</span>
        {meta && <span className="jav-block-meta">{meta}</span>}
      </button>
    </h3>
    {open && <div id={body} className="flex min-w-0 flex-col gap-2">{children}</div>}
  </section>;
}

/**
 * Pestaña «Dev» del panel derecho (Pen ha4WG · Estado 13): entrega fijada o por hover, medidas, anotación, tokens y
 * el código de la capa. Solo presenta: el código sale de `exportCode` sobre el documento diferido.
 */
export default function DevPanel() {
  const doc = useEditor(s => s.doc), docId = useEditor(s => s.docId);
  const hover = useEditor(s => s.hover), selection = useEditor(s => s.selection);
  // Modo explícito (Canvas limpia `hover` al salir del lienzo, así que no puede depender del hover actual):
  // `frozen` = apagado sin capa que fijar; `last` = último objetivo bajo el cursor mientras se seguía el hover.
  const [frozen, setFrozen] = useState(false);
  const [last, setLast] = useState<string | null>(null);
  const [seenSelection, setSeenSelection] = useState(selection);
  if (seenSelection !== selection) {
    setSeenSelection(selection);
    // Seleccionar fija como siempre; vaciar la selección vuelve a seguir el cursor.
    if (frozen) setFrozen(false);
  }
  const following = selection.length === 0 && !frozen;
  if (following && hover && hover !== last) setLast(hover);
  const id = selection[0] ?? (following ? hover : last);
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
  const pinned = !following;
  // U3: el destino lo confirma la persona; revisar una capa interior no lo cambia ni lo amplía.
  const [pinnedHandoff, setPinnedHandoff] = useState<{ docId: string; frameId: string } | null>(null);
  const handoff = handoffTarget(doc, docId, selection, pinnedHandoff);
  // U14: un preset solo cambia el formato si, al confirmarse, el destino es el mismo y no hubo elección manual.
  const formatGate = useRef(createFormatGate()).current;
  formatGate.setTarget(handoff.target ? `${docId}:${handoff.target.id}` : '');
  const presetFormat = (ticket: FormatTicket, next: CodeFormat) => {
    if (!formatGate.accept(ticket)) return false;
    setFormat(next); setCopied(false);
    return true;
  };
  // Tokens (`$space`) resueltos con los modos efectivos del nodo, como los pinta el lienzo.
  const specs = useMemo(() => {
    if (!node || !doc || !id) return null;
    let modes: ReturnType<typeof modesAt> | undefined;
    try {
      modes = modesAt(doc, id);
    } catch {
      modes = undefined;
    }
    return devSpecs(node, (v) => resolveValue(doc, v, modes));
  }, [node, doc, id]);
  const copy = (text: string) => {
    setCopyError('');
    void navigator.clipboard.writeText(text).then(()=>setCopied(true),()=>setCopyError('No se pudo copiar. Selecciona el código para copiarlo manualmente.'));
  };
  // Apagar siempre apaga: fija el último objetivo válido recordado o, sin él, congela la inspección.
  // Encender suelta la capa fijada y vuelve a seguir el cursor.
  const setHoverMode = (on: boolean) => {
    const editor = useEditor.getState();
    if (on) {
      setFrozen(false);
      if (editor.selection.length) editor.setSelection([]);
      return;
    }
    if (last && editor.doc && findResolved(editor.doc, last)) editor.setSelection([last]);
    else setFrozen(true);
  };
  return <div className="flex h-full min-h-0 flex-col gap-2 overflow-y-auto" data-jav-dev-panel="">
    <Block title="Entrega a desarrollo">
      <div className="jav-card flex min-w-0 items-center gap-2 px-2.5 py-2">
        {pinned ? <Pin size={13} aria-hidden className="shrink-0 text-[var(--shell-accent)]" /> : <MousePointer2 size={13} aria-hidden className="shrink-0 text-[var(--shell-faint)]" />}
        <div className="flex min-w-0 flex-1 flex-col gap-px">
          <p className="truncate text-[13px] leading-4 font-semibold text-[var(--shell-ink)]">{node ? `${node.name ?? node.id} · ${node.type}` : 'Ninguna capa'}</p>
          <p className="truncate text-[11px] leading-[13px] text-[var(--shell-muted)]">{pinned ? `Fijada · clic en otra capa para cambiar${node?.devReady ? ' · Listo para dev' : ''}` : node ? 'Bajo el cursor · clic para fijarla' : 'Pasa el cursor por el lienzo o selecciona una capa'}</p>
        </div>
      </div>
      <Switch label="Inspeccionar al pasar el cursor" tip={pinned ? 'Suelta la capa fijada y sigue al cursor' : 'Desactívalo para fijar la capa bajo el cursor'} checked={!pinned} onChange={setHoverMode} />
    </Block>
    {(handoff.target || handoff.candidate || handoff.missing) && <>
      <hr className="jav-divider" />
      <Block title="Entregar al proyecto" meta="externo">
        {handoff.missing && <p role="status" className="text-[11px] text-[var(--shell-muted)]">El frame de la entrega ya no existe. Elige otro frame.</p>}
        {handoff.candidate && <button type="button" className="jav-btn self-start" data-jav-handoff-pick="" onClick={() => setPinnedHandoff({ docId, frameId: handoff.candidate!.id })}>
          {handoff.target ? `Cambiar la entrega a «${handoff.candidate.name ?? handoff.candidate.id}»` : `Entregar «${handoff.candidate.name ?? handoff.candidate.id}»`}
        </button>}
        {handoff.target && <Suspense fallback={<p className="text-[11px] text-[var(--shell-muted)]">Cargando la entrega…</p>}><HandoffFlow key={`${docId}:${handoff.target.id}`} frame={handoff.target} /></Suspense>}
        {handoff.target && <Suspense fallback={null}><HandoffPresets key={`${docId}:${handoff.target.id}`} frame={handoff.target} format={format === 'react-tailwind' ? 'react-tailwind' : 'html-css'} formatTicket={formatGate.ticket} formatInvalidate={formatGate.invalidate} onFormat={presetFormat} /></Suspense>}
      </Block>
    </>}
    {specs && <>
      <hr className="jav-divider" />
      <Block title="Medidas" meta="px">
        <div className="flex flex-col gap-1 rounded-[10px] border border-[var(--shell-faint2)] px-2.5 pt-1.5 pb-2.5" aria-label={`${specs.size}, padding ${specs.padding}`} role="group">
          <div className="flex text-[10px] leading-3 text-[var(--shell-faint)]"><span className="flex-1">padding</span><span className="text-[var(--shell-muted)] tabular-nums">{specs.padding}</span></div>
          <div aria-hidden className="flex h-9 items-center justify-center gap-1.5 rounded-md border border-[var(--shell-accent)] bg-[var(--shell-accent-soft)] px-2">
            {specs.children.map(c => <span key={c.id} className={`h-[18px] shrink-0 rounded border border-[var(--shell-accent)] bg-[var(--shell-ground)] ${c.text ? 'w-2' : 'w-[22px]'}`} />)}
            <span className="truncate text-[12px] leading-[15px] font-semibold text-[var(--shell-accent)] tabular-nums">{specs.size}</span>
          </div>
        </div>
        <dl className="m-0 grid grid-cols-4 gap-1.5">
          {([['gap', specs.gap], ['radio', specs.radius], ['relleno', specs.fill], ['borde', specs.stroke]] as const).map(([key, value]) => (
            <div key={key} className="jav-well flex min-w-0 flex-col gap-px rounded-lg px-2 py-1.5">
              <dt className="text-[10px] leading-3 text-[var(--shell-faint)]">{key}</dt>
              <dd className="m-0 truncate text-[12px] leading-[15px] font-semibold text-[var(--shell-ink)] tabular-nums" data-tip={value}>{value}</dd>
            </div>
          ))}
        </dl>
      </Block>
    </>}
    {selected && <>
      <hr className="jav-divider" />
      <DevMetadata key={`${docId}:${selected.id}`} node={selected} />
      <Suspense fallback={null}><CodeConnectSection id={selected.id}/></Suspense>
    </>}
    {!selected && selection[0]?.includes('/') && <>
      <hr className="jav-divider" />
      <Block title="Anotaciones"><p className="text-[12px] text-[var(--shell-muted)]">Selecciona la instancia o el componente para anotar una capa del documento.</p></Block>
    </>}
    <hr className="jav-divider" />
    <details data-jav-tokens-disclosure="" className="group min-w-0 text-[12px]">
      <summary className="jav-block-head cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        <ChevronRight size={13} aria-hidden className="transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none" />
        <span className="jav-block-title text-[var(--shell-muted)] group-open:text-[var(--shell-ink)]">Sincronizar tokens con el repo</span>
        <GitBranch size={13} aria-hidden />
      </summary>
      <Suspense fallback={<p className="py-2 text-[var(--shell-muted)]">Cargando tokens…</p>}><TokenSyncPanel/></Suspense>
    </details>
    <hr className="jav-divider" />
    <Block title="Especificación y código">
      <div className="flex min-w-0 items-center gap-2">
        <div className="jav-seg min-w-0 flex-1"><Segmented label="Formato dev" value={format} options={FORMATS} onChange={v=>{formatGate.manual();setFormat(v);setCopied(false);}} /></div>
        <button type="button" className="jav-btn jav-btn-square" aria-label={copied ? 'Copiado' : 'Copiar código'} data-tip={copied ? 'Copiado' : 'Copiar código'} disabled={!result || 'error' in result}
          onClick={()=>{ if (result && !('error' in result)) copy(result.code+(result.css ? `\n\n${result.css}` : '')); }}>
          {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
        </button>
      </div>
      {copyError && <p role="alert" className="text-[11px] text-[var(--shell-danger)]">{copyError}</p>}
      {result && 'error' in result ? <p role="alert" className="text-[11px] text-[var(--shell-danger)]">{result.error}</p> : result ? <>
        {result.widened && <p className="text-[11px] text-[var(--shell-muted)]">Código de la instancia completa: la capa inspeccionada pertenece a un componente.</p>}
        {result.warnings.map(w=><p key={w} className="text-[11px] text-[var(--shell-muted)]">{w}</p>)}
        <CodeBlock code={result.code.slice(0,SHOWN)} label="Código de la capa" className="max-h-96" />
        {result.code.length>SHOWN && <p className="text-[11px] text-[var(--shell-muted)]">Vista recortada; Copiar código incluye el resultado completo.</p>}
        {result.css && <CodeBlock code={result.css.slice(0,SHOWN/2)} label="CSS de la capa" className="max-h-48" />}
      </> : !id ? <p className="text-[11px] text-[var(--shell-muted)]">Selecciona una capa en el lienzo o en Capas.</p> : null}
    </Block>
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
  return <Block title="Anotación de implementación">
    <textarea aria-label="Anotación dev" maxLength={DEV_ANNOTATION_MAX} rows={1} className="jav-well max-h-40 min-h-11 [field-sizing:content]" placeholder="Ej.: los botones usan el componente IconButton." disabled={pending} value={current.text} onChange={e=>change({text:e.target.value.replace(/\r\n?/g,'\n')})}/>
    <div className="flex min-w-0 items-center gap-2 px-0.5" data-tip="La anotación sigue a esta capa y se oculta por debajo del 50 % de zoom.">
      {node.type==='frame' && <label className="flex min-w-0 flex-1 items-center gap-2 text-[12px] leading-[15px] text-[var(--shell-ink)]">
        <input type="checkbox" className="jav-well size-4 shrink-0 appearance-none rounded checked:bg-[var(--shell-accent)] checked:shadow-none" checked={current.ready} disabled={pending} onChange={e=>change({ready:e.target.checked})}/>Listo para dev
      </label>}
      <span className={`text-[10px] leading-3 text-[var(--shell-faint)] ${node.type==='frame' ? '' : 'flex-1'}`}>oculta &lt; 50 % zoom</span>
    </div>
    {stale && <p role="alert" className="text-[11px] text-[var(--shell-danger)]">La entrega cambió mientras editabas. Cancela para cargar el cambio recibido.</p>}
    {error && <p role="alert" className="text-[11px] text-[var(--shell-danger)]">{error}</p>}
    {draft && <div className="flex gap-2">
      <button type="button" className="jav-btn jav-btn-primary flex-1" disabled={pending||stale||!connected} onClick={()=>{
        if(saving.current)return;saving.current=true;
        setPending(true);setError('');
        void sendConfirmedOps({docId,page,intent:'Entrega a desarrollo',ops:[{op:'update',id:node.id,expectedDev:draft.expected,props:{devAnnotation:draft.text||null,...(node.type==='frame'?{devReady:draft.ready}:{})}}]}).then(()=>setDraft(null),e=>setError(e.message)).finally(()=>{saving.current=false;setPending(false);});
      }}>{pending?'Guardando…':'Guardar entrega'}</button>
      <button type="button" className="jav-btn" disabled={pending} onClick={()=>{setDraft(null);setError('');}}>Cancelar</button>
    </div>}
  </Block>;
}
