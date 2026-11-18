import type { JavNode } from './types.ts';
import { chartSeries } from './chart.ts';

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
const rotate = (value: number, bits: number) => (value >>> bits) | (value << (32 - bits));

/** SHA-256 síncrono: la misma guarda funciona en applyOps puro y en lecturas del servidor. */
function sha256(text: string): string {
  const input = new TextEncoder().encode(text);
  const bytes = new Uint8Array(Math.ceil((input.length + 9) / 64) * 64);
  bytes.set(input); bytes[input.length] = 0x80;
  const view = new DataView(bytes.buffer);
  view.setUint32(bytes.length - 8, Math.floor(input.length / 0x20000000));
  view.setUint32(bytes.length - 4, input.length * 8);
  const hash = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const words = new Uint32Array(64);
  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let i = 0; i < 16; i++) words[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = words[i - 15]!, b = words[i - 2]!;
      words[i] = words[i - 16]! + (rotate(a, 7) ^ rotate(a, 18) ^ (a >>> 3)) + words[i - 7]! + (rotate(b, 17) ^ rotate(b, 19) ^ (b >>> 10));
    }
    let [a, b, c, d, e, f, g, h] = Array.from(hash) as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + ((e & f) ^ (~e & g)) + SHA256_K[i]! + words[i]!) >>> 0;
      const t2 = ((rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    for (const [i, value] of [a, b, c, d, e, f, g, h].entries()) hash[i] = hash[i]! + value;
  }
  return Array.from(hash, n => n.toString(16).padStart(8, '0')).join('');
}

export const DATA_READ_FIELDS = ['table', 'chart', 'pathText'] as const;
export type DataReadField = typeof DATA_READ_FIELDS[number];
export const DATA_READ_MAX_CHARS = 8192;
export const dataValueToken = (value: unknown): string => `data-sha256:${sha256(JSON.stringify(value ?? null))}`;
export function dataValueMatches(value: unknown, expected: unknown): boolean {
  if (typeof expected !== 'string') return false;
  return expected.startsWith('data-sha256:') ? expected === dataValueToken(value) : expected === JSON.stringify(value ?? null);
}

export function readNodeData(node: JavNode, input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('dataRead debe ser un objeto');
  const { field, offset = 0, limit = DATA_READ_MAX_CHARS, expected } = input as Record<string, unknown>;
  if (!DATA_READ_FIELDS.includes(field as DataReadField)) throw new Error('dataRead.field debe ser table, chart o pathText');
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) throw new Error('dataRead.offset inválido');
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > DATA_READ_MAX_CHARS) throw new Error(`dataRead.limit debe ser 1–${DATA_READ_MAX_CHARS}`);
  if (offset > 0 && typeof expected !== 'string') throw new Error('dataRead.expected es obligatorio al continuar una lectura');
  const value = node[field as DataReadField];
  const token = dataValueToken(value);
  if (expected !== undefined && expected !== token) throw new Error('Los datos cambiaron; reinicia la lectura desde offset 0');
  const text = JSON.stringify(value ?? null);
  if (offset > text.length) throw new Error('dataRead.offset supera el contenido');
  const end = Math.min(text.length, offset + limit);
  return { id: node.id, field: field as DataReadField, text: text.slice(offset, end), offset, nextOffset: end < text.length ? end : null, total: text.length, expected: token };
}

export function nodeDataTextMatches(node: JavNode, query: string): boolean {
  if (node.pathText?.text.toLowerCase().includes(query)) return true;
  if (node.table?.rows.some(row => row.some(cell => cell.toLowerCase().includes(query)))) return true;
  if (node.chart) {
    const { labels, series } = chartSeries(node.chart);
    return labels.some(text => text.toLowerCase().includes(query)) || series.some(s => s.name.toLowerCase().includes(query));
  }
  return false;
}
