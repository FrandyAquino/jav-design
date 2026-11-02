// Decodificador de Zstandard (RFC 8878) escrito desde el RFC: marcos, skippable, bloques raw/RLE/comprimidos,
// literales raw/RLE/Huffman (1 y 4 flujos, tabla reutilizada), secuencias con modos predefinido/RLE/FSE/repetir
// y offsets repetidos. Sin diccionarios; la suma XXH64 se salta sin verificar (spec 026 · D2).
// Dato hostil: todas las lecturas se acotan al bloque y la salida al tope, que se mira antes de escribir.

import { DecompressError, OutputBuffer, TRUNCATED, tooLargeMessage } from "./inflate.ts";

export const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd] as const;

export const isZstd = (b: Uint8Array): boolean =>
  b.length >= 4 && b[0] === ZSTD_MAGIC[0] && b[1] === ZSTD_MAGIC[1] && b[2] === ZSTD_MAGIC[2] && b[3] === ZSTD_MAGIC[3];

const BAD_HEADER = "zstd: cabecera no válida";
const RESERVED = "zstd: bloque reservado";
const BAD_FSE = "zstd: tabla FSE no válida";
const BAD_HUF = "zstd: tabla Huffman no válida";
const BAD_SEQ = "zstd: secuencia fuera de rango";
const DICTIONARY = "usa una compresión que no se admite (diccionario zstd)";

const fail = (msg: string): never => {
  throw new DecompressError(msg);
};

const MAX_BLOCK = 128 * 1024;
const MAX_WINDOW = 128 * 1024 * 1024;

// ── Bits ────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Flujo inverso (§ 4.1, § 4.2.2): se lee desde el final hacia el principio; el último byte lleva un 1 de
 * marca encima de los datos. `pos` = bits que quedan; leer más allá del principio da ceros y deja `pos` < 0.
 */
class BackwardBits {
  pos: number;

  constructor(
    private readonly d: Uint8Array,
    private readonly start: number,
    end: number,
    badMessage: string,
  ) {
    if (end <= start) fail(badMessage);
    const last = d[end - 1]!;
    if (last === 0) fail(badMessage);
    this.pos = (end - start - 1) * 8 + (31 - Math.clz32(last));
  }

  /** `n` ≤ 24 bits del LE entero [start, start+n) relativo al flujo, con ceros donde no hay datos. */
  private take(lo: number, n: number): number {
    let shift = 0;
    if (lo < 0) {
      shift = -lo;
      n -= shift;
      lo = 0;
      if (n <= 0) return 0;
    }
    const d = this.d;
    const i = this.start + (lo >> 3);
    const v = d[i]! | ((d[i + 1] ?? 0) << 8) | ((d[i + 2] ?? 0) << 16) | ((d[i + 3] ?? 0) << 24);
    return (((v >>> (lo & 7)) & ((1 << n) - 1)) << shift) >>> 0;
  }

  read(n: number): number {
    if (n === 0) return 0;
    if (n > 24) {
      const hi = this.read(n - 16);
      return hi * 65536 + this.read(16);
    }
    this.pos -= n;
    return this.take(this.pos, n);
  }

  peek(n: number): number {
    return this.take(this.pos - n, n);
  }
}

/** Lector LSB primero de la descripción de una tabla FSE (§ 4.1.1). */
class ForwardBits {
  bit = 0;

  constructor(
    private readonly d: Uint8Array,
    private readonly start: number,
    private readonly end: number,
  ) {}

  read(n: number): number {
    let v = 0;
    for (let k = 0; k < n; k++) {
      const p = this.start + (this.bit >> 3);
      if (p >= this.end) fail(TRUNCATED);
      v |= ((this.d[p]! >> (this.bit & 7)) & 1) << k;
      this.bit++;
    }
    return v;
  }

  peek(n: number): number {
    const save = this.bit;
    let v = 0;
    for (let k = 0; k < n; k++) {
      const p = this.start + (this.bit >> 3);
      if (p < this.end) v |= ((this.d[p]! >> (this.bit & 7)) & 1) << k;
      this.bit++;
    }
    this.bit = save;
    return v;
  }

  bytes(): number {
    return (this.bit + 7) >> 3;
  }
}

// ── FSE (§ 4.1) ─────────────────────────────────────────────────────────────────────────────────────

interface FseTable {
  log: number;
  symbol: Uint8Array;
  nbBits: Uint8Array;
  base: Int32Array;
}

