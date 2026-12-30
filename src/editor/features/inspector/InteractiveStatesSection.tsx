import { useEffect, useState } from 'react';
import { isVariantSet, setOfVariant, variantSetInfo } from '../../../core/model/componentVariants.ts';
import { INTERACTIVE_STATES } from '../../../core/model/interactiveStates.ts';
import { locate } from '../../../core/model/tree.ts';
import type { InteractiveStates } from '../../../core/model/types.ts';
import { useEditor } from '../../state/store.ts';
import { sendOps, showError } from '../../services/net.ts';
import { Section } from '../../ui/fields.tsx';
import { panelButton, panelField, panelLabel } from '../../ui/panelControls.ts';

const LABEL = { hover: 'Al pasar', pressed: 'Al pulsar', focus: 'Con foco' };
const stateKey = (states: InteractiveStates) => JSON.stringify(INTERACTIVE_STATES.map(s=>Object.entries(states[s] ?? {}).sort()));
export default function InteractiveStatesSection({ id }: { id: string }) {
  const doc = useEditor(s=>s.doc)!, docId = useEditor(s=>s.docId);
  const node = locate(doc,id)?.node;
  const set = isVariantSet(node) ? node! : node?.ref ? setOfVariant(doc,node.ref) : node?.reusable ? setOfVariant(doc,node.id) : null;
  if (!set) return null;
  if (set.id !== id) return <Section title="Estados interactivos"><p className="text-xs text-muted">Configurados en {set.name ?? set.id}. Solo se ven al reproducir el prototipo.</p><button className={panelButton} onClick={()=>useEditor.getState().setSelection([set.id])}>Seleccionar conjunto de estados</button></Section>;
  return <StatesEditor key={`${docId}:${id}`} id={id} />;
}
function StatesEditor({id}:{id:string}) {
  const doc = useEditor(s=>s.doc)!, set = locate(doc,id)!.node, info = variantSetInfo(doc,id)!;
  const [draft,setDraft] = useState<InteractiveStates|null>(null), [expected,setExpected] = useState('');
  const [submitted,setSubmitted] = useState<{states:string;axes:string}|null>(null);
  useEffect(()=>{
    if (submitted && stateKey(set.variantSet?.states ?? {}) === submitted.states && JSON.stringify(set.variantSet?.axes) === submitted.axes) {
      setDraft(null);setSubmitted(null);
    }
  },[doc,submitted,set.variantSet]);
  const states = draft ?? set.variantSet?.states ?? {};
  const incomplete = info.variants.some(base=>INTERACTIVE_STATES.some(state=>{
    const mapping=states[state];
    return mapping && !info.variants.some(v=>info.def.axes.every(a=>v.values[a.id]===(mapping[a.id] ?? base.values[a.id])));
  }));
  return <Section title="Estados interactivos">
    <p className="text-xs text-muted">Al reproducir manda «Al pulsar», luego «Al pasar» y «Con foco». Los demás ejes se conservan.</p>
    {incomplete && <p role="status" className="text-xs text-muted">Configuración incompleta: faltan combinaciones. Se conserva la base o el siguiente estado disponible.</p>}
    {!draft ? <button className={panelButton} onClick={()=>{setSubmitted(null);setExpected(JSON.stringify(set.variantSet));setDraft(structuredClone(states));}}>Configurar estados</button> : <>
      {INTERACTIVE_STATES.map(state=><fieldset key={state} className="flex min-w-0 flex-col gap-2"><legend className="mb-1 text-xs font-medium">{LABEL[state]}</legend>
        {info.def.axes.map(axis=><label key={axis.id} className={panelLabel}>{axis.name}<select className={panelField} aria-label={`${LABEL[state]} · ${axis.name}`} value={states[state]?.[axis.id] ?? ''} onChange={e=>{
          const mapping={...states[state]}; if(e.target.value) mapping[axis.id]=e.target.value; else delete mapping[axis.id];
          const next={...states}; if(Object.keys(mapping).length)next[state]=mapping;else delete next[state];setDraft(next);
        }}><option value="">Conservar base</option>{axis.values.map(v=><option key={v} value={v}>{v}</option>)}</select></label>)}
        {states[state] && <button className={`${panelButton} self-start`} data-quiet="" onClick={()=>{const next={...states};delete next[state];setDraft(next);}}>Quitar «{LABEL[state]}»</button>}
      </fieldset>)}
      <div className="flex gap-2"><button className={panelButton} data-primary="" onClick={()=>{
        const latest=locate(useEditor.getState().doc!,id)?.node;
        if(JSON.stringify(latest?.variantSet)!==expected){showError('Los estados cambiaron mientras editabas. Cancela el borrador y vuelve a abrirlo.');return;}
        setSubmitted({states:stateKey(states),axes:JSON.stringify(latest!.variantSet!.axes)});
        sendOps([{op:'update',id,expectedVariantSet:expected,props:{variantSet:{...latest!.variantSet,states:Object.keys(states).length?states:undefined}}}], 'Estados interactivos');
      }}>Guardar estados</button><button className={panelButton} onClick={()=>{setDraft(null);setSubmitted(null);}}>Cancelar</button></div>
    </>}
  </Section>;
}
