import assert from "node:assert/strict";
import { test } from "node:test";
import { constants as Z, zstdCompressSync } from "node:zlib";
import { DecompressError, tooLargeMessage } from "../../../src/core/compress/inflate.ts";
import { isZstd, ZSTD_MAGIC, zstdDecompress } from "../../../src/core/compress/zstd.ts";

const MB = 1024 * 1024;

/** Generador determinista (xorshift32) para que un fallo se pueda repetir. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s;
  };
}

function random(n: number, seed = 1): Uint8Array {
  const r = rng(seed);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = r() & 255;
  return out;
}

/** Frases de un vocabulario pequeño: literales con Huffman y muchas coincidencias. */
function text(n: number, seed = 7): Uint8Array {
  const words = ["capa", "marco", "texto", "relleno", "borde", "sombra", "página", "componente", "instancia", "vector", "Figma", "Jav", "auto layout", "gap", "padding"];
  const r = rng(seed);
  let s = "";
  while (s.length < n) s += words[r() % words.length] + (r() % 9 === 0 ? ".\n" : " ") + (r() % 13 === 0 ? String(r() % 1000) : "");
  return new TextEncoder().encode(s).subarray(0, n);
}

/** 5 MB repetitivos con variación: bloques comprimidos, RLE y secuencias largas. */
function repetitive(n: number): Uint8Array {
  const out = new Uint8Array(n);
  const r = rng(3);
  const unit = random(4096, 11);
  for (let i = 0; i < n; ) {
    const kind = r() % 4;
    const len = Math.min(n - i, 1000 + (r() % 30000));
    if (kind === 0) out.fill(r() & 255, i, i + len);
    else if (kind === 1) for (let k = 0; k < len; k++) out[i + k] = unit[(k + (r() & 7)) & 4095]!;
    else for (let k = 0; k < len; k++) out[i + k] = (k * 7) & 63;
    i += len;
  }
  return out;
}

/** Trozos copiados de una base aleatoria separados por «Q»: los literales de casi todos los bloques son «Q» (RLE). */
function singleLiteral(): Uint8Array {
  const base = random(3000, 31);
  const r = rng(17);
  const parts: number[] = [...base];
  while (parts.length < 600_000) {
    const at = r() % 2900;
    parts.push(...base.subarray(at, at + 40 + (r() % 60)), 0x51);
  }
  return Uint8Array.from(parts);
}

const zstd = (data: Uint8Array, level: number, extra: Record<number, number> = {}) =>
  new Uint8Array(zstdCompressSync(data, { params: { [Z.ZSTD_c_compressionLevel]: level, ...extra } }));

const same = (a: Uint8Array, b: Uint8Array) => assert.ok(Buffer.from(a).equals(Buffer.from(b)), `longitudes ${a.length} y ${b.length}`);

function throwsMessage(fn: () => unknown, message: string) {
  assert.throws(fn, (e: unknown) => e instanceof DecompressError && e.message === message);
}

// ── Inspector de marcos (solo para las pruebas): qué modos usa de verdad lo que produce node:zlib. ──

interface Kinds {
  blocks: Set<string>;
  literals: Set<string>;
  huffWeights: Set<string>;
  seqModes: Set<string>;
  frames: number;
  windowDescriptor: boolean;
}

function newKinds(): Kinds {
  return { blocks: new Set(), literals: new Set(), huffWeights: new Set(), seqModes: new Set(), frames: 0, windowDescriptor: false };
}

const MODE = ["predefinido", "rle", "fse", "repetir"];

function inspect(d: Uint8Array, k: Kinds): void {
  let p = 0;
  while (p < d.length) {
    const magic = (d[p]! | (d[p + 1]! << 8) | (d[p + 2]! << 16) | (d[p + 3]! << 24)) >>> 0;
    p += 4;
    if (magic !== 0xfd2fb528) {
      const size = (d[p]! | (d[p + 1]! << 8) | (d[p + 2]! << 16) | (d[p + 3]! << 24)) >>> 0;
      p += 4 + size;
      continue;
    }
    k.frames++;
    const fhd = d[p++]!;
    const single = (fhd >> 5) & 1;
    if (!single) {
      k.windowDescriptor = true;
      p++;
    }
    p += [0, 1, 2, 4][fhd & 3]!;
    p += (fhd >> 6 === 0 ? single : [0, 2, 4, 8][fhd >> 6]!);
    for (let last = 0; !last; ) {
      const h = d[p]! | (d[p + 1]! << 8) | (d[p + 2]! << 16);
      p += 3;
      last = h & 1;
      const type = (h >> 1) & 3;
      const size = h >>> 3;
      k.blocks.add(["raw", "rle", "comprimido"][type]!);
      if (type === 2) inspectCompressed(d, p, k);
      p += type === 1 ? 1 : size;
    }
    if ((fhd >> 2) & 1) p += 4;
  }
}

