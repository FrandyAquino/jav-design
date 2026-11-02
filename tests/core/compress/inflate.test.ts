import assert from "node:assert/strict";
import { test } from "node:test";
import { constants as Z, deflateRawSync, deflateSync } from "node:zlib";
import { DecompressError, inflate, inflateRaw, isZlib, tooLargeMessage } from "../../../src/core/compress/inflate.ts";

const MB = 1024 * 1024;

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

const random = (n: number, seed = 1) => {
  const r = rng(seed);
  return new Uint8Array(n).map(() => r() & 255);
};

function text(n: number): Uint8Array {
  const words = ["capa", "marco", "texto", "relleno", "borde", "sombra", "página", "componente", "Figma", "Jav", "ñandú"];
  const r = rng(5);
  let s = "";
  while (s.length < n) s += words[r() % words.length] + (r() % 7 === 0 ? "\n" : " ");
  return new TextEncoder().encode(s).subarray(0, n);
}

function repetitive(n: number): Uint8Array {
  const out = new Uint8Array(n);
  const unit = random(5000, 9);
  for (let i = 0; i < n; i++) out[i] = i % 40_000 < 20_000 ? unit[i % 5000]! : (i >> 10) & 255;
  return out;
}

const same = (a: Uint8Array, b: Uint8Array) => assert.ok(Buffer.from(a).equals(Buffer.from(b)), `longitudes ${a.length} y ${b.length}`);
const u8 = (b: Buffer) => new Uint8Array(b);

function throwsMessage(fn: () => unknown, message: string) {
  assert.throws(fn, (e: unknown) => e instanceof DecompressError && e.message === message);
}

/** Escritor de bits LSB primero para fabricar flujos a mano. Los códigos Huffman van del bit alto al bajo. */
class Bits {
  bytes: number[] = [];
  private n = 0;
  put(value: number, count: number) {
    for (let i = 0; i < count; i++) {
      if (this.n % 8 === 0) this.bytes.push(0);
      this.bytes[this.bytes.length - 1]! |= ((value >> i) & 1) << (this.n % 8);
      this.n++;
    }
    return this;
  }
  code(value: number, count: number) {
    for (let i = count - 1; i >= 0; i--) this.put((value >> i) & 1, 1);
    return this;
  }
  done() {
    return Uint8Array.from(this.bytes);
  }
}

const DATA: [string, Uint8Array][] = [
  ["0 B", new Uint8Array(0)],
  ["1 B", Uint8Array.of(200)],
  ["texto", text(400_000)],
  ["1 MB aleatorio", random(MB)],
  ["5 MB repetitivo", repetitive(5 * MB)],
];

test("inflate: ida y vuelta contra deflateRawSync y deflateSync", () => {
  for (const [name, data] of DATA) {
    for (const level of [0, 1, 6, 9]) {
      same(inflateRaw(u8(deflateRawSync(data, { level })), data.length), data);
      same(inflate(u8(deflateRawSync(data, { level })), data.length), data);
      const z = u8(deflateSync(data, { level }));
      assert.ok(isZlib(z), `${name} ${level}`);
      same(inflate(z, data.length), data);
    }
  }
});

test("inflate: bloques stored, Huffman fijo y dinámico", () => {
  const data = text(200_000);
  const btype = (b: Uint8Array) => (b[0]! >> 1) & 3;
  const stored = u8(deflateRawSync(data, { level: 0 }));
  const fixed = u8(deflateRawSync(data, { strategy: Z.Z_FIXED }));
  const dynamic = u8(deflateRawSync(data, { level: 9 }));
  assert.deepEqual([btype(stored), btype(fixed), btype(dynamic)], [0, 1, 2]);
  for (const b of [stored, fixed, dynamic]) same(inflateRaw(b, data.length), data);
  // Huffman solo y RLE (distancia 1) de zlib.
  same(inflateRaw(u8(deflateRawSync(data, { strategy: Z.Z_HUFFMAN_ONLY })), data.length), data);
  const zeros = new Uint8Array(300_000);
  same(inflateRaw(u8(deflateRawSync(zeros, { strategy: Z.Z_RLE })), zeros.length), zeros);
  // Stored hecho a mano con un bloque vacío que no es final.
  same(inflateRaw(Uint8Array.of(0x00, 0x00, 0x00, 0xff, 0xff, 0x01, 0x02, 0x00, 0xfd, 0xff, 7, 8), 2), Uint8Array.of(7, 8));
});

