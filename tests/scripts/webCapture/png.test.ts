import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { crc32, decodePng, encodePng, PngError, type PngFilter, type RgbaImage } from "../../../scripts/web-capture/png.ts";

/** Imagen sintética con gradientes y ruido determinista: ejercita todos los predictores. */
function synthetic(width: number, height: number, opaque = false): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  let seed = 12345;
  for (let i = 0; i < width * height; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    const x = i % width;
    const y = Math.floor(i / width);
    data[i * 4] = (x * 7) & 0xff;
    data[i * 4 + 1] = (y * 13) & 0xff;
    data[i * 4 + 2] = seed >>> 24;
    data[i * 4 + 3] = opaque ? 255 : (x + y * 3) & 0xff;
  }
  return { width, height, data };
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

function png(header: { width: number; height: number; depth?: number; color?: number; interlace?: number }, raw: Uint8Array, extra: Uint8Array[] = []): Uint8Array {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, header.width);
  view.setUint32(4, header.height);
  ihdr[8] = header.depth ?? 8;
  ihdr[9] = header.color ?? 6;
  ihdr[12] = header.interlace ?? 0;
  const parts = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk("IHDR", ihdr), ...extra, chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0))];
  return Buffer.concat(parts);
}

test("crc32 coincide con el valor de referencia de «IEND»", () => {
  assert.equal(crc32(new TextEncoder().encode("IEND")), 0xae426082);
});

test("ida y vuelta RGBA con cada filtro y con todos mezclados", () => {
  const image = synthetic(37, 23);
  const sets: PngFilter[][] = [[0], [1], [2], [3], [4], [0, 1, 2, 3, 4]];
  for (const filters of sets) {
    const decoded = decodePng(encodePng(image, { filters }));
    assert.equal(decoded.width, 37);
    assert.equal(decoded.height, 23);
    assert.deepEqual(decoded.data, image.data, `filtros ${filters.join(",")}`);
  }
});

test("ida y vuelta RGB (tipo 2) devuelve RGBA opaco", () => {
  const image = synthetic(19, 11, true);
  const bytes = encodePng(image, { rgb: true, filters: [4, 3, 1] });
  assert.equal(bytes[25], 2, "tipo de color RGB en IHDR");
  assert.deepEqual(decodePng(bytes).data, image.data);
});

test("RGB se niega si hay transparencia", () => {
  assert.throws(() => encodePng(synthetic(4, 4), { rgb: true }), PngError);
});

test("imagen de 1 × 1 y filas de un píxel", () => {
  const one = { width: 1, height: 1, data: Uint8Array.of(1, 2, 3, 4) };
  assert.deepEqual(decodePng(encodePng(one, { filters: [4] })).data, one.data);
  const column = synthetic(1, 9);
  assert.deepEqual(decodePng(encodePng(column, { filters: [0, 1, 2, 3, 4] })).data, column.data);
});

test("bloques auxiliares desconocidos se ignoran; críticos desconocidos fallan", () => {
  const raw = Uint8Array.of(0, 10, 20, 30, 255);
  const ok = decodePng(png({ width: 1, height: 1 }, raw, [chunk("tEXt", new TextEncoder().encode("a\0b"))]));
  assert.deepEqual(ok.data, Uint8Array.of(10, 20, 30, 255));
  assert.throws(() => decodePng(png({ width: 1, height: 1 }, raw, [chunk("ABCD", new Uint8Array(1))])), /crítico desconocido/);
});

test("rechaza firma, CRC, truncado y cabeceras no soportadas", () => {
  const good = encodePng(synthetic(8, 8));
  const badSig = good.slice();
  badSig[1] = 0;
  assert.throws(() => decodePng(badSig), /firma/);

  const badCrc = good.slice();
  badCrc[20] ^= 1; // dentro de los datos de IHDR
  assert.throws(() => decodePng(badCrc), /CRC/);

  assert.throws(() => decodePng(good.subarray(0, good.length - 12)), /IEND|truncad/);
  assert.throws(() => decodePng(good.subarray(0, 40)), PngError);
  assert.throws(() => decodePng(new Uint8Array(0)), /corto/);

  const raw = new Uint8Array(1 + 4);
  assert.throws(() => decodePng(png({ width: 1, height: 1, depth: 16 }, raw)), /profundidad/);
  assert.throws(() => decodePng(png({ width: 1, height: 1, color: 3 }, raw)), /tipo de color/);
  assert.throws(() => decodePng(png({ width: 1, height: 1, interlace: 1 }, raw)), /entrelazado/);
  assert.throws(() => decodePng(png({ width: 0, height: 1 }, raw)), /dimensiones/);
});

test("rechaza filtro de fila desconocido y datos de tamaño incorrecto", () => {
  assert.throws(() => decodePng(png({ width: 1, height: 1 }, Uint8Array.of(9, 0, 0, 0, 0))), /filtro de fila 9/);
  assert.throws(() => decodePng(png({ width: 2, height: 2 }, new Uint8Array(5))), /truncados/);
  // Más datos de los que pide la cabecera: se corta en el tamaño exacto (protección frente a bombas).
  assert.throws(() => decodePng(png({ width: 1, height: 1 }, new Uint8Array(1_000_000))), /superan/);
});

test("aplica topes antes de descomprimir", () => {
  const raw = new Uint8Array(1 + 4);
  assert.throws(() => decodePng(png({ width: 100_000, height: 1 }, raw)), /tope/);
  assert.throws(() => decodePng(png({ width: 4000, height: 4000 }, raw), { maxPixels: 1_000_000 }), /píxeles por encima/);
  const good = encodePng(synthetic(8, 8));
  assert.throws(() => decodePng(good, { maxBytes: 10 }), /tope/);
});

test("un PNG ambiguo, con datos tras IEND o transparencia fuera del canal alfa, no se compara", () => {
  const good = encodePng(synthetic(1, 1));
  assert.throws(() => decodePng(Buffer.concat([good, good])), /IEND/);
  const raw = Uint8Array.of(0, 0, 0, 0);
  assert.throws(() => decodePng(png({ width: 1, height: 1, color: 2 }, raw, [chunk("tRNS", new Uint8Array(6))])), /tRNS/);
  assert.throws(() => decodePng(png({ width: 1, height: 1, color: 2 }, raw, [chunk("acTL", new Uint8Array(8))])), /acTL/);
});

test("los IDAT vacíos tampoco pueden agotar la memoria del lector", () => {
  const empty = chunk("IDAT", new Uint8Array());
  const bytes = png({ width: 1, height: 1 }, new Uint8Array(5), Array(16_384).fill(empty));
  assert.throws(() => decodePng(bytes), /demasiados bloques IDAT/);
});

test("un bloque que declara más bytes de los que hay falla sin reservar", () => {
  const good = encodePng(synthetic(4, 4)).slice();
  new DataView(good.buffer).setUint32(33, 0x7fffffff); // longitud del IDAT
  assert.throws(() => decodePng(good), /se acaba antes/);
});