function inspectCompressed(d: Uint8Array, p: number, k: Kinds): void {
  const b0 = d[p]!;
  const type = b0 & 3;
  const format = (b0 >> 2) & 3;
  if (type < 2) {
    k.literals.add(type === 0 ? "raw" : "rle");
    const hs = (format & 1) === 0 ? 1 : format === 1 ? 2 : 3;
    const size = hs === 1 ? b0 >> 3 : hs === 2 ? (b0 >> 4) + (d[p + 1]! << 4) : (b0 >> 4) + (d[p + 1]! << 4) + (d[p + 2]! << 12);
    p += hs + (type === 0 ? size : 1);
  } else {
    k.literals.add(`${type === 2 ? "huffman" : "huffman-repetida"}-${format === 0 ? 1 : 4}`);
    const hs = format < 2 ? 3 : format === 2 ? 4 : 5;
    const c = (d[p]! | (d[p + 1]! << 8) | (d[p + 2]! << 16) | (d[p + 3]! << 24)) >>> 0;
    const comp = hs === 3 ? (c >> 14) & 0x3ff : hs === 4 ? (c >>> 18) & 0x3fff : (c >>> 22) + (d[p + 4]! << 10);
    if (type === 2) k.huffWeights.add(d[p + hs]! >= 128 ? "directos" : "fse");
    p += hs + comp;
  }
  const n0 = d[p]!;
  if (n0 === 0) return;
  p += n0 < 128 ? 1 : n0 < 255 ? 2 : 3;
  const modes = d[p]!;
  k.seqModes.add(`ll-${MODE[modes >> 6]}`);
  k.seqModes.add(`of-${MODE[(modes >> 4) & 3]}`);
  k.seqModes.add(`ml-${MODE[(modes >> 2) & 3]}`);
}

// ── Ida y vuelta ───────────────────────────────────────────────────────────────────────────────────

const DATA: [string, Uint8Array][] = [
  ["0 B", new Uint8Array(0)],
  ["1 B", Uint8Array.of(42)],
  ["texto", text(300_000)],
  ["1 MB aleatorio", random(MB)],
  ["5 MB repetitivo", repetitive(5 * MB)],
];

const LEVELS = [1, 3, 19];

test("zstd: ida y vuelta contra node:zlib (niveles 1, 3 y 19)", () => {
  for (const [name, data] of DATA) {
    for (const level of LEVELS) {
      const packed = zstd(data, level);
      assert.ok(isZstd(packed), `${name} nivel ${level}`);
      same(zstdDecompress(packed, data.length), data);
    }
  }
});

