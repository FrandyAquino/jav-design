import { useEffect, useMemo, useRef, useState } from 'react';
import { findResolved } from '../../../core/render/resolve.ts';
import type { JavNode } from '../../../core/model/types.ts';
import { resizeTable, type TableData } from '../../../core/model/table.ts';
import { parseChartData, ChartSchema, type ChartData } from '../../../core/model/chart.ts';
import { useEditor } from '../../state/store.ts';
import { sendConfirmedOps } from '../../services/net.ts';
import { Section, Switch } from '../../ui/fields.tsx';
import { FileField } from '../../ui/FileField.tsx';
import { panelButton, panelField as field, panelLabel } from '../../ui/panelControls.ts';
import { X } from 'lucide-react';
const button = panelButton;
/** Celda de la rejilla: compacta y sin hueco propio; el foco la marca con el borde. */
const cell = 'h-7 w-full min-w-0 border border-transparent bg-transparent px-1.5 text-xs text-fg outline-none focus:border-focus';
const remove = 'grid size-5 shrink-0 place-items-center rounded text-muted hover:bg-panel-hi hover:text-fg disabled:opacity-30';

export default function DataSection({ id }: { id: string }) {
  const doc = useEditor(s => s.doc), docId = useEditor(s => s.docId), page = useEditor(s => s.pageId);
  const node = doc ? findResolved(doc, id) : undefined;
  if (!node?.table && !node?.chart) return null;
  return <DataEditor key={`${docId}/${id}/${node.table ? 'table' : 'chart'}`} node={node} docId={docId} page={page} />;
}
function DataEditor({ node, docId, page }: { node: JavNode; docId: string; page: string }) {
  const key = node.table ? 'table' : 'chart';
  const [draft, setDraft] = useState<TableData | ChartData>(() => structuredClone((node.table ?? node.chart)!));
  const [expected, setExpected] = useState(() => JSON.stringify(node[key]));
  const [error, setError] = useState(''), [saving, setSaving] = useState(false);
  const conflict = JSON.stringify(node[key]) !== expected;
  const save = async () => {
    setError(''); setSaving(true);
    try {
      if (key === 'chart') ChartSchema.parse(draft);
      await sendConfirmedOps({ docId, page, intent: key === 'table' ? 'Editar tabla' : 'Actualizar gráfico', ops: [{ op: 'update', id: node.id, props: { [key]: draft }, ...(key === 'table' ? { expectedTable: expected } : { expectedChart: expected }) }] });
      setExpected(JSON.stringify(draft));
    } catch (err) { setError(String(err)); } finally { setSaving(false); }
  };
  return <Section title={key === 'table' ? 'Tabla' : 'Datos del gráfico'}>
    <fieldset disabled={saving} className="min-w-0 space-y-2">
      {key === 'table' ? <TableFields value={draft as TableData} onChange={setDraft} /> : <ChartFields value={draft as ChartData} onChange={setDraft} saving={saving} />}
      {conflict && <p role="alert" className="text-xs text-danger">La fuente cambió. El borrador se conserva; recarga para editar la versión actual.</p>}
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      <div className="flex gap-2"><button className={button} data-primary="" disabled={conflict || JSON.stringify(draft) === expected} onClick={() => void save()}>Guardar {key === 'table' ? 'tabla' : 'gráfico'}</button><button className={button} disabled={!conflict && JSON.stringify(draft) === expected} onClick={() => { setDraft(structuredClone(node[key]!)); setExpected(JSON.stringify(node[key])); setError(''); }}>{conflict ? 'Recargar' : 'Descartar'}</button></div>
    </fieldset>
  </Section>;
}
function TableFields({ value, onChange }: { value: TableData; onChange: (value: TableData) => void }) {
  const resize = (axis: 'row' | 'column', i: number, remove: boolean) => onChange(resizeTable(value, axis, i, remove));
  return <>
    <Switch label="Fila de encabezado" checked={value.header} onChange={header => onChange({ ...value, header })} />
    <div className="overflow-auto rounded-lg border border-line"><table className="border-collapse text-xs [&_td]:border-t [&_td]:border-l [&_td]:border-line [&_th]:border-l [&_th]:border-line [&_tr>:first-child]:border-l-0"><thead><tr><th />{value.columns.map((width, c) => <th key={c}><div className="flex items-center gap-0.5 pr-1"><input data-tip="Ancho relativo de la columna" className={`${cell} w-16! tabular-nums text-muted!`} type="number" min="0.1" max="10000" step="0.1" aria-label={`Ancho columna ${c + 1}`} value={width} onChange={e => { const n = Number(e.target.value); if (n > 0 && n <= 10000) onChange({ ...value, columns: value.columns.map((v, i) => i === c ? n : v) }); }} /><button className={remove} aria-label={`Eliminar columna ${c + 1}`} disabled={value.columns.length === 1} onClick={() => resize('column', c, true)}><X size={11} aria-hidden /></button></div></th>)}</tr></thead>
      <tbody>{value.rows.map((row, r) => <tr key={r}><td className="px-0.5"><button className={remove} aria-label={`Eliminar fila ${r + 1}`} disabled={value.rows.length === 1} onClick={() => resize('row', r, true)}><X size={11} aria-hidden /></button></td>{row.map((text, c) => <td key={c}><input className={`${cell} w-24! ${value.header && r === 0 ? 'font-semibold' : ''}`} maxLength={2000} aria-label={`Fila ${r + 1}, columna ${c + 1}`} value={text} onChange={e => onChange({ ...value, rows: value.rows.map((cells, i) => i === r ? cells.map((v, j) => j === c ? e.target.value : v) : cells) })} /></td>)}</tr>)}</tbody></table></div>
    <div className="flex gap-2"><button className={button} disabled={value.rows.length >= 100} onClick={() => resize('row', value.rows.length, false)}>Añadir fila</button><button className={button} disabled={value.columns.length >= 30} onClick={() => resize('column', value.columns.length, false)}>Añadir columna</button></div>
  </>;
}
function ChartFields({ value, onChange, saving }: { value: ChartData; onChange: (value: ChartData) => void; saving: boolean }) {
  const { columns, problem } = useMemo(() => {
    try { return { columns: parseChartData(value.format, value.source).columns, problem: '' }; }
    catch (err) { return { columns: [], problem: String(err) }; }
  }, [value.format, value.source]);
  const [fileError, setFileError] = useState('');
  const loadGeneration = useRef(0), currentValue = useRef(value);
  if (saving) loadGeneration.current++;
  if (currentValue.current !== value) { currentValue.current = value; loadGeneration.current++; }
  useEffect(() => () => { loadGeneration.current++; }, []);
  return <>
    <label className={panelLabel}>Formato<select className={field} value={value.format} onChange={e => onChange({ ...value, format: e.target.value as ChartData['format'] })}><option value="csv">CSV</option><option value="json">JSON</option></select></label>
    <FileField label="Datos en CSV o JSON" accept=".csv,.json" onFile={file => { const generation = ++loadGeneration.current; if (!file) return; if (file.size > 1024 * 1024) { setFileError('Archivo demasiado grande: máximo 1 MiB.'); return; } void file.text().then(source => { if (generation !== loadGeneration.current) return; onChange({ ...currentValue.current, source, format: file.name.toLowerCase().endsWith('.json') ? 'json' : 'csv' }); setFileError(''); }).catch(err => { if (generation === loadGeneration.current) setFileError(String(err)); }); }} />
    <textarea aria-label="Datos del gráfico" className={`${field} min-h-32! font-mono!`} maxLength={1024 * 1024} value={value.source} onChange={e => onChange({ ...value, source: e.target.value })} />
    {(problem || fileError) && <p role="alert" className="text-xs text-danger">{problem || fileError}</p>}
    <label className={panelLabel}>Etiquetas<select aria-label="Columna de etiquetas" className={field} value={value.label} onChange={e => onChange({ ...value, label: e.target.value })}><option value="">Elegir columna</option>{columns.map(c => <option key={c}>{c}</option>)}</select></label>
    <fieldset><legend className="mb-1 text-[11px] text-muted">Series</legend>{columns.map(c => <label key={c} className="mr-3 inline-flex items-center gap-1.5 text-xs"><input type="checkbox" className="accent-accent" checked={value.values.includes(c)} disabled={!value.values.includes(c) && value.values.length >= 8} onChange={e => onChange({ ...value, values: e.target.checked ? [...value.values, c] : value.values.filter(v => v !== c) })} />{c}</label>)}</fieldset>
    <label className={panelLabel}>Tipo<select aria-label="Tipo de gráfico" className={field} value={value.kind} onChange={e => onChange({ ...value, kind: e.target.value as ChartData['kind'] })}><option value="bar">Barras</option><option value="line">Líneas</option></select></label>
  </>;
}
