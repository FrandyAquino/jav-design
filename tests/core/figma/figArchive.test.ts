import assert from "node:assert/strict";
import { test } from "node:test";
import { decompressChunk, FIG_LIMITS, readFigCanvas, readFigFile, sniffFig } from "../../../src/core/figma/figArchive.ts";
import { encodeKiwiSchema, figCanvas, figFile, FIG_SCHEMA, FigBuilder, imagePaint, pngBytes, sampleMessage, sha1Hex, solid, compress, zipFile, matrix } from "../../helpers/figFixtures.ts";

const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const types = (a: { message: { nodeChanges: { type: string }[] } }) => a.message.nodeChanges.map((n) => n.type);

test("sniffFig: cada prelude, ZIP y nada más", () => {
  assert.equal(sniffFig(ascii("fig-kiwi\x30\0\0\0")), "fig");
  assert.equal(sniffFig(ascii("fig-jam.")), "figjam");
  assert.equal(sniffFig(ascii("fig-deck")), "figdeck");
  assert.equal(sniffFig(Uint8Array.of(0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0)), "zip");
  assert.equal(sniffFig(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)), null);
  assert.equal(sniffFig(new Uint8Array(0)), null);
  assert.equal(sniffFig(ascii("fig-kiw")), null);
  assert.equal(sniffFig(ascii("FIG-KIWI")), null);
  assert.equal(sniffFig(Uint8Array.of(0x50, 0x4b, 0x05, 0x06)), null);
});

test("readFigCanvas: esquema y mensaje en deflate en bruto, zlib y zstd (todas las combinaciones)", () => {
  const message = sampleMessage();
  for (const schemaCompression of ["deflate", "zlib", "zstd"] as const)
    for (const messageCompression of ["deflate", "zlib", "zstd"] as const) {
      const out = readFigCanvas(figCanvas(message, { schemaCompression, messageCompression, version: 101 }));
      assert.equal(out.version, 101);
      assert.deepEqual(types(out), message.nodeChanges.map((n) => n.type), `${schemaCompression}/${messageCompression}`);
      assert.equal(out.message.blobs.length, 1);
    }
});

test("readFigCanvas: los trozos de más se ignoran (también uno roto al final y más de 8)", () => {
  const message = sampleMessage();
  const extra = [Uint8Array.of(1, 2, 3), new Uint8Array(0), ascii("cualquier cosa")];
  assert.equal(readFigCanvas(figCanvas(message, { extraChunks: extra })).message.nodeChanges.length, message.nodeChanges.length);
  const many = Array.from({ length: 12 }, () => Uint8Array.of(9));
  assert.equal(readFigCanvas(figCanvas(message, { extraChunks: many })).message.nodeChanges.length, message.nodeChanges.length);
  const base = figCanvas(message);
  const broken = new Uint8Array(base.length + 6);
  broken.set(base);
  broken.set([0xff, 0xff, 0, 0, 1, 2], base.length); // trozo 2 declara 65 535 bytes y trae 2
  assert.equal(readFigCanvas(broken).message.nodeChanges.length, message.nodeChanges.length);
});

test("readFigCanvas lee por nombre: campos de «Hechos» llegan a FigMessage", () => {
  const b = new FigBuilder();
  const page = b.page("Página");
  b.add(page, "RECTANGLE", { name: "Caja", size: { x: 10, y: 20 }, transform: matrix(5, 6), fillPaints: [solid(1, 0, 0)], cornerRadius: 4, phase: "CREATED" });
  const { message } = readFigCanvas(figCanvas(b.message()));
  const rect = message.nodeChanges.find((n) => n.type === "RECTANGLE")!;
  assert.equal(rect.name, "Caja");
  assert.deepEqual(rect.size, { x: 10, y: 20 });
  assert.equal(rect.transform!.m02, 5);
  assert.equal(rect.cornerRadius, 4);
  assert.equal(rect.parentIndex!.position, "!");
  assert.equal((rect.fillPaints![0] as Record<string, unknown>).type, "SOLID");
  assert.equal(message.nodeChangeCount, 3);
});

test("readFigFile: ZIP stored (como Figma) y deflate, con imágenes y meta.json", () => {
  const png = pngBytes(3, 2, [10, 20, 30, 255]);
  const hash = sha1Hex(png);
  const message = sampleMessage({ imageHash: hash });
  for (const method of ["store", "deflate"] as const) {
    const archive = readFigFile(figFile(message, { images: [png], method, fileName: "Mi diseño" }));
    assert.equal(archive.fileName, "Mi diseño");
    assert.deepEqual([...archive.images.keys()], [hash]);
    assert.deepEqual(archive.images.get(hash), png);
    assert.deepEqual(types(archive), message.nodeChanges.map((n) => n.type));
  }
});