test("zstd: cubre bloques, literales y modos de secuencia del RFC 8878", () => {
  const k = newKinds();
    // Datos y parámetros variados para forzar cada modo; todo se comprueba también de ida y vuelta.
  const corpus: [Uint8Array, number, Record<number, number>?][] = [];
  for (const [, data] of DATA) for (const level of LEVELS) corpus.push([data, level]);
  const small = text(2000, 5);
  const narrow = new Uint8Array(200_000).map((_, i) => 97 + ((i * i) % 5));
  const mixed = new Uint8Array(400_000);
  mixed.set(text(200_000, 9), 0);
  mixed.set(random(200_000, 4), 200_000);
  corpus.push([small, 1], [small, 19], [narrow, 3], [narrow, 19], [mixed, 3], [mixed, 19]);
  corpus.push([text(1_000_000, 21), 9], [text(1_000_000, 22), 22], [repetitive(MB), -5]);
  corpus.push([text(300_000, 23), 3, { [Z.ZSTD_c_checksumFlag]: 1, [Z.ZSTD_c_contentSizeFlag]: 0 }]);
  corpus.push([singleLiteral(), 3], [singleLiteral(), 19]);
  // Alfabeto pequeño y sesgado (símbolos 0…15): los pesos Huffman van directos, sin FSE.
  const nib = rng(41);
  const nibbles = new Uint8Array(100_000).map(() => Math.min(nib() & 15, nib() & 15, nib() & 15));
  corpus.push([nibbles, 1], [nibbles, 19]);
  for (const [data, level, params] of corpus) {
    const packed = zstd(data, level, params);
    inspect(packed, k);
    same(zstdDecompress(packed, data.length), data);
  }
  assert.deepEqual([...k.blocks].sort(), ["comprimido", "raw", "rle"]);
  assert.deepEqual([...k.literals].sort(), ["huffman-1", "huffman-4", "huffman-repetida-1", "huffman-repetida-4", "raw", "rle"]);
  assert.deepEqual([...k.huffWeights].sort(), ["directos", "fse"]);
  for (const t of ["ll", "of", "ml"]) for (const m of MODE) assert.ok(k.seqModes.has(`${t}-${m}`), `secuencias ${t}-${m}: ${[...k.seqModes]}`);
  assert.ok(k.windowDescriptor);
});

test("zstd: varios marcos seguidos y marcos skippable", () => {
  const a = text(50_000, 1);
  const b = random(10_000, 2);
  const skippable = (n: number, nibble: number) => {
    const out = new Uint8Array(8 + n).fill(0xee);
    out.set([0x50 | nibble, 0x2a, 0x4d, 0x18, n & 255, (n >> 8) & 255, 0, 0]);
    return out;
  };
  const joined = Buffer.concat([skippable(5, 0), zstd(a, 3), skippable(0, 0xf), zstd(b, 1), zstd(new Uint8Array(0), 3), skippable(300, 7)]);
  const out = zstdDecompress(new Uint8Array(joined), a.length + b.length);
  same(out, new Uint8Array(Buffer.concat([a, b])));
  // Solo skippable: salida vacía.
  assert.equal(zstdDecompress(skippable(4, 2), 0).length, 0);
});

test("zstd: suma XXH64 presente se salta y marcos sin tamaño declarado", () => {
  const data = text(100_000, 4);
  const packed = zstd(data, 3, { [Z.ZSTD_c_checksumFlag]: 1, [Z.ZSTD_c_contentSizeFlag]: 0 });
  same(zstdDecompress(packed, data.length), data);
});

test("isZstd y ZSTD_MAGIC", () => {
  assert.deepEqual([...ZSTD_MAGIC], [0x28, 0xb5, 0x2f, 0xfd]);
  assert.equal(isZstd(Uint8Array.of(0x28, 0xb5, 0x2f, 0xfd, 0)), true);
  assert.equal(isZstd(Uint8Array.of(0x28, 0xb5, 0x2f)), false);
  assert.equal(isZstd(Uint8Array.of(0x78, 0x9c, 0, 0)), false);
});

// ── Topes ──────────────────────────────────────────────────────────────────────────────────────────

test("zstd: tope exacto (N pasa, N + 1 falla) con y sin tamaño declarado", () => {
  const data = repetitive(MB + 123);
  const n = data.length;
  for (const params of [{}, { [Z.ZSTD_c_contentSizeFlag]: 0 }]) {
    const packed = zstd(data, 3, params);
    same(zstdDecompress(packed, n), data);
    throwsMessage(() => zstdDecompress(packed, n - 1), tooLargeMessage(n - 1));
  }
  // Varios marcos: el tope cuenta la suma.
  const two = new Uint8Array(Buffer.concat([zstd(data, 1), zstd(data, 1)]));
  same(zstdDecompress(two, 2 * n), new Uint8Array(Buffer.concat([data, data])));
  throwsMessage(() => zstdDecompress(two, 2 * n - 1), tooLargeMessage(2 * n - 1));
});

