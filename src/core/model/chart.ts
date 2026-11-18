import { z } from 'zod';

export interface ChartData { format: 'csv' | 'json'; source: string; label: string; values: string[]; kind: 'bar' | 'line' }
export interface DataRows { columns: string[]; rows: string[][] }

export function parseChartData(format: ChartData['format'], source: string): DataRows {
  if (source.length > 1024 * 1024) throw new Error('Datos: máximo 1 MiB de texto.');
  let matrix: string[][];
  if (format === 'json') {
    const raw: unknown = JSON.parse(source);
    if (!Array.isArray(raw) || !raw.length || raw.length > 500) throw new Error('JSON: una lista de 1 a 500 registros.');
    const first = raw[0];
    if (!first || typeof first !== 'object' || Array.isArray(first)) throw new Error('JSON: se requieren registros.');
    const columns = Object.keys(first);
    matrix = [columns, ...raw.map(row => {
      if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).length !== columns.length || columns.some(k => !Object.hasOwn(row, k))) throw new Error('JSON: todos los registros necesitan las mismas columnas.');
      return columns.map(k => {
        const value: unknown = row[k];
        if (typeof value !== 'string' && typeof value !== 'number') throw new Error('JSON: las celdas deben ser texto o número.');
        return String(value);
      });
    })];
  } else {
    matrix = []; let row: string[] = [], cell = '', quoted = false, closed = false;
    const input = source.replace(/^\uFEFF/, '');
    for (let i = 0; i < input.length; i++) {
      const ch = input[i]!;
      if (quoted) {
        if (ch === '"' && input[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') { quoted = false; closed = true; }
        else cell += ch;
      } else if (ch === '"' && !cell && !closed) quoted = true;
      else if (ch === ',' || ch === '\r' || ch === '\n') {
        row.push(cell); cell = ''; closed = false;
        if (ch !== ',') { matrix.push(row); row = []; if (ch === '\r' && input[i + 1] === '\n') i++; }
      } else {
        if (closed || ch === '"') throw new Error('CSV: comillas inválidas.');
        cell += ch;
      }
      if (matrix.length > 501 || row.length > 30 || cell.length > 10000) throw new Error('Datos: máximo 500 registros, 30 columnas y 10000 caracteres por celda.');
    }
    if (quoted) throw new Error('CSV: comillas sin cerrar.');
    if (cell || row.length || closed) { row.push(cell); matrix.push(row); }
  }
  const columns = matrix[0]?.map(s => s.trim()) ?? [];
  const rows = matrix.slice(1);
  if (!columns.length || columns.length > 30 || columns.some(c => !c || c.length > 200) || new Set(columns).size !== columns.length) throw new Error('Datos: columnas únicas con nombre (máximo 30).');
  if (!rows.length || rows.length > 500 || rows.some(r => r.length !== columns.length)) throw new Error('Datos: de 1 a 500 filas con el mismo número de columnas.');
  return { columns, rows };
}

export function chartSeries(chart: ChartData) {
  const data = parseChartData(chart.format, chart.source);
  const labelIndex = data.columns.indexOf(chart.label);
  if (labelIndex < 0) throw new Error('La columna de etiquetas no existe.');
  const series = chart.values.map(name => {
    const index = data.columns.indexOf(name);
    if (index < 0) throw new Error(`La columna ${name} no existe.`);
    return { name, values: data.rows.map(row => {
      const text = row[index]!.trim();
      const value = Number(text);
      if (!text || !Number.isFinite(value)) throw new Error(`Valor no numérico en ${name}.`);
      return value;
    }) };
  });
  return { labels: data.rows.map(r => r[labelIndex]!), series };
}

export const ChartSchema = z.object({
  format: z.enum(['csv', 'json']), source: z.string().max(1024 * 1024), label: z.string().min(1).max(200),
  values: z.array(z.string().min(1).max(200)).min(1).max(8), kind: z.enum(['bar', 'line']),
}).strict().superRefine((value, ctx) => {
  try { chartSeries(value); } catch (error) { ctx.addIssue({ code: 'custom', message: String(error) }); }
});
