import type { NodeInput } from './schema.ts';
export type DrawingMode = 'pencil' | 'brush';
export interface DrawingPoint { x: number; y: number }
export function freehandNode(input: DrawingPoint[], mode: DrawingMode): NodeInput {
  if (!input.length || input.length > 5000 || input.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) throw new Error('Trazo inválido (1 a 5000 puntos).');
  const pts = input.length === 1 ? [input[0]!, { x: input[0]!.x + 0.01, y: input[0]!.y }] : input;
  const x = Math.min(...pts.map(p => p.x)), y = Math.min(...pts.map(p => p.y));
  const width = Math.max(0.01, Math.max(...pts.map(p => p.x)) - x), height = Math.max(0.01, Math.max(...pts.map(p => p.y)) - y);
  return { type: 'path', name: mode === 'pencil' ? 'Lápiz' : 'Pincel', x, y, width, height, viewBox: [0, 0, width, height], paths: [{ points: pts.map(p => ({ x: p.x - x, y: p.y - y })) }], stroke: { color: '#172033', width: mode === 'pencil' ? 2 : 10, align: 'center' }, strokeCap: 'round', strokeJoin: 'round' };
}