test("inflate: zlib con o sin cabecera; Adler-32 no se comprueba", () => {
  const data = text(10_000);
  const z = u8(deflateSync(data));
  z[z.length - 1]! ^= 0xff;
  same(inflate(z, data.length), data);
  assert.equal(isZlib(Uint8Array.of(0x78, 0x9c)), true);
  assert.equal(isZlib(Uint8Array.of(0x78, 0x9d)), false);
  assert.equal(isZlib(Uint8Array.of(0x58, 0x85)), false);
  // FDICT: diccionario preestablecido → no válido.
  throwsMessage(() => inflate(Uint8Array.of(0x78, 0xbb, 0, 0, 0, 0, 3, 0), 10), "deflate: bloque no válido");
});

test("inflate: tope exacto (N pasa, N + 1 falla)", () => {
  for (const data of [repetitive(MB + 77), random(70_000, 3)]) {
    const n = data.length;
    for (const level of [0, 1, 9]) {
      const raw = u8(deflateRawSync(data, { level }));
      same(inflateRaw(raw, n), data);
      throwsMessage(() => inflateRaw(raw, n - 1), tooLargeMessage(n - 1));
      const z = u8(deflateSync(data, { level }));
      same(inflate(z, n), data);
      throwsMessage(() => inflate(z, n - 1), tooLargeMessage(n - 1));
    }
  }
  same(inflateRaw(u8(deflateRawSync(new Uint8Array(0))), 0), new Uint8Array(0));
  throwsMessage(() => inflateRaw(u8(deflateRawSync(Uint8Array.of(1))), 0), tooLargeMessage(0));
});

test("inflate: bomba se corta en el tope sin descomprimirla entera", () => {
  const packed = u8(deflateRawSync(new Uint8Array(200 * MB), { level: 9 }));
  assert.ok(packed.length < 300_000);
  const started = Date.now();
  throwsMessage(() => inflateRaw(packed, 200 * MB - 1), tooLargeMessage(200 * MB - 1));
  throwsMessage(() => inflateRaw(packed, 4 * MB), "descomprimido ocupa más de 4 MB");
  assert.ok(Date.now() - started < 10_000);
});

test("tooLargeMessage formatea el tope en MB", () => {
  assert.equal(tooLargeMessage(200 * MB), "descomprimido ocupa más de 200 MB");
  assert.equal(tooLargeMessage(2.5 * MB), "descomprimido ocupa más de 2,5 MB");
  assert.equal(tooLargeMessage(10), "descomprimido ocupa más de 0,01 MB");
});