/** Tabla de decodificación a partir de las probabilidades normalizadas (−1 = «menos de 1»). */
function buildFse(norm: ArrayLike<number>, count: number, log: number): FseTable {
  const size = 1 << log;
  const symbol = new Uint8Array(size);
  const nbBits = new Uint8Array(size);
  const base = new Int32Array(size);
  const next = new Int32Array(count);
  let high = size - 1;
  let total = 0;
  for (let s = 0; s < count; s++) {
    const p = norm[s]!;
    if (p === -1) {
      symbol[high--] = s;
      next[s] = 1;
      total += 1;
    } else {
      next[s] = p;
      total += p;
    }
  }
  if (total !== size) fail(BAD_FSE);
  const step = (size >> 1) + (size >> 3) + 3;
  const mask = size - 1;
  let pos = 0;
  for (let s = 0; s < count; s++) {
    const p = norm[s]!;
    for (let i = 0; i < p; i++) {
      symbol[pos] = s;
      do pos = (pos + step) & mask;
      while (pos > high);
    }
  }
  if (pos !== 0) fail(BAD_FSE);
  for (let u = 0; u < size; u++) {
    const s = symbol[u]!;
    const state = next[s]!++;
    const bits = log - (31 - Math.clz32(state));
    nbBits[u] = bits;
    base[u] = (state << bits) - size;
  }
  return { log, symbol, nbBits, base };
}

/** Lee la descripción de una tabla FSE en [start, end). Devuelve la tabla y los bytes que ocupa. */
function readFse(d: Uint8Array, start: number, end: number, maxLog: number, maxSymbol: number): [FseTable, number] {
  const r = new ForwardBits(d, start, end);
  const log = r.read(4) + 5;
  if (log > maxLog) fail(BAD_FSE);
  const norm = new Int32Array(maxSymbol + 1);
  let remaining = (1 << log) + 1;
  let threshold = 1 << log;
  let nbBits = log + 1;
  let s = 0;
  while (remaining > 1) {
    if (s > maxSymbol) fail(BAD_FSE);
    const max = 2 * threshold - 1 - remaining;
    let value: number;
    const low = r.peek(nbBits - 1);
    if (low < max) {
      value = r.read(nbBits - 1);
    } else {
      value = r.read(nbBits);
      if (value >= threshold) value -= max;
    }
    const prob = value - 1;
    remaining -= prob < 0 ? -prob : prob;
    norm[s++] = prob;
    if (prob === 0) {
      // Ceros seguidos: banderas de 2 bits; 3 = «tres más y sigue».
      for (;;) {
        const rep = r.read(2);
        s += rep;
        if (s > maxSymbol + 1) fail(BAD_FSE);
        if (rep !== 3) break;
      }
    }
    while (remaining < threshold && threshold > 1) {
      nbBits--;
      threshold >>= 1;
    }
  }
  if (remaining !== 1 || s > maxSymbol + 1) fail(BAD_FSE);
  return [buildFse(norm, s, log), r.bytes()];
}

function rleFse(sym: number): FseTable {
  return { log: 0, symbol: Uint8Array.of(sym), nbBits: Uint8Array.of(0), base: Int32Array.of(0) };
}

// Distribuciones predefinidas (§ 3.1.1.3.2.2).
const LL_DEFAULT = [
  4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1,
];
const ML_DEFAULT = [
  1, 4, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, -1,
];
const OF_DEFAULT = [1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1];

let PREDEFINED: [FseTable, FseTable, FseTable] | null = null;
function predefined(): [FseTable, FseTable, FseTable] {
  PREDEFINED ??= [buildFse(LL_DEFAULT, 36, 6), buildFse(OF_DEFAULT, 29, 5), buildFse(ML_DEFAULT, 53, 6)];
  return PREDEFINED;
}

// Códigos de longitud (§ 3.1.1.3.2.1.1).
const LL_BASE = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024,
  2048, 4096, 8192, 16384, 32768, 65536,
];
const LL_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
const ML_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33,
  34, 35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515, 1027, 2051, 4099, 8195, 16387, 32771, 65539,
];
const ML_BITS = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3,
  4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16,
];

// ── Huffman (§ 4.2) ─────────────────────────────────────────────────────────────────────────────────

interface HufTable {
  bits: number;
  symbol: Uint8Array;
  nbBits: Uint8Array;
}

const MAX_HUF_BITS = 11;