test("readFigFile: binario fig-kiwi en bruto (antiguo, deflate) → sin imágenes", () => {
  const archive = readFigFile(figCanvas(sampleMessage(), { messageCompression: "deflate" }));
  assert.equal(archive.images.size, 0);
  assert.equal(archive.fileName, undefined);
  assert.equal(archive.message.nodeChanges[0]!.type, "DOCUMENT");
});

test("nombres de imagen: mayúsculas → minúscula; otros nombres de images/ se ignoran; repetidos: gana el primero", () => {
  const a = pngBytes(1, 1, [1, 1, 1, 255]), b = pngBytes(1, 1, [2, 2, 2, 255]);
  const upper = sha1Hex(a).toUpperCase();
  const archive = readFigFile(figFile(sampleMessage(), {
    images: {
      [`images/${upper}`]: a,
      [`images/${sha1Hex(a)}`]: b, // mismo hash en minúscula: llega después, se ignora
      [`images/${sha1Hex(b)}.png`]: b,
      [`images/${sha1Hex(b).slice(1)}`]: b,
      [`otra/${sha1Hex(b)}`]: b,
      [`images/sub/${sha1Hex(b)}`]: b,
    },
  }));
  assert.deepEqual([...archive.images.keys()], [sha1Hex(a)]);
  assert.deepEqual(archive.images.get(sha1Hex(a)), a);
});

test("canvas.fig repetido: gana el primero", () => {
  const first = figCanvas(sampleMessage());
  const second = figCanvas(sampleMessage(), { prelude: "fig-jam." });
  const archive = readFigFile(zipFile([{ name: "canvas.fig", data: first }, { name: "canvas.fig", data: second }]));
  assert.equal(archive.message.nodeChanges[0]!.type, "DOCUMENT");
});

test("meta.json: file_name en una línea ≤ 120; ausente, roto, no string o > 64 KB → sin nombre", () => {
  const msg = sampleMessage();
  assert.equal(readFigFile(figFile(msg, { fileName: "  Uno\n\tdos «tres»  " })).fileName, "Uno dos 'tres'");
  assert.equal(readFigFile(figFile(msg, { fileName: "x".repeat(300) })).fileName!.length, 120);
  assert.equal(readFigFile(figFile(msg, { fileName: null })).fileName, undefined);
  assert.equal(readFigFile(figFile(msg, { fileName: "   " })).fileName, undefined);
  const withMeta = (data: string) => readFigFile(zipFile([{ name: "canvas.fig", data: figCanvas(msg) }, { name: "meta.json", data: new TextEncoder().encode(data) }])).fileName;
  assert.equal(withMeta("{roto"), undefined);
  assert.equal(withMeta(JSON.stringify({ file_name: 42 })), undefined);
  assert.equal(withMeta(JSON.stringify({ __proto__: { file_name: "x" } })), undefined);
  assert.equal(withMeta(JSON.stringify({ file_name: "a", pad: "x".repeat(FIG_LIMITS.maxMetaBytes) })), undefined);
});

test("thumbnail.png y otras entradas se ignoran", () => {
  const archive = readFigFile(figFile(sampleMessage(), { extra: [{ name: "../../etc/passwd", data: Uint8Array.of(1) }, { name: "images", data: Uint8Array.of(1) }] }));
  assert.equal(archive.images.size, 0);
});

test("decompressChunk: zstd por magic, si no deflate (bruto o zlib)", () => {
  const data = encodeKiwiSchema(FIG_SCHEMA);
  for (const how of ["deflate", "zlib", "zstd"] as const) assert.deepEqual(decompressChunk(compress(data, how), 1 << 20), data);
});

test("una imagen rota en el ZIP no tumba el archivo (queda sin imagen)", () => {
  const png = pngBytes(1, 1, [5, 5, 5, 255]);
  const msg = new FigBuilder();
  msg.add(msg.page("P"), "RECTANGLE", { fillPaints: [imagePaint(sha1Hex(png))] });
  const zip = zipFile([{ name: "canvas.fig", data: figCanvas(msg.message()) }, { name: `images/${sha1Hex(png)}`, data: png, crc: 1 }]);
  assert.equal(readFigFile(zip).images.size, 0);
});

test("mensaje en zstd con muchos nodos (≈ 5000) se lee entero", () => {
  const b = new FigBuilder();
  const page = b.page("P");
  for (let i = 0; i < 5000; i++) b.add(page, "RECTANGLE", { name: `r${i}`, size: { x: 1, y: 1 }, fillPaints: [solid(i / 5000, 0, 0)] });
  const bytes = figFile(b.message());
  const archive = readFigFile(bytes);
  assert.equal(archive.message.nodeChanges.length, 5002);
});
