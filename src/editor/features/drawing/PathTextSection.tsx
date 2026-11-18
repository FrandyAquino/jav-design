import { useState } from 'react';
import type { JavNode } from '../../../core/model/types.ts';
import { useEditor } from '../../state/store.ts';
import { sendConfirmedOps } from '../../services/net.ts';
import { Section } from '../../ui/fields.tsx';

export default function PathTextSection({ node }: { node: JavNode }) {
  const docId = useEditor(s => s.docId), page = useEditor(s => s.pageId);
  return <Editor key={`${docId}/${node.id}`} node={node} docId={docId} page={page} />;
}
function Editor({ node, docId, page }: { node: JavNode; docId: string; page: string }) {
  const initial = () => node.pathText ?? { text: '', size: 24, font: 'Inter', color: '#172033', offset: 0 };
  const [draft, setDraft] = useState(initial), [expected, setExpected] = useState(JSON.stringify(node.pathText ?? null));
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const save = async (remove = false) => {
    setBusy(true); setError('');
    try {
      const value = remove ? null : draft;
      await sendConfirmedOps({ docId, page, intent: 'Texto en trayecto', ops: [{ op: 'update', id: node.id, props: { pathText: value }, expectedPathText: expected }] });
      setExpected(JSON.stringify(value));
    } catch (err) { setError(String(err)); } finally { setBusy(false); }
  };
  const field = 'w-full rounded border border-line bg-field p-1 text-xs';
  return <Section title="Texto en trayecto"><fieldset disabled={busy} className="space-y-2">
    <textarea aria-label="Texto en trayecto" className={field} value={draft.text} maxLength={2000} onChange={e => setDraft({ ...draft, text: e.target.value })} />
    <label className="block text-xs">Familia<input aria-label="Familia del trayecto" className={field} value={draft.font} onChange={e => setDraft({ ...draft, font: e.target.value })} /></label>
    <label className="block text-xs">Color<input aria-label="Color del trayecto" className={field} value={draft.color} onChange={e => setDraft({ ...draft, color: e.target.value })} /></label>
    <label className="block text-xs">Tamaño<input aria-label="Tamaño del texto en trayecto" type="number" min="1" max="1000" className={field} value={draft.size} onChange={e => setDraft({ ...draft, size: Number(e.target.value) })} /></label>
    <label className="block text-xs">Desplazamiento<input aria-label="Desplazamiento del texto" type="number" min="0" max="100000" className={field} value={draft.offset} onChange={e => setDraft({ ...draft, offset: Number(e.target.value) })} /></label>
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    {JSON.stringify(node.pathText ?? null) !== expected && <p role="alert" className="text-xs text-danger">El texto cambió. Recarga para usar la versión actual.</p>}
    <div className="flex flex-wrap gap-3 text-xs"><button onClick={() => void save()}>Guardar texto</button><button onClick={() => void save(true)}>Quitar texto</button><button onClick={() => { setDraft(initial()); setExpected(JSON.stringify(node.pathText ?? null)); setError(''); }}>Recargar</button></div>
  </fieldset></Section>;
}