test("zstd: bomba declarada (Frame_Content_Size de 1 GB) falla sin decodificar", () => {
  // Cabecera con FCS de 8 bytes = 1 GB y un único bloque RLE que no llega a leerse (además es mentira).
  const fcs = 1024 * MB;
  const frame = Uint8Array.of(0x28, 0xb5, 0x2f, 0xfd, 0xe0, fcs & 255, (fcs >>> 8) & 255, (fcs >>> 16) & 255, fcs >>> 24, 0, 0, 0, 0, 0x03, 0x00, 0x00, 0x00);
  throwsMessage(() => zstdDecompress(frame, 200 * MB), "descomprimido ocupa más de 200 MB");
  // Declarado justo en el tope pasa la comprobación previa.
  const data = random(1000, 3);
  const packed = zstd(data, 3);
  same(zstdDecompress(packed, 1000), data);
  throwsMessage(() => zstdDecompress(packed, 999), tooLargeMessage(999));
});

test("zstd: bomba no declarada se corta en el tope", () => {
  const zeros = new Uint8Array(64 * MB);
  const packed = zstd(zeros, 3, { [Z.ZSTD_c_contentSizeFlag]: 0 });
  assert.ok(packed.length < 64 * 1024);
  const started = Date.now();
  throwsMessage(() => zstdDecompress(packed, 4 * MB), "descomprimido ocupa más de 4 MB");
  assert.ok(Date.now() - started < 5000);
});

// ── Hostiles: cada mensaje exacto ─────────────────────────────────────────────────────────────────

const HEAD = [0x28, 0xb5, 0x2f, 0xfd];
/** Marco de un solo segmento con FCS de 1 byte y los bloques dados. */
const frame = (fcs: number, ...blocks: number[][]) => Uint8Array.from([...HEAD, 0x20, fcs, ...blocks.flat()]);
const blockHeader = (last: number, type: number, size: number) => [(size << 3) | (type << 1) | last, (size >> 5) & 255, (size >> 13) & 255];

