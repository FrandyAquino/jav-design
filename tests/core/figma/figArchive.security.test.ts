import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { FIG_ERRORS, FIG_LIMITS, FigImportError, readFigCanvas, readFigFile } from "../../../src/core/figma/figArchive.ts";
import { canvasFromChunks, compress, def, encodeKiwiMessage, encodeKiwiSchema, encodeFigMessage, figCanvas, figFile, FigBuilder, KiwiWriter, sampleMessage, zipFile } from "../../helpers/figFixtures.ts";

/** Lanza `FigImportError` con el motivo exacto. */
function fails(run: () => unknown, message: string) {
  assert.throws(run, (e: unknown) => {
    assert.ok(e instanceof FigImportError, `no es FigImportError: ${String(e)}`);
    assert.equal(e.message, message);
    return true;
  });
}

const MB = 1024 * 1024;
const raw = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
/** Esquema mínimo válido (en deflate) para poner delante de un mensaje hostil. */
const schema = () => compress(encodeKiwiSchema([def("Message", "MESSAGE", ["n:uint"])]), "deflate");

test("FigJam y Slides → motivo exacto, en bruto y dentro del ZIP", () => {
  fails(() => readFigFile(figCanvas(sampleMessage(), { prelude: "fig-jam." })), FIG_ERRORS.figjam);
  fails(() => readFigFile(figCanvas(sampleMessage(), { prelude: "fig-deck" })), FIG_ERRORS.figdeck);
  fails(() => readFigFile(figFile(sampleMessage(), { canvas: { prelude: "fig-jam." } })), FIG_ERRORS.figjam);
  fails(() => readFigFile(figFile(sampleMessage(), { canvas: { prelude: "fig-deck" } })), FIG_ERRORS.figdeck);
  fails(() => readFigCanvas(raw("fig-jam.")), FIG_ERRORS.figjam);
  assert.equal(FIG_ERRORS.figjam, "es un archivo de FigJam; solo se importan archivos de diseño de Figma");
  assert.equal(FIG_ERRORS.figdeck, "es una presentación de Figma Slides; solo se importan archivos de diseño de Figma");
});

test("ni Figma ni ZIP (PNG, vacío, texto) → «no es un archivo de Figma»", () => {
  fails(() => readFigFile(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)), FIG_ERRORS.notFig);
  fails(() => readFigFile(new Uint8Array(0)), FIG_ERRORS.notFig);
  fails(() => readFigFile(raw("<svg></svg>")), FIG_ERRORS.notFig);
  fails(() => readFigCanvas(zipFile([])), FIG_ERRORS.notFig);
});

test("más de 100 MB → «pesa más de 100 MB» sin leer", () => {
  const big = new Uint8Array(FIG_LIMITS.maxFileBytes + 1);
  big.set(raw("fig-kiwi"));
  fails(() => readFigFile(big), "pesa más de 100 MB");
});

test("ZIP sin canvas.fig (o fuera de la raíz) → «no es un archivo de Figma (falta canvas.fig)»", () => {
  fails(() => readFigFile(zipFile([{ name: "meta.json", data: raw("{}") }])), "no es un archivo de Figma (falta canvas.fig)");
  fails(() => readFigFile(zipFile([{ name: "dir/canvas.fig", data: figCanvas(sampleMessage()) }])), FIG_ERRORS.noCanvas);
  fails(() => readFigFile(zipFile([{ name: "Canvas.fig", data: figCanvas(sampleMessage()) }])), FIG_ERRORS.noCanvas);
});

test("ZIP roto, EOCD falso, offsets fuera, ZIP64, cifrado, CRC mal o método raro en canvas.fig → motivo del ZIP", () => {
  const canvas = figCanvas(sampleMessage());
  const zipMsg = "el ZIP está dañado o usa un formato que no se admite (cifrado o ZIP64)";
  assert.equal(FIG_ERRORS.zip, zipMsg);
  const good = zipFile([{ name: "canvas.fig", data: canvas }]);
  fails(() => readFigFile(good.subarray(0, good.length - 5)), zipMsg);
  fails(() => readFigFile(zipFile([{ name: "canvas.fig", data: canvas }], { eocd: { cdOffset: 7 } })), zipMsg);
  fails(() => readFigFile(zipFile([{ name: "canvas.fig", data: canvas }], { eocd: { cdSize: 99_999_999 } })), zipMsg);
  fails(() => readFigFile(zipFile([{ name: "canvas.fig", data: canvas, localOffset: 40_000_000 }])), zipMsg);
  fails(() => readFigFile(zipFile([{ name: "canvas.fig", data: canvas, size: 0xffffffff }])), zipMsg);
  fails(() => readFigFile(zipFile([{ name: "canvas.fig", data: canvas }], { eocd64Locator: true })), zipMsg);
  fails(() => readFigFile(zipFile([{ name: "canvas.fig", data: canvas, flags: 1 }])), zipMsg);
  fails(() => readFigFile(zipFile([{ name: "canvas.fig", data: canvas, crc: 0xdeadbeef }])), zipMsg);
  fails(() => readFigFile(zipFile([{ name: "canvas.fig", data: canvas, method: "deflate", crc: 3 }])), zipMsg);
  fails(() => readFigFile(zipFile([{ name: "canvas.fig", data: canvas, methodCode: 14 }])), zipMsg);
  // Deflate dañado dentro del ZIP: el CRC coincide con los datos «buenos», pero el flujo no es deflate.
  fails(() => readFigFile(zipFile([{ name: "canvas.fig", data: canvas, methodCode: 8, size: canvas.length + 10 }])), zipMsg);
  // Más de 10 000 entradas.
  const many = Array.from({ length: FIG_LIMITS.maxZipEntries }, (_, i) => ({ name: `x${i}`, data: new Uint8Array(0) }));
  fails(() => readFigFile(zipFile([{ name: "canvas.fig", data: canvas }, ...many])), zipMsg);
});

