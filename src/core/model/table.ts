import { z } from 'zod';

export const TableSchema = z.object({
  columns: z.array(z.number().positive().max(10000)).min(1).max(30),
  rows: z.array(z.array(z.string().max(2000)).min(1).max(30)).min(1).max(100),
  header: z.boolean(),
}).strict().refine(t => t.rows.every(row => row.length === t.columns.length), 'tabla rectangular: cada fila debe tener tantas celdas como columnas');
export type TableData = z.infer<typeof TableSchema>;

export function newTable(): TableData {
  return { columns: [1, 1, 1], rows: [['Nombre', 'Cantidad', 'Estado'], ['Elemento', '1', 'Pendiente'], ['', '', '']], header: true };
}

export function resizeTable(table: TableData, axis: 'row' | 'column', index: number, remove: boolean): TableData {
  const next = structuredClone(table);
  const length = axis === 'row' ? next.rows.length : next.columns.length;
  if (remove && length === 1) throw new Error('La tabla necesita al menos una fila y una columna.');
  if (!Number.isInteger(index) || index < 0 || index > length || (remove && index === length)) throw new Error('Posición fuera de la tabla.');
  if (axis === 'row') next.rows.splice(index, remove ? 1 : 0, ...(!remove ? [next.columns.map(() => '')] : []));
  else {
    next.columns.splice(index, remove ? 1 : 0, ...(!remove ? [1] : []));
    next.rows.forEach(row => row.splice(index, remove ? 1 : 0, ...(!remove ? [''] : [])));
  }
  return TableSchema.parse(next);
}