test("zstd: hostiles con su mensaje exacto", () => {
  // Bloque bueno de referencia: «a» × 28 + «b» con literales raw y una secuencia predefinida.
  const good = [0x18, 0x61, 0x61, 0x62, 0x01, 0x00, 0x36, 0xc0, 0x02];
  same(zstdDecompress(frame(29, [...blockHeader(1, 2, good.length), ...good]), 29), new TextEncoder().encode("a".repeat(28) + "b"));

  // El mismo bloque con offsets en modo RLE (símbolo 0) y con los tres tipos en RLE (sin bits de estado).
  const ofRle = [0x18, 0x61, 0x61, 0x62, 0x01, 0x10, 0x00, 0x36, 0x16];
  same(zstdDecompress(frame(29, [...blockHeader(1, 2, ofRle.length), ...ofRle]), 29), new TextEncoder().encode("a".repeat(28) + "b"));
  const allRle = [0x18, 0x61, 0x61, 0x62, 0x01, 0x54, 0x02, 0x00, 0x17, 0x01];
  same(zstdDecompress(frame(29, [...blockHeader(1, 2, allRle.length), ...allRle]), 29), new TextEncoder().encode("a".repeat(28) + "b"));

  throwsMessage(() => zstdDecompress(Uint8Array.of(1, 2, 3, 4, 5), 10), "zstd: cabecera no válida");
  throwsMessage(() => zstdDecompress(Uint8Array.of(0x28, 0xb5, 0x2f), 10), "zstd: cabecera no válida");
  // Bit reservado de la cabecera del marco.
  throwsMessage(() => zstdDecompress(Uint8Array.from([...HEAD, 0x28, 0, 1, 0, 0]), 10), "zstd: cabecera no válida");
  // Ventana de más de 128 MB (exponente 18 → 256 MB).
  throwsMessage(() => zstdDecompress(Uint8Array.from([...HEAD, 0x00, 18 << 3, 1, 0, 0]), 10), "zstd: cabecera no válida");
  // FCS declarado que no coincide con lo decodificado.
  throwsMessage(() => zstdDecompress(frame(5, blockHeader(1, 0, 3), [1, 2, 3]), 10), "zstd: cabecera no válida");
  // Diccionario.
  throwsMessage(() => zstdDecompress(Uint8Array.from([...HEAD, 0x21, 7, 0, 1, 0, 0]), 10), "usa una compresión que no se admite (diccionario zstd)");
  // Diccionario con id 0 = sin diccionario.
  same(zstdDecompress(Uint8Array.from([...HEAD, 0x21, 0, 2, ...blockHeader(1, 0, 2), 9, 8]), 10), Uint8Array.of(9, 8));
  // Bloque reservado (tipo 3).
  throwsMessage(() => zstdDecompress(frame(1, blockHeader(1, 3, 1), [0]), 10), "zstd: bloque reservado");
  // Literales Huffman «repetidos» sin tabla anterior.
  throwsMessage(() => zstdDecompress(frame(4, blockHeader(1, 2, 6), [0x03 | (4 << 4), 0x40, 0x00, 0x80, 0x00, 0x00]), 10), "zstd: tabla Huffman no válida");
  // Árbol Huffman con pesos directos que no completan una potencia de dos (dos pesos 1 + ... → resto no potencia).
  throwsMessage(() => zstdDecompress(frame(4, blockHeader(1, 2, 8), [0x02 | (4 << 4), 0xc0, 0x00, 0x82, 0x13, 0x00, 0x01, 0x00]), 10), "zstd: tabla Huffman no válida");
  // Bits reservados del byte de modos.
  throwsMessage(() => zstdDecompress(frame(1, blockHeader(1, 2, 4), [0x08, 0x61, 0x01, 0x01]), 10), "zstd: tabla FSE no válida");
  // Modo «repetir» sin tabla anterior.
  throwsMessage(() => zstdDecompress(frame(1, blockHeader(1, 2, 5), [0x08, 0x61, 0x01, 0xfc, 0x01]), 10), "zstd: tabla FSE no válida");
  // Tabla FSE con exponente de más (Accuracy_Log 15 > 9).
  throwsMessage(() => zstdDecompress(frame(1, blockHeader(1, 2, 6), [0x08, 0x61, 0x01, 0x80, 0x0a, 0x01]), 10), "zstd: tabla FSE no válida");
  // Más literales pedidos que los que hay (LL = 2 con un literal).
  const fewLiterals = [0x08, 0x61, 0x01, 0x00, 0x36, 0xc0, 0x02];
  throwsMessage(() => zstdDecompress(frame(29, [...blockHeader(1, 2, fewLiterals.length), ...fewLiterals]), 100), "zstd: secuencia fuera de rango");
  // Offset repetido (LL = 0 → rep2 = 4) antes de que haya salida: fuera de la ventana.
  const farOffset = [0x18, 0x61, 0x61, 0x62, 0x01, 0x00, 0x36, 0x00, 0x02];
  throwsMessage(() => zstdDecompress(frame(29, [...blockHeader(1, 2, farOffset.length), ...farOffset]), 100), "zstd: secuencia fuera de rango");
  // Truncados: el marco bueno cortado por cualquier sitio.
  const whole = zstd(text(20_000, 8), 19);
  for (const cut of [4, 5, 6, 9, 20, whole.length >> 1, whole.length - 1]) {
    assert.throws(() => zstdDecompress(whole.subarray(0, cut), MB), (e: unknown) => e instanceof DecompressError, `corte en ${cut}`);
  }
  throwsMessage(() => zstdDecompress(whole.subarray(0, whole.length - 1), MB), "datos truncados");
  throwsMessage(() => zstdDecompress(Uint8Array.from(HEAD), 10), "datos truncados");
  throwsMessage(() => zstdDecompress(new Uint8Array(0), 10), "datos truncados");
  throwsMessage(() => zstdDecompress(Uint8Array.of(0x50, 0x2a, 0x4d, 0x18, 9, 0, 0, 0, 1), 10), "datos truncados");
});

test("zstd: bytes corruptos nunca escapan como otra excepción ni pasan el tope", () => {
  const base = zstd(text(60_000, 12), 19);
  const r = rng(99);
  for (let i = 0; i < 400; i++) {
    const bad = base.slice();
    for (let k = 0; k < 1 + (r() % 4); k++) bad[4 + (r() % (bad.length - 4))] = r() & 255;
    try {
      const out = zstdDecompress(bad, 70_000);
      assert.ok(out.length <= 70_000);
    } catch (e) {
      assert.ok(e instanceof DecompressError, String(e));
    }
  }
});