test("bomba: zstd que declara 1 GB → «descomprimido ocupa más de 200 MB» sin decodificar", () => {
  const fcs = 1 << 30;
  const frame = Uint8Array.of(0x28, 0xb5, 0x2f, 0xfd, 0xe0, fcs & 255, (fcs >>> 8) & 255, (fcs >>> 16) & 255, fcs >>> 24, 0, 0, 0, 0, 0x03, 0x00, 0x00, 0x00);
  const t = performance.now();
  fails(() => readFigFile(canvasFromChunks([schema(), frame])), "descomprimido ocupa más de 200 MB");
  assert.ok(performance.now() - t < 1000);
});

test("bomba sin declarar: deflate de 2 MB + 1 en el esquema → se corta en el tope del esquema", () => {
  fails(() => readFigFile(canvasFromChunks([compress(new Uint8Array(FIG_LIMITS.maxSchemaBytes + 1), "deflate"), schema()])), "descomprimido ocupa más de 2 MB");
});

test("bomba sin declarar: mensaje deflate de 200 MB + 1 → «descomprimido ocupa más de 200 MB»", () => {
  const zeros = new Uint8Array(FIG_LIMITS.maxMessageBytes + 1);
  fails(() => readFigFile(canvasFromChunks([schema(), compress(zeros, "deflate", 1)])), "descomprimido ocupa más de 200 MB");
});

test("canvas.fig que declara más de 100 MB en el ZIP → se corta antes de leer", () => {
  const canvas = figCanvas(sampleMessage());
  fails(() => readFigFile(zipFile([{ name: "canvas.fig", data: canvas, method: "deflate", size: FIG_LIMITS.maxCanvasBytes + 1 }])), "descomprimido ocupa más de 100 MB");
});

test("zstd con diccionario → «usa una compresión que no se admite (diccionario zstd)»", () => {
  const dict = Uint8Array.of(0x28, 0xb5, 0x2f, 0xfd, 0x21, 7, 0, 1, 0, 0);
  fails(() => readFigFile(canvasFromChunks([schema(), dict])), "usa una compresión que no se admite (diccionario zstd)");
});

test("compresión dañada → «el archivo de Figma está dañado (compresión dañada)»", () => {
  fails(() => readFigFile(canvasFromChunks([Uint8Array.of(0xff, 0xff, 0xff), schema()])), FIG_ERRORS.compression);
  fails(() => readFigFile(canvasFromChunks([schema(), Uint8Array.of(0x28, 0xb5, 0x2f, 0xfd, 0x28)])), FIG_ERRORS.compression);
  assert.equal(FIG_ERRORS.compression, "el archivo de Figma está dañado (compresión dañada)");
});

test("trozos: falta el mensaje o una longitud pasa del archivo → datos ilegibles", () => {
  fails(() => readFigFile(canvasFromChunks([schema()])), FIG_ERRORS.data);
  fails(() => readFigFile(raw("fig-kiwi")), FIG_ERRORS.data);
  const c = canvasFromChunks([schema(), Uint8Array.of(1, 2)]);
  c[12 + 4 + schema().length] = 0xff; // longitud del trozo 1 → enorme
  fails(() => readFigFile(c), FIG_ERRORS.data);
});

test("esquema ilegible: basura, truncado o con __proto__ / constructor → «esquema ilegible»", () => {
  const schemaMsg = "el archivo de Figma está dañado (esquema ilegible)";
  assert.equal(FIG_ERRORS.schema, schemaMsg);
  const message = compress(Uint8Array.of(0), "deflate");
  const withName = (n: string) => compress(new KiwiWriter().uint(1).string("Message").byte(2).uint(1).string(n).int(-4).byte(0).uint(1).finish(), "deflate");
  fails(() => readFigFile(canvasFromChunks([withName("__proto__"), message])), schemaMsg);
  fails(() => readFigFile(canvasFromChunks([withName("constructor"), message])), schemaMsg);
  fails(() => readFigFile(canvasFromChunks([withName("prototype"), message])), schemaMsg);
  fails(() => readFigFile(canvasFromChunks([compress(Uint8Array.of(0xff, 0xff, 0xff, 0xff, 0xff, 0xff), "deflate"), message])), schemaMsg);
  fails(() => readFigFile(canvasFromChunks([compress(encodeKiwiSchema([def("Message", "MESSAGE", ["n:uint"])]).subarray(0, 5), "deflate"), message])), schemaMsg);
  // Esquema válido pero sin `Message`.
  fails(() => readFigFile(canvasFromChunks([compress(encodeKiwiSchema([def("Otra", "MESSAGE", ["n:uint"])]), "deflate"), message])), FIG_ERRORS.data);
});

