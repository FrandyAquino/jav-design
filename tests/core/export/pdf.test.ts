import assert from "node:assert/strict";
import { test } from "node:test";
import { imagesToPdf, jpegSize, PdfError } from "../../../src/core/export/pdf.ts";

/** JPEG mínimo: SOI, APP0 vacío, SOF0 de w×h con 3 componentes y EOI (basta para leer el tamaño). */
function jpeg(w: number, h: number, components = 3): Uint8Array {
  const sof = [0xff, 0xc0, 0x00, 8 + components * 3, 8, h >> 8, h & 255, w >> 8, w & 255, components];
  for (let c = 0; c < components; c++) sof.push(c + 1, 0x11, 0);
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, ...sof, 0xff, 0xd9]);
}
const text = (b: Uint8Array) => new TextDecoder("latin1").decode(b);

test("jpegSize lee el SOF y rechaza lo que no es JPEG", () => {
  assert.deepEqual(jpegSize(jpeg(640, 480)), { width: 640, height: 480, components: 3 });
  assert.equal(jpegSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), null);
  assert.equal(jpegSize(jpeg(0, 10)), null);
  assert.equal(jpegSize(jpeg(10, 10).slice(0, 12)), null);
});

test("imagesToPdf: una página por imagen, tamaño en puntos y xref con offsets reales", () => {
  const pdf = imagesToPdf([
    { jpeg: jpeg(800, 600), width: 400, height: 300 },
    { jpeg: jpeg(100, 100, 1), width: 100, height: 100 },
  ]);
  const s = text(pdf);
  assert.ok(s.startsWith("%PDF-1.4"));
  assert.ok(s.trimEnd().endsWith("%%EOF"));
  assert.match(s, /\/Count 2/);
  assert.match(s, /\/MediaBox \[0 0 300 225\]/);
  assert.match(s, /\/Width 800 \/Height 600 \/ColorSpace \/DeviceRGB/);
  assert.match(s, /\/DeviceGray/);
  const startxref = Number(/startxref\n(\d+)/.exec(s)![1]);
  assert.equal(s.slice(startxref, startxref + 4), "xref");
  for (const m of s.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)) assert.match(s.slice(Number(m[1])), /^\d+ 0 obj/);
});

test("imagesToPdf se niega sin páginas, con una imagen que no es JPEG o sin tamaño", () => {
  assert.throws(() => imagesToPdf([]), PdfError);
  assert.throws(() => imagesToPdf([{ jpeg: new Uint8Array([1, 2, 3]), width: 10, height: 10 }]), /página 1/);
  assert.throws(() => imagesToPdf([{ jpeg: jpeg(10, 10), width: 0, height: 10 }]), /tamaño/);
});
