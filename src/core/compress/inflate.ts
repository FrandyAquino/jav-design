// DEFLATE (RFC 1951) y envoltura zlib (RFC 1950), escrito desde los RFC. Datos hostiles: cada lectura
// se comprueba contra el buffer y la salida tiene un tope que corta antes de escribir el byte de más.

/** Error de descompresión. El mensaje va tras «está dañado (…)» salvo el del tope de salida. */
export class DecompressError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DecompressError";
  }
}

const MB = 1024 * 1024;

/** «descomprimido ocupa más de 200 MB», con el tope real (decimales con coma). */
export function tooLargeMessage(maxOutput: number): string {
  const mb = maxOutput / MB;
  const shown = Number.isInteger(mb) ? String(mb) : String(Math.max(0.01, Math.round(mb * 100) / 100)).replace(".", ",");
  return `descomprimido ocupa más de ${shown} MB`;
}

export const TRUNCATED = "datos truncados";

/** Salida que crece por duplicación hasta el tope; el tope se comprueba antes de escribir. */
export class OutputBuffer {
  buf: Uint8Array;
  len = 0;
  readonly max: number;

  constructor(maxOutput: number, hint: number) {
    if (!Number.isFinite(maxOutput) || maxOutput < 0) throw new RangeError("maxOutput no válido");
    this.max = Math.floor(maxOutput);
    this.buf = new Uint8Array(Math.min(this.max, Math.max(1024, hint)));
  }

  /** Asegura sitio para `extra` bytes más; si no caben en el tope, falla sin escribir nada. */
  need(extra: number): void {
    const end = this.len + extra;
    if (end > this.max) throw new DecompressError(tooLargeMessage(this.max));
    if (end <= this.buf.length) return;
    let size = Math.max(1024, this.buf.length * 2);
    while (size < end) size *= 2;
    const next = new Uint8Array(Math.min(size, this.max));
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }

  /** Copia `length` bytes desde `dist` atrás (con solape, como pide LZ77). El llamador ya validó `dist`. */
  copyMatch(dist: number, length: number): void {
    this.need(length);
    const b = this.buf;
    let o = this.len;
    let s = o - dist;
    if (dist >= length) b.copyWithin(o, s, s + length);
    else for (const end = o + length; o < end; ) b[o++] = b[s++]!;
    this.len += length;
  }

  result(): Uint8Array {
    return this.len === this.buf.length ? this.buf : this.buf.slice(0, this.len);
  }
}

// Tablas del RFC 1951 § 3.2.5.
const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const MAX_BITS = 15;

const BAD_BLOCK = "deflate: bloque no válido";
const BAD_CODE = "deflate: código Huffman no válido";
const BAD_DIST = "deflate: distancia fuera de rango";

/** Tabla de decodificación directa: índice = siguientes `bits` bits; valor = símbolo << 4 | longitud (0 = sin código). */
interface Huffman {
  table: Int32Array;
  bits: number;
}

/** Códigos canónicos (§ 3.2.2). Sobresuscrito → error; incompleto se admite y un hueco falla al leerlo. */
function buildHuffman(lengths: ArrayLike<number>, count: number): Huffman {
  const blCount = new Int32Array(MAX_BITS + 1);
  let maxLen = 0;
  for (let i = 0; i < count; i++) {
    const l = lengths[i]!;
    blCount[l]!++;
    if (l > maxLen) maxLen = l;
  }
  blCount[0] = 0;
  let left = 1;
  for (let len = 1; len <= MAX_BITS; len++) {
    left = (left << 1) - blCount[len]!;
    if (left < 0) throw new DecompressError(BAD_CODE);
  }
  const bits = Math.max(1, maxLen);
  const table = new Int32Array(1 << bits);
  const next = new Int32Array(MAX_BITS + 2);
  let code = 0;
  for (let len = 1; len <= MAX_BITS; len++) {
    code = (code + blCount[len - 1]!) << 1;
    next[len] = code;
  }
  for (let sym = 0; sym < count; sym++) {
    const len = lengths[sym]!;
    if (len === 0) continue;
    const c = next[len]!++;
    // Los códigos van del bit más alto al más bajo, pero el flujo se lee desde el bit bajo: se invierte.
    let rev = 0;
    for (let i = 0; i < len; i++) rev |= ((c >> i) & 1) << (len - 1 - i);
    const entry = (sym << 4) | len;
    for (let i = rev; i < table.length; i += 1 << len) table[i] = entry;
  }
  return { table, bits };
}

let FIXED_LIT: Huffman | null = null;
let FIXED_DIST: Huffman | null = null;

function fixedTables(): [Huffman, Huffman] {
  if (!FIXED_LIT || !FIXED_DIST) {
    const lit = new Uint8Array(288);
    lit.fill(8, 0, 144);
    lit.fill(9, 144, 256);
    lit.fill(7, 256, 280);
    lit.fill(8, 280, 288);
    FIXED_LIT = buildHuffman(lit, 288);
    // 32 códigos: 30 y 31 existen en el código fijo pero no son distancias válidas.
    FIXED_DIST = buildHuffman(new Uint8Array(32).fill(5), 32);
  }
  return [FIXED_LIT, FIXED_DIST];
}

/** Lector de bits LSB primero (§ 3.1.1). */
class BitReader {
  private pos: number;
  private bitBuf = 0;
  private bitCnt = 0;

  constructor(
    private readonly data: Uint8Array,
    start: number,
  ) {
    this.pos = start;
  }

  private fill(n: number): void {
    while (this.bitCnt < n) {
      if (this.pos >= this.data.length) throw new DecompressError(TRUNCATED);
      this.bitBuf |= this.data[this.pos++]! << this.bitCnt;
      this.bitCnt += 8;
    }
  }

