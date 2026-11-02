import assert from "node:assert/strict";
import { test } from "node:test";
import { DecompressError } from "../../../src/core/compress/inflate.ts";
import { crc32, readZipDirectory, readZipEntry, ZIP_LIMITS, ZipError } from "../../../src/core/figma/zip.ts";
import { zipFile } from "../../helpers/figFixtures.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const text = enc("hola ".repeat(500));

function read(zip: Uint8Array, name: string, max = 1 << 20) {
  const entry = readZipDirectory(zip).find((e) => e.name === name);
  assert.ok(entry, `falta ${name}`);
  return readZipEntry(zip, entry, max);
}

test("crc32 coincide con el valor de referencia", () => {
  assert.equal(crc32(enc("123456789")), 0xcbf43926);
  assert.equal(crc32(new Uint8Array(0)), 0);
  assert.equal(crc32(enc("6789"), crc32(enc("12345"))), 0xcbf43926);
});

test("stored (vista sin copia) y deflate, con comentario al final", () => {
  const zip = zipFile([{ name: "a.txt", data: text }, { name: "b.txt", data: text, method: "deflate" }, { name: "vacío", data: new Uint8Array(0), method: "deflate" }], { comment: "comentario" });
  const dir = readZipDirectory(zip);
  assert.deepEqual(dir.map((e) => [e.name, e.method]), [["a.txt", 0], ["b.txt", 8], ["vacío", 8]]);
  const a = read(zip, "a.txt")!;
  assert.deepEqual(a, text);
  assert.equal(a.buffer, zip.buffer);
  assert.deepEqual(read(zip, "b.txt"), text);
  assert.equal(read(zip, "vacío")!.length, 0);
});

test("método no admitido → null (la entrada no se lee)", () => {
  const zip = zipFile([{ name: "x", data: text, methodCode: 12 }]);
  assert.equal(read(zip, "x"), null);
});

test("CRC mal → ZipError", () => {
  const zip = zipFile([{ name: "x", data: text, crc: 0x12345678 }, { name: "y", data: text, method: "deflate", crc: 1 }]);
  assert.throws(() => read(zip, "x"), ZipError);
  assert.throws(() => read(zip, "y"), ZipError);
});

test("tamaño declarado distinto del real → ZipError", () => {
  assert.throws(() => read(zipFile([{ name: "x", data: text, method: "deflate", size: text.length - 1 }]), "x"), /no coincide/);
  assert.throws(() => read(zipFile([{ name: "x", data: text, method: "deflate", size: text.length + 1 }]), "x"), /no coincide/);
  assert.throws(() => read(zipFile([{ name: "x", data: text, size: text.length - 1 }]), "x"), /tamaños distintos/);
});

test("tamaño declarado mayor que el tope → DecompressError antes de descomprimir", () => {
  const zip = zipFile([{ name: "x", data: text, method: "deflate" }]);
  assert.throws(() => read(zip, "x", text.length - 1), (e: unknown) => e instanceof DecompressError && /descomprimido ocupa más de/.test(e.message));
  assert.deepEqual(read(zip, "x", text.length), text);
});

test("cifrado (bit 0) → ZipError en la entrada pedida, no en las demás", () => {
  const zip = zipFile([{ name: "ok", data: text }, { name: "secreto", data: text, flags: 1 }]);
  assert.deepEqual(read(zip, "ok"), text);
  assert.throws(() => read(zip, "secreto"), /cifrada/);
});

test("ZIP64: tamaños u offset 0xFFFFFFFF, EOCD con 0xFFFF o localizador de EOCD64 → ZipError", () => {
  assert.throws(() => read(zipFile([{ name: "x", data: text, size: 0xffffffff }]), "x"), /ZIP64/);
  assert.throws(() => read(zipFile([{ name: "x", data: text, compressedSize: 0xffffffff }]), "x"), /ZIP64/);
  assert.throws(() => read(zipFile([{ name: "x", data: text, localOffset: 0xffffffff }]), "x"), /ZIP64/);
  assert.throws(() => readZipDirectory(zipFile([{ name: "x", data: text }], { eocd: { entries: 0xffff, entriesHere: 0xffff } })), /ZIP64/);
  assert.throws(() => readZipDirectory(zipFile([{ name: "x", data: text }], { eocd: { cdOffset: 0xffffffff } })), /ZIP64/);
  assert.throws(() => readZipDirectory(zipFile([{ name: "x", data: text }], { eocd64Locator: true })), /ZIP64/);
});

test("multivolumen → ZipError", () => {
  assert.throws(() => readZipDirectory(zipFile([{ name: "x", data: text }], { eocd: { disk: 1 } })), /multivolumen/);
  assert.throws(() => readZipDirectory(zipFile([{ name: "x", data: text }], { eocd: { entriesHere: 0 } })), /multivolumen/);
});

test("sin EOCD, EOCD falso o truncado → ZipError", () => {
  assert.throws(() => readZipDirectory(new Uint8Array(100)), /registro final/);
  assert.throws(() => readZipDirectory(Uint8Array.of(0x50, 0x4b, 0x05, 0x06)), /registro final/);
  const zip = zipFile([{ name: "x", data: text }]);
  // Un EOCD falso cuyo comentario no acaba al final del archivo no se toma.
  assert.throws(() => readZipDirectory(zip.subarray(0, zip.length - 1)), /registro final/);
  // EOCD falso al final (comentario 0) que apunta a un directorio que no existe.
  const fake = zipFile([{ name: "x", data: text }], { eocd: { cdOffset: 3 } });
  assert.throws(() => readZipDirectory(fake), ZipError);
});

test("directorio central y offsets fuera del archivo → ZipError", () => {
  assert.throws(() => readZipDirectory(zipFile([{ name: "x", data: text }], { eocd: { cdSize: 1_000_000 } })), /fuera del archivo/);
  assert.throws(() => readZipDirectory(zipFile([{ name: "x", data: text }], { eocd: { entries: 2, entriesHere: 2 } })), ZipError);
  assert.throws(() => read(zipFile([{ name: "x", data: text, localOffset: 1_000_000 }]), "x"), /cabecera local/);
  assert.throws(() => read(zipFile([{ name: "x", data: text, compressedSize: 1_000_000, size: 1_000_000 }]), "x", 2_000_000), /fuera del archivo/);
});

test("topes: 10 000 entradas pasan, 10 001 fallan; nombres de 512 bytes pasan, 513 fallan", () => {
  const many = (n: number) => zipFile(Array.from({ length: n }, (_, i) => ({ name: `f${i}`, data: new Uint8Array(0) })));
  assert.equal(readZipDirectory(many(ZIP_LIMITS.maxEntries)).length, 10_000);
  assert.throws(() => readZipDirectory(many(ZIP_LIMITS.maxEntries + 1)), /entradas/);
  assert.equal(readZipDirectory(zipFile([{ name: "a".repeat(512), data: text }]))[0]!.name.length, 512);
  assert.throws(() => readZipDirectory(zipFile([{ name: "a".repeat(513), data: text }])), /nombre/);
});
