import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { locate, walk } from '../../../core/model/tree.ts';
import { findResolved } from '../../../core/render/resolve.ts';
import { profileAt, RESPONSIVE_KEYS, RESPONSIVE_WIDTHS, resolveResponsiveTree, responsiveEdit, responsiveExpected, responsiveEditable, responsiveRoot, responsiveProps, type ResponsiveKey, type ResponsiveProfile } from '../../../core/model/responsive.ts';
import { parseUpdateProps } from '../../../core/model/schema.ts';
import type { JavNode } from '../../../core/model/types.ts';
import { useEditor } from '../../state/store.ts';
import { useResponsive } from '../../state/responsive.ts';
import { sendOps, showError } from '../../services/net.ts';
import { Section } from '../../ui/fields.tsx';
const CompareDialog=lazy(()=>import('./ResponsiveCompareDialog.tsx'));
/** Abre la hoja de comparación diferida; su estado vive solo mientras está abierta. */
function CompareEntry({rootId}:{rootId:string}) {
 const [open,setOpen]=useState(false),trigger=useRef<HTMLButtonElement>(null);
 return <><button ref={trigger} className={panelButton} aria-haspopup="dialog" onClick={()=>setOpen(true)}>Comparar anchos y temas</button>{open&&<Suspense fallback={null}><CompareDialog rootId={rootId} onClose={()=>setOpen(false)} returnFocus={()=>trigger.current?.focus()} /></Suspense>}</>;
}
import { panelButton, panelField, panelLabel } from '../../ui/panelControls.ts';
import { responsiveKeyLabel } from './responsiveLabels.ts';
const labels={desktop:'Escritorio',tablet:'Tablet',mobile:'Móvil'};
const control=panelField;
export default function ResponsiveSection({id}:{id:string}) {
 const doc=useEditor(s=>s.doc)!,docId=useEditor(s=>s.docId),preview=useResponsive(s=>s.preview),setPreview=useResponsive(s=>s.setPreview);
 const found=locate(doc,id),root=responsiveRoot(doc,id),node=findResolved(doc,id);
 if(!node)return null;
 if(!root)return found&&!found.parent&&node.type==='frame'&&!node.note?<Section title="Web responsive"><div className="flex flex-col gap-2"><button className={panelButton} onClick={()=>sendOps([{op:'update',id,expectedResponsive:responsiveExpected(node),props:{responsive:{enabled:true}}}], 'Habilitar responsive')}>Habilitar responsive</button><CompareEntry rootId={id} /></div></Section>:null;
 const active=preview?.docId===docId&&preview.rootId===root.id;
 const profile=active?preview.profile:'desktop',width=active?preview.width:1440;
 return <Section title="Web responsive">
  <p className="text-xs text-muted">Escritorio desde 1024 px, tablet desde 768 y móvil por debajo. Es el mismo diseño: cada perfil guarda solo lo que cambia.</p>
  <label className={panelLabel}>Perfil<select className={control} aria-label="Perfil responsive" value={profile} onChange={e=>{const profile=e.target.value as ResponsiveProfile;setPreview({docId,rootId:root.id,profile,width:RESPONSIVE_WIDTHS[profile]});}}>{Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
  <label className={panelLabel}>Ancho de vista (px)<input className={control} aria-label="Ancho responsive" type="number" min={240} max={3840} value={width} onChange={e=>{const width=Number(e.target.value);if(Number.isFinite(width)&&width>=240&&width<=3840)setPreview({docId,rootId:root.id,profile:profileAt(width),width});}} /></label>
  <p role="status" className="text-xs text-muted">{labels[profile]} · {width} px · {profile==='desktop'?'Base':'Hereda de '+(profile==='tablet'?labels.desktop:labels.tablet)}</p>
  <CompareEntry rootId={root.id} />
  <ResponsiveEditor key={`${docId}:${id}:${profile}`} id={id} root={root} profile={profile} width={width} />
  {active&&<button className={panelButton} onClick={()=>setPreview(null)}>Salir de responsive</button>}
  {id===root.id&&<button className={`${panelButton} self-start`} data-quiet="" onClick={()=>{setPreview(null);sendOps([{op:'update',id,expectedResponsive:responsiveExpected(root),props:{responsive:null}}],'Deshabilitar responsive');}}>Deshabilitar (conserva los cambios)</button>}
 </Section>;
}
function ResponsiveEditor({id,root,profile,width}:{id:string;root:JavNode;profile:ResponsiveProfile;width:number}) {
 const doc=useEditor(s=>s.doc)!,docId=useEditor(s=>s.docId),page=useEditor(s=>s.pageId);
 const node=responsiveEditable(doc,id)!;
 const [instanceId,...path]=id.split('/');
 const explicit=path.length?(locate(doc,instanceId!)?.node.overrides?.[path.join('/')]??{}):node;
 const [key,setKey]=useState<ResponsiveKey>('width'),[draft,setDraft]=useState<string|null>(null),[expected,setExpected]=useState(''),[submitted,setSubmitted]=useState<Record<string,unknown>|null>(null);
 useEffect(()=>{if(submitted && Object.entries(submitted).every(([key,value])=>JSON.stringify(explicit[key as keyof typeof explicit]??null)===JSON.stringify(value))){setDraft(null);setSubmitted(null);}},[node,explicit,submitted]);
 const tree=resolveResponsiveTree(doc,root,width);let resolved:JavNode|undefined;walk([tree],n=>{if(n.id===id)resolved=n;});
 const effective=id===root.id&&key==='width'?responsiveProps(node,profile).width:(resolved??node)[key];const own=profile==='desktop'?Object.hasOwn(explicit,key):Object.hasOwn(explicit.breakpoints?.[profile]??{},key);
 const value=draft??(effective===undefined?'':typeof effective==='object'?JSON.stringify(effective):String(effective));
 const conflict=draft!==null&&responsiveExpected(node)!==expected;
 const save=(changes:Partial<Record<ResponsiveKey,unknown>>,reset=false)=>{
  try{
   if(conflict)throw new Error('La capa cambió mientras editabas. Conserva el borrador o cancela para recargar.');
   const op=responsiveEdit(doc,id,profile,changes,reset);parseUpdateProps(op.props);sendOps([op],`Responsive ${labels[profile]}`,undefined,{docId,page});setSubmitted(op.props as Record<string,unknown>);
  }catch(error){showError(String(error));}
 };
 const parse=(raw:string):unknown=>{try{return JSON.parse(raw);}catch{return raw;}};
 return <fieldset className="flex min-w-0 flex-col gap-2">
  <legend className="text-xs">Editar {node.name??id}</legend>
  <label className={panelLabel}>Propiedad<select className={control} aria-label="Propiedad responsive" value={key} onChange={e=>{setKey(e.target.value as ResponsiveKey);setDraft(null);setSubmitted(null);}}>{RESPONSIVE_KEYS.map(key=><option key={key} value={key}>{responsiveKeyLabel(key)}</option>)}</select></label>
  <p className="text-xs text-muted">{own?(profile==='desktop'?'Base':'Sobrescrito'):'Heredado'}{effective===undefined?' · predeterminado':''}</p>
  <label className={panelLabel}>Valor<input className={control} aria-label="Valor responsive" value={value} onChange={e=>{if(draft===null)setExpected(responsiveExpected(node));setSubmitted(null);setDraft(e.target.value);}} /></label>
  <p className="text-[11px] text-muted">Número, color, $variable, fill o hug. El margen interior admite [16,24]; sí o no se escribe true o false.</p>
  {conflict&&<p role="alert" className="text-xs text-danger">La capa cambió. El borrador se conserva; cancela para recargar.</p>}
  <div className="flex flex-wrap gap-2 text-xs"><button className={panelButton} data-primary="" disabled={draft===null||conflict||!!submitted} onClick={()=>save({[key]:parse(value)})}>Guardar propiedad</button><button className={panelButton} disabled={draft===null} onClick={()=>{setDraft(null);setSubmitted(null);}}>Cancelar borrador</button></div>
  {submitted&&<p role="status" className="text-xs">Enviado. Si hay conflicto del servidor, cancela para recargar.</p>}
  {profile!=='desktop'&&<><button className={`${panelButton} self-start`} data-quiet="" onClick={()=>save({[key]:null})}>Restablecer propiedad</button><button className={`${panelButton} self-start`} data-quiet="" onClick={()=>save({},true)}>Restablecer perfil de esta capa</button></>}
 </fieldset>;
}