  bits(n: number): number {
    if (n === 0) return 0;
    this.fill(n);
    const v = this.bitBuf & ((1 << n) - 1);
    this.bitBuf >>>= n;
    this.bitCnt -= n;
    return v;
  }

  decode(h: Huffman): number {
    // Mira `h.bits` bits si los hay; al final del flujo puede haber menos y el código ser más corto.
    while (this.bitCnt < h.bits && this.pos < this.data.length) {
      this.bitBuf |= this.data[this.pos++]! << this.bitCnt;
      this.bitCnt += 8;
    }
    const entry = h.table[this.bitBuf & ((1 << h.bits) - 1)]!;
    const len = entry & 15;
    if (len === 0) throw new DecompressError(this.bitCnt < h.bits ? TRUNCATED : BAD_CODE);
    if (len > this.bitCnt) throw new DecompressError(TRUNCATED);
    this.bitBuf >>>= len;
    this.bitCnt -= len;
    return entry >> 4;
  }

  /** Bloque stored: descarta los bits hasta el siguiente byte y devuelve la posición en bytes. */
  alignToByte(): number {
    const drop = this.bitCnt & 7;
    this.bitBuf >>>= drop;
    this.bitCnt -= drop;
    // Los bytes enteros que quedan en el acumulador se devuelven al flujo.
    const back = this.bitCnt >> 3;
    this.bitBuf = 0;
    this.bitCnt = 0;
    this.pos -= back;
    return this.pos;
  }

  seek(pos: number): void {
    this.pos = pos;
  }
}

function readDynamic(r: BitReader): [Huffman, Huffman] {
  const hlit = r.bits(5) + 257;
  const hdist = r.bits(5) + 1;
  const hclen = r.bits(4) + 4;
  if (hlit > 286 || hdist > 30) throw new DecompressError(BAD_BLOCK);
  const clLens = new Uint8Array(19);
  for (let i = 0; i < hclen; i++) clLens[CL_ORDER[i]!] = r.bits(3);
  const cl = buildHuffman(clLens, 19);
  const lens = new Uint8Array(hlit + hdist);
  for (let i = 0; i < lens.length; ) {
    const sym = r.decode(cl);
    if (sym < 16) {
      lens[i++] = sym;
      continue;
    }
    let value = 0;
    let repeat: number;
    if (sym === 16) {
      if (i === 0) throw new DecompressError(BAD_BLOCK);
      value = lens[i - 1]!;
      repeat = 3 + r.bits(2);
    } else if (sym === 17) repeat = 3 + r.bits(3);
    else repeat = 11 + r.bits(7);
    if (i + repeat > lens.length) throw new DecompressError(BAD_BLOCK);
    lens.fill(value, i, i + repeat);
    i += repeat;
  }
  if (lens[256] === 0) throw new DecompressError(BAD_BLOCK);
  return [buildHuffman(lens.subarray(0, hlit), hlit), buildHuffman(lens.subarray(hlit), hdist)];
}

function inflateFrom(input: Uint8Array, start: number, maxOutput: number): Uint8Array {
  const out = new OutputBuffer(maxOutput, input.length * 4);
  const r = new BitReader(input, start);
  for (let final = 0; !final; ) {
    final = r.bits(1);
    const type = r.bits(2);
    if (type === 0) {
      const p = r.alignToByte();
      if (p + 4 > input.length) throw new DecompressError(TRUNCATED);
      const len = input[p]! | (input[p + 1]! << 8);
      const nlen = input[p + 2]! | (input[p + 3]! << 8);
      if ((len ^ 0xffff) !== nlen) throw new DecompressError(BAD_BLOCK);
      if (p + 4 + len > input.length) throw new DecompressError(TRUNCATED);
      out.need(len);
      out.buf.set(input.subarray(p + 4, p + 4 + len), out.len);
      out.len += len;
      r.seek(p + 4 + len);
      continue;
    }
    if (type === 3) throw new DecompressError(BAD_BLOCK);
    const [lit, dist] = type === 1 ? fixedTables() : readDynamic(r);
    for (;;) {
      const sym = r.decode(lit);
      if (sym < 256) {
        out.need(1);
        out.buf[out.len++] = sym;
        continue;
      }
      if (sym === 256) break;
      const li = sym - 257;
      if (li >= 29) throw new DecompressError(BAD_CODE);
      const length = LEN_BASE[li]! + r.bits(LEN_EXTRA[li]!);
      const di = r.decode(dist);
      if (di >= 30) throw new DecompressError(BAD_DIST);
      const d = DIST_BASE[di]! + r.bits(DIST_EXTRA[di]!);
      if (d > out.len) throw new DecompressError(BAD_DIST);
      out.copyMatch(d, length);
    }
  }
  return out.result();
}

/** Solo DEFLATE en bruto (lo usa el ZIP, que nunca lleva envoltura). */
export function inflateRaw(input: Uint8Array, maxOutput: number): Uint8Array {
  return inflateFrom(input, 0, maxOutput);
}

/** ¿Empieza por una cabecera zlib (RFC 1950)? `CMF` = 0x78 y `(CMF·256 + FLG) % 31 = 0`. */
export function isZlib(b: Uint8Array): boolean {
  return b.length >= 2 && b[0] === 0x78 && ((b[0] << 8) | b[1]!) % 31 === 0;
}

/** DEFLATE en bruto o con envoltura zlib (Adler-32 no se comprueba). Lanza DecompressError. */
export function inflate(input: Uint8Array, maxOutput: number): Uint8Array {
  if (!isZlib(input)) return inflateFrom(input, 0, maxOutput);
  // FDICT: un diccionario preestablecido que no tenemos.
  if (input[1]! & 0x20) throw new DecompressError(BAD_BLOCK);
  return inflateFrom(input, 2, maxOutput);
}