function buildHuffman(weights: Uint8Array, count: number): HufTable {
  if (count === 0) fail(BAD_HUF);
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const w = weights[i]!;
    if (w > MAX_HUF_BITS) fail(BAD_HUF);
    if (w > 0) sum += 1 << (w - 1);
  }
  if (sum === 0) fail(BAD_HUF);
  const bits = 32 - Math.clz32(sum);
  if (bits > MAX_HUF_BITS) fail(BAD_HUF);
  const rest = (1 << bits) - sum;
  if ((rest & (rest - 1)) !== 0) fail(BAD_HUF);
  if (count + 1 > 256) fail(BAD_HUF);
  const all = new Uint8Array(count + 1);
  all.set(weights.subarray(0, count));
  all[count] = 32 - Math.clz32(rest);
  // Prefijos por peso ascendente (los más largos primero) y, dentro del peso, por símbolo.
  const rankCount = new Int32Array(bits + 2);
  for (const w of all) rankCount[w]!++;
  const rankStart = new Int32Array(bits + 2);
  let next = 0;
  for (let w = 1; w <= bits; w++) {
    rankStart[w] = next;
    next += rankCount[w]! << (w - 1);
  }
  const size = 1 << bits;
  if (next !== size) fail(BAD_HUF);
  const symbol = new Uint8Array(size);
  const nbBits = new Uint8Array(size);
  for (let s = 0; s <= count; s++) {
    const w = all[s]!;
    if (w === 0) continue;
    const len = 1 << (w - 1);
    const at = rankStart[w]!;
    symbol.fill(s, at, at + len);
    nbBits.fill(bits + 1 - w, at, at + len);
    rankStart[w] = at + len;
  }
  return { bits, symbol, nbBits };
}

/** Descripción del árbol (§ 4.2.1). Devuelve la tabla y los bytes que ocupa. */
function readHuffmanTree(d: Uint8Array, p: number, end: number): [HufTable, number] {
  if (p >= end) fail(TRUNCATED);
  const h = d[p]!;
  const weights = new Uint8Array(256);
  let count = 0;
  if (h >= 128) {
    count = h - 127;
    const bytes = (count + 1) >> 1;
    if (p + 1 + bytes > end) fail(TRUNCATED);
    for (let i = 0; i < count; i++) {
      const b = d[p + 1 + (i >> 1)]!;
      weights[i] = i & 1 ? b & 15 : b >> 4;
    }
    return [buildHuffman(weights, count), 1 + bytes];
  }
  if (h === 0) fail(BAD_HUF);
  const s = p + 1;
  const e = s + h;
  if (e > end) fail(TRUNCATED);
  // Pesos comprimidos con FSE: dos estados alternos sobre un flujo inverso.
  const [fse, used] = readFse(d, s, e, 6, 12);
  const bits = new BackwardBits(d, s + used, e, BAD_HUF);
  let s1 = bits.read(fse.log);
  let s2 = bits.read(fse.log);
  for (;;) {
    if (count >= 255) fail(BAD_HUF);
    weights[count++] = fse.symbol[s1]!;
    s1 = fse.base[s1]! + bits.read(fse.nbBits[s1]!);
    if (bits.pos < 0) {
      weights[count++] = fse.symbol[s2]!;
      break;
    }
    if (count >= 255) fail(BAD_HUF);
    weights[count++] = fse.symbol[s2]!;
    s2 = fse.base[s2]! + bits.read(fse.nbBits[s2]!);
    if (bits.pos < 0) {
      weights[count++] = fse.symbol[s1]!;
      break;
    }
  }
  return [buildHuffman(weights, count), 1 + h];
}

function decodeHuffStream(t: HufTable, d: Uint8Array, start: number, end: number, out: Uint8Array, from: number, to: number): void {
  const r = new BackwardBits(d, start, end, BAD_HUF);
  const { bits, symbol, nbBits } = t;
  for (let i = from; i < to; i++) {
    const idx = r.peek(bits);
    out[i] = symbol[idx]!;
    r.pos -= nbBits[idx]!;
  }
  if (r.pos !== 0) fail(r.pos < 0 ? TRUNCATED : BAD_HUF);
}

// ── Marcos y bloques ────────────────────────────────────────────────────────────────────────────────

interface FrameState {
  start: number;
  huf: HufTable | null;
  ll: FseTable | null;
  of: FseTable | null;
  ml: FseTable | null;
  rep: [number, number, number];
}