test("datos ilegibles: Kiwi truncado, id desconocido, varuint de 6 bytes, recursión 65, array enorme declarado", () => {
  const dataMsg = "el archivo de Figma está dañado (datos ilegibles)";
  assert.equal(FIG_ERRORS.data, dataMsg);
  const defs = [def("Message", "MESSAGE", ["n:uint", "inner:Message", "list:uint[]"])];
  const kiwi = (bytes: Uint8Array) => canvasFromChunks([compress(encodeKiwiSchema(defs), "deflate"), compress(bytes, "deflate")]);
  fails(() => readFigFile(kiwi(Uint8Array.of(1))), dataMsg);
  fails(() => readFigFile(kiwi(Uint8Array.of(9, 1, 0))), dataMsg);
  fails(() => readFigFile(kiwi(Uint8Array.of(1, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01, 0))), dataMsg);
  let nested: Record<string, unknown> = { n: 65 };
  for (let i = 64; i >= 1; i--) nested = { n: i, inner: nested };
  fails(() => readFigFile(kiwi(encodeKiwiMessage(defs, "Message", nested))), dataMsg);
  fails(() => readFigFile(kiwi(new KiwiWriter().uint(3).uint(4_000_000_000).finish())), dataMsg);
  // Mensaje truncado (sin su final), también el sintético de Figma.
  const message = encodeKiwiMessage(defs, "Message", { n: 1, inner: { n: 2 } });
  fails(() => readFigFile(kiwi(message.subarray(0, message.length - 2))), dataMsg);
  const figma = encodeFigMessage(sampleMessage());
  fails(() => readFigFile(figCanvas(sampleMessage(), { messageBytes: figma.subarray(0, figma.length >> 1) })), dataMsg);
});

test("prototipos: nombres y textos con __proto__ no contaminan nada", () => {
  const b = new FigBuilder("__proto__");
  b.add(b.page("constructor"), "TEXT", { name: "__proto__", textData: { characters: "__proto__" } });
  const archive = readFigFile(figFile(b.message()));
  const text = archive.message.nodeChanges.find((n) => n.type === "TEXT")!;
  assert.equal(text.name, "__proto__");
  assert.equal(Object.getPrototypeOf(text.raw), null);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(Object.prototype, "sessionID"), false);
});

test("topes de imágenes: 500 distintas como mucho; > 32 MB declarados se omiten sin leer; 32 MB pasan", () => {
  const msg = sampleMessage();
  const hex = (i: number) => i.toString(16).padStart(40, "0");
  const images = Object.fromEntries(Array.from({ length: FIG_LIMITS.maxImages + 1 }, (_, i) => [`images/${hex(i)}`, Uint8Array.of(i & 255)]));
  assert.equal(readFigFile(figFile(msg, { images })).images.size, 500);

  const big = new Uint8Array(FIG_LIMITS.maxImageBytes);
  const archive = readFigFile(zipFile([
    { name: "canvas.fig", data: figCanvas(msg) },
    { name: `images/${hex(1)}`, data: big },
    { name: `images/${hex(2)}`, data: Uint8Array.of(1), size: FIG_LIMITS.maxImageBytes + 1, compressedSize: FIG_LIMITS.maxImageBytes + 1 },
  ]));
  assert.deepEqual([...archive.images.keys()], [hex(1)]);
  assert.equal(archive.images.get(hex(1))!.length, 32 * MB);
});

test("tope total de imágenes descomprimidas (200 MB): las que no caben se omiten", () => {
  const msg = sampleMessage();
  const hex = (i: number) => i.toString(16).padStart(40, "0");
  const chunk = new Uint8Array(30 * MB);
  const entries = Array.from({ length: 7 }, (_, i) => ({ name: `images/${hex(i)}`, data: chunk, method: "deflate" as const }));
  const archive = readFigFile(zipFile([{ name: "canvas.fig", data: figCanvas(msg) }, ...entries]));
  assert.equal(archive.images.size, 6); // 6 × 30 = 180 MB; la séptima pasaría de 200
});

test("el núcleo de Figma no habla con la red ni evalúa código", () => {
  const dir = join(import.meta.dirname, "../../../src/core/figma");
  for (const file of ["zip.ts", "kiwi.ts", "figArchive.ts", "figClipboard.ts"]) {
    // Sin comentarios: la documentación puede nombrar lo que no se usa.
    const src = readFileSync(join(dir, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    for (const bad of [/\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/, /\beval\s*\(/, /new\s+Function/, /\bimport\s*\(/, /DOMParser/, /innerHTML/])
      assert.doesNotMatch(src, bad, `${file} usa ${bad}`);
  }
});
