import assert from "node:assert/strict";
import { test } from "node:test";
import { sniffImage } from "../../../src/core/model/imageInfo.ts";

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));
const be16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const le16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const le24 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff];
const le32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];

function png(w: number, h: number): Uint8Array {
  return bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], be32(13), "IHDR", be32(w), be32(h), [8, 6, 0, 0, 0], [0, 0, 0, 0], be32(0), "IEND", [0xae, 0x42, 0x60, 0x82]);
}

const segment = (marker: number, payload: number[]) => [0xff, marker, ...be16(payload.length + 2), ...payload];
const sof = (marker: number, w: number, h: number) => segment(marker, [8, ...be16(h), ...be16(w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
const APP0 = segment(0xe0, [...bytes("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const DQT = segment(0xdb, [0, ...new Array(64).fill(1)]);
const DHT = segment(0xc4, [0, ...new Array(16).fill(0)]);
const SOS = segment(0xda, [1, 1, 0, 0, 0x3f, 0]);

function jpeg(sofMarker: number, w: number, h: number): Uint8Array {
  return bytes([0xff, 0xd8], APP0, DQT, [0xff, 0xff], sof(sofMarker, w, h), DHT, SOS, [0x12, 0x34], [0xff, 0xd9]);
}

const gif = (version: "87a" | "89a", w: number, h: number) => bytes(`GIF${version}`, le16(w), le16(h), [0xf0, 0, 0], [0, 0, 0, 0xff, 0xff, 0xff], ";");

function riff(chunk: string, payload: number[]): Uint8Array {
  return bytes("RIFF", le32(4 + 8 + payload.length), "WEBP", chunk, le32(payload.length), payload);
}
const webpLossy = (w: number, h: number) => riff("VP8 ", [0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a, ...le16(w), ...le16(h), 0, 0, 0, 0]);
const webpLossless = (w: number, h: number) => riff("VP8L", [0x2f, ...le32(((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14)), 0, 0, 0]);
const webpExtended = (w: number, h: number) => riff("VP8X", [0x10, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)]);

test("sniffImage lee PNG", () => {
  assert.deepEqual(sniffImage(png(1280, 720)), { type: "png", width: 1280, height: 720 });
  assert.deepEqual(sniffImage(png(1, 1)), { type: "png", width: 1, height: 1 });
});

test("sniffImage lee JPEG baseline y progresivo (con relleno 0xFF y DHT antes de buscar SOF)", () => {
  assert.deepEqual(sniffImage(jpeg(0xc0, 900, 1600)), { type: "jpeg", width: 900, height: 1600 });
  assert.deepEqual(sniffImage(jpeg(0xc2, 4000, 3000)), { type: "jpeg", width: 4000, height: 3000 });
  assert.deepEqual(sniffImage(jpeg(0xc1, 17, 9)), { type: "jpeg", width: 17, height: 9 });
});

test("sniffImage lee GIF 87a y 89a", () => {
  assert.deepEqual(sniffImage(gif("89a", 320, 200)), { type: "gif", width: 320, height: 200 });
  assert.deepEqual(sniffImage(gif("87a", 64, 48)), { type: "gif", width: 64, height: 48 });
});

test("sniffImage lee WebP VP8, VP8L y VP8X", () => {
  assert.deepEqual(sniffImage(webpLossy(800, 600)), { type: "webp", width: 800, height: 600 });
  assert.deepEqual(sniffImage(webpLossless(1024, 768)), { type: "webp", width: 1024, height: 768 });
  assert.deepEqual(sniffImage(webpLossless(16384, 1)), { type: "webp", width: 16384, height: 1 });
  assert.deepEqual(sniffImage(webpExtended(10000, 2)), { type: "webp", width: 10000, height: 2 });
});

test("sniffImage funciona con Buffer de Node (subclase de Uint8Array)", () => {
  assert.deepEqual(sniffImage(Buffer.from(png(3, 5))), { type: "png", width: 3, height: 5 });
});

test("sniffImage devuelve null para SVG, HTML y otros formatos", () => {
  assert.equal(sniffImage(bytes('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>')), null);
  assert.equal(sniffImage(bytes('<?xml version="1.0"?><svg/>')), null);
  assert.equal(sniffImage(bytes("<!doctype html><script>alert(1)</script>")), null);
  assert.equal(sniffImage(bytes("%PDF-1.7")), null);
  assert.equal(sniffImage(bytes("RIFF", le32(4), "WAVE", "fmt ")), null);
  assert.equal(sniffImage(new Uint8Array(0)), null);
  // Entradas que no son Uint8Array (desde JS sin tipos).
  assert.equal(sniffImage("\x89PNG" as unknown as Uint8Array), null);
  assert.equal(sniffImage(null as unknown as Uint8Array), null);
});

test("sniffImage devuelve null para entradas truncadas o corruptas", () => {
  const p = png(100, 100);
  for (let n = 0; n < 24; n++) assert.equal(sniffImage(p.subarray(0, n)), null, `PNG truncado a ${n}`);
  const otherChunk = png(100, 100);
  otherChunk.set(bytes("IDAT"), 12);
  assert.equal(sniffImage(otherChunk), null, "PNG sin IHDR primero");
  assert.equal(sniffImage(png(0, 10)), null, "PNG de ancho 0");
  assert.equal(sniffImage(png(0x80000000, 10)), null, "PNG fuera de rango");

  // JPEG sin SOF: llega a SOS, a EOI o se acaba.
  assert.equal(sniffImage(bytes([0xff, 0xd8], APP0, DQT, DHT, SOS, [0, 0], [0xff, 0xd9])), null);
  assert.equal(sniffImage(bytes([0xff, 0xd8], APP0, [0xff, 0xd9])), null);
  assert.equal(sniffImage(bytes([0xff, 0xd8], APP0, DQT)), null);
  assert.equal(sniffImage(bytes([0xff, 0xd8, 0xff, 0xff, 0xff])), null);
  // Longitud de segmento menor que 2 (no avanzaría) y basura entre segmentos.
  assert.equal(sniffImage(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0xff, 0xc0])), null);
  assert.equal(sniffImage(bytes([0xff, 0xd8], APP0, [0x00, 0x00], sof(0xc0, 1, 1))), null);
  const j = jpeg(0xc0, 900, 1600);
  for (let n = 0; n < 2 + APP0.length + DQT.length + 2 + 9; n++) assert.equal(sniffImage(j.subarray(0, n)), null, `JPEG truncado a ${n}`);
  assert.equal(sniffImage(jpeg(0xc0, 0, 10)), null, "JPEG de ancho 0");

  assert.equal(sniffImage(gif("89a", 10, 10).subarray(0, 9)), null);
  assert.equal(sniffImage(webpLossy(10, 10).subarray(0, 29)), null);
  const badStart = webpLossy(10, 10);
  badStart[23] = 0;
  assert.equal(sniffImage(badStart), null, "VP8 sin código de inicio");
  const badSig = webpLossless(10, 10);
  badSig[20] = 0;
  assert.equal(sniffImage(badSig), null, "VP8L sin firma 0x2F");
  assert.equal(sniffImage(webpExtended(10, 10).subarray(0, 29)), null);
  assert.equal(sniffImage(riff("ALPH", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0])), null);
});

test("sniffImage no lanza con 10 000 buffers aleatorios (también con firmas válidas)", () => {
  let seed = 0x1234567;
  const rand = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 0x100000000;
  };
  const prefixes = [[], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], [0xff, 0xd8, 0xff], [...bytes("GIF89a")], [...bytes("RIFF\0\0\0\0WEBPVP8")]];
  const types = new Set(["png", "jpeg", "gif", "webp"]);
  for (let n = 0; n < 10_000; n++) {
    const prefix = prefixes[n % prefixes.length];
    const len = Math.floor(rand() * 200);
    const buf = new Uint8Array(prefix.length + len);
    buf.set(prefix);
    // Muchos 0xFF para ejercitar el bucle de marcadores JPEG.
    for (let i = prefix.length; i < buf.length; i++) buf[i] = rand() < 0.2 ? 0xff : Math.floor(rand() * 256);
    let out: ReturnType<typeof sniffImage> = null;
    assert.doesNotThrow(() => {
      out = sniffImage(buf);
    });
    if (out !== null) {
      const r: { type: string; width: number; height: number } = out;
      assert.ok(types.has(r.type) && r.width > 0 && r.height > 0 && Number.isInteger(r.width) && Number.isInteger(r.height));
    }
  }
});