const le16 = (d: Uint8Array, p: number) => d[p]! | (d[p + 1]! << 8);
const le24 = (d: Uint8Array, p: number) => d[p]! | (d[p + 1]! << 8) | (d[p + 2]! << 16);
const le32 = (d: Uint8Array, p: number) => (d[p]! | (d[p + 1]! << 8) | (d[p + 2]! << 16) | (d[p + 3]! << 24)) >>> 0;

/** Sección de literales (§ 3.1.1.3.1). Devuelve los literales y dónde empiezan las secuencias. */
function readLiterals(d: Uint8Array, p: number, end: number, st: FrameState): [Uint8Array, number] {
  if (p >= end) fail(TRUNCATED);
  const b0 = d[p]!;
  const type = b0 & 3;
  const format = (b0 >> 2) & 3;
  if (type < 2) {
    let size: number;
    let hs: number;
    if ((format & 1) === 0) {
      size = b0 >> 3;
      hs = 1;
    } else if (format === 1) {
      if (p + 2 > end) fail(TRUNCATED);
      size = (b0 >> 4) + (d[p + 1]! << 4);
      hs = 2;
    } else {
      if (p + 3 > end) fail(TRUNCATED);
      size = (b0 >> 4) + (d[p + 1]! << 4) + (d[p + 2]! << 12);
      hs = 3;
    }
    if (size > MAX_BLOCK) fail(BAD_SEQ);
    const s = p + hs;
    if (type === 0) {
      if (s + size > end) fail(TRUNCATED);
      return [d.subarray(s, s + size), s + size];
    }
    if (s + 1 > end) fail(TRUNCATED);
    return [new Uint8Array(size).fill(d[s]!), s + 1];
  }
  let regen: number;
  let comp: number;
  let hs: number;
  const streams = format === 0 ? 1 : 4;
  if (format < 2) {
    if (p + 3 > end) fail(TRUNCATED);
    const c = le24(d, p);
    regen = (c >> 4) & 0x3ff;
    comp = (c >> 14) & 0x3ff;
    hs = 3;
  } else if (format === 2) {
    if (p + 4 > end) fail(TRUNCATED);
    const c = le32(d, p);
    regen = (c >>> 4) & 0x3fff;
    comp = (c >>> 18) & 0x3fff;
    hs = 4;
  } else {
    if (p + 5 > end) fail(TRUNCATED);
    const c = le32(d, p);
    regen = (c >>> 4) & 0x3ffff;
    comp = (c >>> 22) + (d[p + 4]! << 10);
    hs = 5;
  }
  if (regen > MAX_BLOCK) fail(BAD_SEQ);
  let s = p + hs;
  const e = s + comp;
  if (e > end) fail(TRUNCATED);
  if (type === 2) {
    const [table, used] = readHuffmanTree(d, s, e);
    st.huf = table;
    s += used;
  } else if (!st.huf) fail(BAD_HUF);
  const huf = st.huf!;
  const lit = new Uint8Array(regen);
  if (streams === 1) {
    decodeHuffStream(huf, d, s, e, lit, 0, regen);
  } else {
    if (s + 6 > e) fail(TRUNCATED);
    const z1 = le16(d, s);
    const z2 = le16(d, s + 2);
    const z3 = le16(d, s + 4);
    const a = s + 6;
    const z4 = e - a - z1 - z2 - z3;
    if (z4 <= 0) fail(BAD_HUF);
    const seg = (regen + 3) >> 2;
    if (seg * 3 > regen) fail(BAD_HUF);
    decodeHuffStream(huf, d, a, a + z1, lit, 0, seg);
    decodeHuffStream(huf, d, a + z1, a + z1 + z2, lit, seg, 2 * seg);
    decodeHuffStream(huf, d, a + z1 + z2, a + z1 + z2 + z3, lit, 2 * seg, 3 * seg);
    decodeHuffStream(huf, d, a + z1 + z2 + z3, e, lit, 3 * seg, regen);
  }
  return [lit, e];
}