test("inflate: hostiles con su mensaje exacto", () => {
  // Tipo de bloque 3.
  throwsMessage(() => inflateRaw(Uint8Array.of(0x07), 10), "deflate: bloque no válido");
  // Stored con NLEN que no es el complemento de LEN.
  throwsMessage(() => inflateRaw(Uint8Array.of(0x01, 0x05, 0x00, 0x00, 0x00), 10), "deflate: bloque no válido");
  // Dinámico con HLIT > 286 (31 + 257 = 288).
  throwsMessage(() => inflateRaw(new Bits().put(1, 1).put(2, 2).put(31, 5).put(0, 5).put(0, 4).done(), 10), "deflate: bloque no válido");
  // Dinámico con HDIST > 30.
  throwsMessage(() => inflateRaw(new Bits().put(1, 1).put(2, 2).put(0, 5).put(30, 5).put(0, 4).done(), 10), "deflate: bloque no válido");
  // Longitudes de código sobresuscritas (cuatro códigos de 1 bit).
  throwsMessage(() => inflateRaw(new Bits().put(1, 1).put(2, 2).put(0, 5).put(0, 5).put(0, 4).put(1, 3).put(1, 3).put(1, 3).put(1, 3).done(), 10), "deflate: código Huffman no válido");
  // Repetir (16) sin longitud anterior: código de longitudes con 16 y 0 de 1 bit cada uno.
  {
    const b = new Bits().put(1, 1).put(2, 2).put(0, 5).put(0, 5).put(0, 4);
    b.put(1, 3).put(0, 3).put(0, 3).put(1, 3); // 16 → 1 bit, 17 → 0, 18 → 0, 0 → 1 bit
    b.code(1, 1).put(0, 2); // símbolo 16 (código 1: el 0 va antes por orden canónico) lo primero
    throwsMessage(() => inflateRaw(b.done(), 10), "deflate: bloque no válido");
  }
  // Fijo: longitud 3 a distancia 1 sin nada escrito antes.
  throwsMessage(() => inflateRaw(new Bits().put(1, 1).put(1, 2).code(1, 7).code(0, 5).done(), 10), "deflate: distancia fuera de rango");
  // Fijo: código de distancia 30 (reservado).
  throwsMessage(() => inflateRaw(new Bits().put(1, 1).put(1, 2).code(0x30 + 65, 8).code(1, 7).code(30, 5).done(), 10), "deflate: distancia fuera de rango");
  // Fijo: «A», luego distancia 2 con un solo byte escrito.
  throwsMessage(() => inflateRaw(new Bits().put(1, 1).put(1, 2).code(0x30 + 65, 8).code(1, 7).code(1, 5).done(), 10), "deflate: distancia fuera de rango");
  // Fijo: código de longitud 286 (reservado, 8 bits 11000110).
  throwsMessage(() => inflateRaw(new Bits().put(1, 1).put(1, 2).code(0xc6, 8).put(0, 8).done(), 10), "deflate: código Huffman no válido");
  // Lo bueno de referencia: «A» + longitud 3 a distancia 1 + fin.
  same(inflateRaw(new Bits().put(1, 1).put(1, 2).code(0x30 + 65, 8).code(1, 7).code(0, 5).code(0, 7).done(), 10), Uint8Array.of(65, 65, 65, 65));
  // Truncados.
  throwsMessage(() => inflateRaw(new Uint8Array(0), 10), "datos truncados");
  throwsMessage(() => inflateRaw(Uint8Array.of(0x01, 0x05, 0x00, 0xfa, 0xff, 1, 2), 10), "datos truncados");
  const whole = u8(deflateRawSync(text(50_000), { level: 9 }));
  throwsMessage(() => inflateRaw(whole.subarray(0, whole.length - 3), MB), "datos truncados");
  for (const cut of [1, 2, 10, whole.length >> 1]) assert.throws(() => inflateRaw(whole.subarray(0, cut), MB), DecompressError);
  // Bloque no final sin el siguiente.
  throwsMessage(() => inflateRaw(Uint8Array.of(0x00, 0x00, 0x00, 0xff, 0xff), 10), "datos truncados");
});

test("inflate: bytes corruptos nunca escapan como otra excepción ni pasan el tope", () => {
  const base = u8(deflateRawSync(text(60_000), { level: 9 }));
  const r = rng(77);
  for (let i = 0; i < 400; i++) {
    const bad = base.slice();
    for (let k = 0; k < 1 + (r() % 4); k++) bad[r() % bad.length] = r() & 255;
    try {
      assert.ok(inflateRaw(bad, 70_000).length <= 70_000);
    } catch (e) {
      assert.ok(e instanceof DecompressError, String(e));
    }
  }
});
