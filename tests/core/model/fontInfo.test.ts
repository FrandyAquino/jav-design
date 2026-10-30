import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  decodeBase64,
  encodeBase64,
  familyFromFileName,
  FONT_MIME,
  sniffFont,
  sniffFontHead,
} from "../../../src/core/model/fontInfo.ts";

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../../fixtures/fonts/${name}`, import.meta.url)));
const be16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const utf16 = (s: string) => [...s].flatMap((c) => be16(c.charCodeAt(0)));
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

function nameTable(records: { id: number; value: string; platform?: number }[]): number[] {
  const strings = records.map((r) => (r.platform === 1 ? ascii(r.value) : utf16(r.value)));
  const recs: number[] = [];
  let off = 0;
  records.forEach((r, i) => {
    const platform = r.platform ?? 3;
    recs.push(...be16(platform), ...be16(platform === 3 ? 1 : 0), ...be16(platform === 3 ? 0x409 : 0), ...be16(r.id), ...be16(strings[i].length), ...be16(off));
    off += strings[i].length;
  });
  return [...be16(0), ...be16(records.length), ...be16(6 + records.length * 12), ...recs, ...strings.flat()];
}

function os2(weight: number, italic: boolean): number[] {
  const t = new Array(78).fill(0);
  t.splice(4, 2, ...be16(weight));
  t.splice(62, 2, ...be16(italic ? 1 : 0));
  return t;
}

/** sfnt mínimo con el directorio de tablas bien formado. */
function sfnt(sig: number[], tables: Record<string, number[]>): Uint8Array {
  const entries = Object.entries(tables);
  let offset = 12 + entries.length * 16;
  const dir: number[] = [];
  const body: number[] = [];
  for (const [tag, data] of entries) {
    dir.push(...ascii(tag), ...be32(0), ...be32(offset), ...be32(data.length));
    body.push(...data);
    offset += data.length;
  }
  return Uint8Array.from([...sig, ...be16(entries.length), 0, 0, 0, 0, 0, 0, ...dir, ...body]);
}

test("las cuatro firmas y las colecciones", () => {
  assert.deepEqual(sniffFont(fixture("inter-vietnamese-wght-normal.woff2")), { format: "woff2" });
  assert.deepEqual(sniffFont(fixture("acme.woff")), { format: "woff" });
  assert.deepEqual(sniffFont(fixture("acme-bold-italic.ttf")), { format: "ttf", family: "Acme Sans", weight: 700, italic: true });
  assert.deepEqual(sniffFont(fixture("acme-regular.otf")), { format: "otf", family: "Acme Serif", weight: 400, italic: false });
  assert.equal((sniffFont(sfnt(ascii("true"), {})) as unknown), "invalid"); // sin tablas
  assert.deepEqual(sniffFont(sfnt(ascii("true"), { head: [0, 0, 0, 0] })), { format: "ttf" });
  assert.equal(sniffFont(Uint8Array.from([...ascii("ttcf"), 0, 1, 0, 0, ...new Array(20).fill(0)])), "collection");
});

test("un TTF construido aquí: nameID 16 gana a 1; OS/2 da peso y cursiva", () => {
  const ttf = sfnt([0, 1, 0, 0], {
    name: nameTable([{ id: 1, value: "Acme Sans Bold", platform: 1 }, { id: 16, value: "Acme Sans" }]),
    "OS/2": os2(700, true),
  });
  assert.deepEqual(sniffFont(ttf), { format: "ttf", family: "Acme Sans", weight: 700, italic: true });
  const onlyName1 = sfnt([0, 1, 0, 0], { name: nameTable([{ id: 1, value: "Café<Sans>" }]) });
  assert.deepEqual(sniffFont(onlyName1), { format: "ttf", family: "Caf Sans" });
});

test("entradas inválidas devuelven invalid sin lanzar", () => {
  assert.equal(sniffFont(new Uint8Array()), "invalid");
  assert.equal(sniffFont(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(40).fill(0)])), "invalid");
  assert.equal(sniffFont(Uint8Array.from([0, 1, 0, 0])), "invalid");
  assert.equal(sniffFont(fixture("acme.woff").slice(0, 20)), "invalid");
  const woff2 = fixture("inter-vietnamese-wght-normal.woff2");
  assert.equal(sniffFont(woff2.slice(0, woff2.length - 100)), "invalid");
  // Offset de tabla fuera del buffer.
  const bad = sfnt([0, 1, 0, 0], { "OS/2": os2(400, false) });
  bad.set(be32(100_000), 12 + 8);
  assert.equal(sniffFont(bad), "invalid");
  // 10.000 tablas declaradas.
  const many = sfnt([0, 1, 0, 0], { head: [0] });
  many.set(be16(10_000), 4);
  assert.equal(sniffFont(many), "invalid");
  // Registros de name que apuntan fuera de la tabla: se ignoran, no rompen.
  const name = nameTable([{ id: 1, value: "Acme" }]);
  name.splice(6 + 10, 2, ...be16(5000));
  assert.deepEqual(sniffFont(sfnt([0, 1, 0, 0], { name })), { format: "ttf" });
  // Peso fuera de rango: no se propone.
  assert.deepEqual(sniffFont(sfnt([0, 1, 0, 0], { "OS/2": os2(0, false) })), { format: "ttf", italic: false });
});

test("sniffFontHead mira solo los magic bytes", () => {
  assert.equal(sniffFontHead(encodeBase64(fixture("inter-vietnamese-wght-normal.woff2"))), "woff2");
  assert.equal(sniffFontHead(encodeBase64(fixture("acme-regular.otf"))), "otf");
  assert.equal(sniffFontHead(encodeBase64(Uint8Array.from(ascii("ttcf\0\0\0\0")))), "collection");
  assert.equal(sniffFontHead("iVBORw0KGgoAAAAN"), "invalid");
  assert.equal(sniffFontHead(""), "invalid");
  assert.equal(sniffFontHead("!!!!"), "invalid");
});

test("base64 de ida y vuelta, igual que Buffer", () => {
  for (const len of [0, 1, 2, 3, 4, 5, 255, 1000]) {
    const bytes = Uint8Array.from({ length: len }, (_, i) => (i * 37 + 11) & 0xff);
    const b64 = encodeBase64(bytes);
    assert.equal(b64, Buffer.from(bytes).toString("base64"));
    assert.deepEqual(decodeBase64(b64, len), bytes);
    assert.deepEqual(decodeBase64(b64.replace(/=+$/, ""), len), bytes);
  }
  const woff2 = fixture("inter-vietnamese-wght-normal.woff2");
  assert.deepEqual(decodeBase64(encodeBase64(woff2), woff2.length), woff2);
});

test("decodeBase64 respeta maxBytes y rechaza lo que no es base64", () => {
  assert.equal(decodeBase64("AAAAAAAA", 5), null);
  assert.deepEqual(decodeBase64("AAAAAAAA", 6), new Uint8Array(6));
  for (const bad of ["A", "AA=A", "A=AA", "AAA*", "AAAA====", "ñAAA", "AA AA"]) assert.equal(decodeBase64(bad, 100), null, bad);
});

test("familyFromFileName", () => {
  assert.deepEqual(familyFromFileName("AcmeSans-BoldItalic.woff2"), { family: "Acme Sans", weight: 700, italic: true });
  assert.deepEqual(familyFromFileName("AcmeSans-Bold.woff2"), { family: "Acme Sans", weight: 700 });
  assert.deepEqual(familyFromFileName("Acme_Sans_Italic.ttf"), { family: "Acme Sans", italic: true });
  assert.deepEqual(familyFromFileName("Roboto-Regular.ttf"), { family: "Roboto", weight: 400 });
  assert.deepEqual(familyFromFileName("Inter-VariableFont_wght.ttf"), { family: "Inter" });
  assert.deepEqual(familyFromFileName("Lato-900.otf"), { family: "Lato", weight: 900 });
  assert.deepEqual(familyFromFileName("Black-Ops-One.ttf"), { family: "Black Ops One" });
  assert.deepEqual(familyFromFileName("SemiBold.woff"), { family: "Semi Bold" });
  assert.deepEqual(familyFromFileName("¿?.ttf"), { family: "Fuente" });
});

test("FONT_MIME", () => {
  assert.deepEqual(FONT_MIME, { ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2" });
});