/** Tabla de un tipo de símbolo según su modo (§ 3.1.1.3.2.1). Devuelve la tabla y la nueva posición. */
function readTable(
  mode: number,
  d: Uint8Array,
  p: number,
  end: number,
  def: FseTable,
  prev: FseTable | null,
  maxLog: number,
  maxSymbol: number,
): [FseTable, number] {
  if (mode === 0) return [def, p];
  if (mode === 1) {
    if (p >= end) fail(TRUNCATED);
    const sym = d[p]!;
    if (sym > maxSymbol) fail(BAD_FSE);
    return [rleFse(sym), p + 1];
  }
  if (mode === 2) {
    const [t, used] = readFse(d, p, end, maxLog, maxSymbol);
    return [t, p + used];
  }
  if (!prev) fail(BAD_FSE);
  return [prev!, p];
}

function decodeCompressed(d: Uint8Array, p: number, end: number, out: OutputBuffer, st: FrameState): void {
  const blockStart = out.len;
  const [lit, seqStart] = readLiterals(d, p, end, st);
  p = seqStart;
  if (p >= end) fail(TRUNCATED);
  const b0 = d[p]!;
  let nbSeq: number;
  if (b0 < 128) {
    nbSeq = b0;
    p += 1;
  } else if (b0 < 255) {
    if (p + 2 > end) fail(TRUNCATED);
    nbSeq = ((b0 - 128) << 8) + d[p + 1]!;
    p += 2;
  } else {
    if (p + 3 > end) fail(TRUNCATED);
    nbSeq = d[p + 1]! + (d[p + 2]! << 8) + 0x7f00;
    p += 3;
  }
  let litPos = 0;
  if (nbSeq > 0) {
    if (p >= end) fail(TRUNCATED);
    const modes = d[p++]!;
    if (modes & 3) fail(BAD_FSE);
    const [defLL, defOF, defML] = predefined();
    let ll: FseTable, of: FseTable, ml: FseTable;
    [ll, p] = readTable(modes >> 6, d, p, end, defLL, st.ll, 9, 35);
    [of, p] = readTable((modes >> 4) & 3, d, p, end, defOF, st.of, 8, 31);
    [ml, p] = readTable((modes >> 2) & 3, d, p, end, defML, st.ml, 9, 52);
    st.ll = ll;
    st.of = of;
    st.ml = ml;
    const r = new BackwardBits(d, p, end, TRUNCATED);
    let sLL = r.read(ll.log);
    let sOF = r.read(of.log);
    let sML = r.read(ml.log);
    const rep = st.rep;
    for (let n = 0; n < nbSeq; n++) {
      const ofCode = of.symbol[sOF]!;
      const mlCode = ml.symbol[sML]!;
      const llCode = ll.symbol[sLL]!;
      if (ofCode > 31) fail(BAD_SEQ);
      const ofValue = 2 ** ofCode + r.read(ofCode);
      const matchLen = ML_BASE[mlCode]! + r.read(ML_BITS[mlCode]!);
      const litLen = LL_BASE[llCode]! + r.read(LL_BITS[llCode]!);
      let offset: number;
      if (ofValue > 3) {
        offset = ofValue - 3;
        rep[2] = rep[1];
        rep[1] = rep[0];
        rep[0] = offset;
      } else {
        const idx = ofValue - 1 + (litLen === 0 ? 1 : 0);
        if (idx === 0) offset = rep[0];
        else {
          offset = idx === 3 ? rep[0] - 1 : rep[idx]!;
          if (offset <= 0) fail(BAD_SEQ);
          if (idx !== 1) rep[2] = rep[1];
          rep[1] = rep[0];
          rep[0] = offset;
        }
      }
      if (n + 1 < nbSeq) {
        sLL = ll.base[sLL]! + r.read(ll.nbBits[sLL]!);
        sML = ml.base[sML]! + r.read(ml.nbBits[sML]!);
        sOF = of.base[sOF]! + r.read(of.nbBits[sOF]!);
      }
      if (r.pos < 0) fail(TRUNCATED);
      // Ejecutar: literales y luego la copia, que puede solaparse con lo que escribe.
      if (litPos + litLen > lit.length) fail(BAD_SEQ);
      if (out.len - blockStart + litLen + matchLen > MAX_BLOCK) fail(BAD_SEQ);
      out.need(litLen);
      out.buf.set(lit.subarray(litPos, litPos + litLen), out.len);
      out.len += litLen;
      litPos += litLen;
      if (offset > out.len - st.start) fail(BAD_SEQ);
      out.copyMatch(offset, matchLen);
    }
    if (r.pos !== 0) fail(BAD_SEQ);
  } else if (p !== end) fail(BAD_SEQ);
  const rest = lit.length - litPos;
  if (out.len - blockStart + rest > MAX_BLOCK) fail(BAD_SEQ);
  out.need(rest);
  out.buf.set(lit.subarray(litPos), out.len);
  out.len += rest;
}

/** Un marco desde `p` (ya pasado el magic). Devuelve la posición tras el marco. */
function decodeFrame(d: Uint8Array, p: number, out: OutputBuffer): number {
  if (p >= d.length) fail(TRUNCATED);
  const fhd = d[p++]!;
  const fcsFlag = fhd >> 6;
  const single = (fhd >> 5) & 1;
  if (fhd & 0x08) fail(BAD_HEADER);
  const checksum = (fhd >> 2) & 1;
  const dictFlag = fhd & 3;
  let window = 0;
  if (!single) {
    if (p >= d.length) fail(TRUNCATED);
    const wd = d[p++]!;
    const log = 10 + (wd >> 3);
    const baseSize = 2 ** log;
    window = baseSize + (baseSize / 8) * (wd & 7);
    if (window > MAX_WINDOW) fail(BAD_HEADER);
  }
  const dictSize = [0, 1, 2, 4][dictFlag]!;
  if (p + dictSize > d.length) fail(TRUNCATED);
  let dict = 0;
  for (let i = 0; i < dictSize; i++) dict += d[p + i]! * 2 ** (8 * i);
  p += dictSize;
  if (dict !== 0) fail(DICTIONARY);
  const fcsSize = fcsFlag === 0 ? single : [0, 2, 4, 8][fcsFlag]!;
  if (p + fcsSize > d.length) fail(TRUNCATED);
  let fcs = -1;
  if (fcsSize === 1) fcs = d[p]!;
  else if (fcsSize === 2) fcs = le16(d, p) + 256;
  else if (fcsSize === 4) fcs = le32(d, p);
  else if (fcsSize === 8) fcs = le32(d, p) + le32(d, p + 4) * 2 ** 32;
  p += fcsSize;
  // Bomba declarada: se rechaza antes de decodificar nada.
  if (fcs > out.max - out.len) fail(tooLargeMessage(out.max));
  if (fcs > 0) out.need(fcs); // reserva el tamaño declarado sin cambiar `len`

  const st: FrameState = { start: out.len, huf: null, ll: null, of: null, ml: null, rep: [1, 4, 8] };
  for (let last = 0; !last; ) {
    if (p + 3 > d.length) fail(TRUNCATED);
    const h = le24(d, p);
    p += 3;
    last = h & 1;
    const type = (h >> 1) & 3;
    const size = h >>> 3;
    if (type === 3) fail(RESERVED);
    if (size > MAX_BLOCK) fail(BAD_HEADER);
    if (type === 0) {
      if (p + size > d.length) fail(TRUNCATED);
      out.need(size);
      out.buf.set(d.subarray(p, p + size), out.len);
      out.len += size;
      p += size;
    } else if (type === 1) {
      if (p + 1 > d.length) fail(TRUNCATED);
      out.need(size);
      out.buf.fill(d[p]!, out.len, out.len + size);
      out.len += size;
      p += 1;
    } else {
      if (p + size > d.length) fail(TRUNCATED);
      decodeCompressed(d, p, p + size, out, st);
      p += size;
    }
  }
  if (fcs >= 0 && out.len - st.start !== fcs) fail(BAD_HEADER);
  if (checksum) {
    if (p + 4 > d.length) fail(TRUNCATED);
    p += 4; // XXH64 sin verificar (D2).
  }
  return p;
}

/** Todos los marcos seguidos. Si un marco declara `Frame_Content_Size` > lo que queda del tope, falla antes de decodificar. */
export function zstdDecompress(input: Uint8Array, maxOutput: number): Uint8Array {
  const out = new OutputBuffer(maxOutput, input.length * 4);
  if (input.length === 0) fail(TRUNCATED);
  let p = 0;
  while (p < input.length) {
    if (p + 4 > input.length) fail(BAD_HEADER);
    const magic = le32(input, p);
    p += 4;
    if (magic === 0xfd2fb528) {
      p = decodeFrame(input, p, out);
    } else if (magic >>> 4 === 0x184d2a5) {
      if (p + 4 > input.length) fail(TRUNCATED);
      const size = le32(input, p);
      p += 4;
      if (p + size > input.length) fail(TRUNCATED);
      p += size;
    } else fail(BAD_HEADER);
  }
  return out.result();
}
