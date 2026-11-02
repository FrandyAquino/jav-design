import assert from "node:assert/strict";
import { test } from "node:test";
import { FigImportError } from "../../../src/core/figma/figArchive.ts";
import { extractFigmaClipboard, FIG_CLIPBOARD_LIMITS, FIG_PASTE_ERRORS, isFigmaClipboardHtml, readFigmaClipboard } from "../../../src/core/figma/figClipboard.ts";
import { canvasFromChunks, clipboardHtml, compress, encodeFigMessage, figCanvas, FigBuilder, pasteHtml, sampleMessage, solid } from "../../helpers/figFixtures.ts";

const MB = 1024 * 1024;
const UNREADABLE = "el contenido copiado no se pudo leer. Guarda una copia .fig (Archivo › Guardar copia local) e impórtala.";
const TOO_BIG = "el contenido copiado pesa más de 24 MB";

function fails(run: () => unknown, message: string) {
  assert.throws(run, (e: unknown) => e instanceof FigImportError && e.message === message);
}

function threeLayers() {
  const b = new FigBuilder();
  const page = b.page("Página 1");
  for (const name of ["Uno", "Dos", "Tres"]) b.add(page, "RECTANGLE", { name, size: { x: 10, y: 10 }, fillPaints: [solid(0, 0, 1)] });
  return b.message();
}

test("motivos exactos del pegado", () => {
  assert.equal(FIG_PASTE_ERRORS.unreadable, UNREADABLE);
  assert.equal(FIG_PASTE_ERRORS.tooBig, TOO_BIG);
});

test("extrae el binario fig-kiwi con y sin figmeta (que se ignora)", () => {
  const buffer = figCanvas(threeLayers(), { messageCompression: "deflate" });
  const withMeta = clipboardHtml(buffer, { meta: { fileKey: "XYZ", pasteID: 9 } });
  const withoutMeta = clipboardHtml(buffer, { meta: null });
  assert.ok(withMeta.includes("(figmeta)"));
  assert.ok(!withoutMeta.includes("(figmeta)"));
  assert.deepEqual(extractFigmaClipboard(withMeta), buffer);
  assert.deepEqual(extractFigmaClipboard(withoutMeta), buffer);
  // Un figmeta con un fig-kiwi dentro tampoco cuenta: solo vale lo de (figma)…(/figma).
  const sneaky = clipboardHtml(buffer, { meta: { buffer: Buffer.from(figCanvas(sampleMessage())).toString("base64") } });
  assert.deepEqual(extractFigmaClipboard(sneaky), buffer);
});

test("espacios y saltos de línea dentro del base64 se quitan", () => {
  const buffer = figCanvas(threeLayers());
  assert.deepEqual(extractFigmaClipboard(clipboardHtml(buffer, { lineBreakEvery: 76 })), buffer);
  const spaced = clipboardHtml(buffer).replace("(figma)", "(figma) \r\n\t ").replace("(/figma)", "  \n(/figma)");
  assert.deepEqual(extractFigmaClipboard(spaced), buffer);
});

test("sin marcador (figma) → null (no es de Figma)", () => {
  assert.equal(extractFigmaClipboard("<p>hola</p>"), null);
  assert.equal(extractFigmaClipboard(""), null);
  assert.equal(extractFigmaClipboard('<span data-metadata="<!--(figmeta)e30=(/figmeta)-->"></span>'), null);
  assert.equal(readFigmaClipboard("<b>nada</b>"), null);
  assert.equal(isFigmaClipboardHtml("<b>nada</b>"), false);
  assert.equal(isFigmaClipboardHtml("(figma)abc"), false);
  assert.equal(isFigmaClipboardHtml(pasteHtml(threeLayers())), true);
});

test("sin cierre, base64 roto o prefijo que no es fig-kiwi → no se pudo leer", () => {
  fails(() => extractFigmaClipboard("<span data-buffer=\"<!--(figma)ZmlnLWtpd2k="), UNREADABLE);
  fails(() => extractFigmaClipboard("<!--(figma)@@@@(/figma)-->"), UNREADABLE);
  fails(() => extractFigmaClipboard("<!--(figma)Zm9v(/figma)-->"), UNREADABLE); // «foo»
  fails(() => extractFigmaClipboard(clipboardHtml(figCanvas(threeLayers(), { prelude: "fig-jam." }))), UNREADABLE);
  fails(() => extractFigmaClipboard("<!--(figma)(/figma)-->"), UNREADABLE);
});

test("tope de 24 MB: justo por debajo pasa; más → «pesa más de 24 MB»; HTML de más de 32 M caracteres, igual", () => {
  const near = new Uint8Array(FIG_CLIPBOARD_LIMITS.maxBufferBytes - 64 * 1024);
  near.set(Uint8Array.from("fig-kiwi", (c) => c.charCodeAt(0)));
  assert.equal(extractFigmaClipboard(clipboardHtml(near))!.length, near.length);

  const over = new Uint8Array(FIG_CLIPBOARD_LIMITS.maxBufferBytes + 1);
  over.set(near.subarray(0, 8));
  fails(() => extractFigmaClipboard(clipboardHtml(over, { meta: null })), TOO_BIG);
  // Base64 de 24 MB + 1 byte sin el resto del HTML (entra en los 32 M caracteres por poco o no: da igual, el motivo es el mismo).
  fails(() => extractFigmaClipboard(`(figma)${Buffer.from(over).toString("base64")}(/figma)`), TOO_BIG);
  // HTML enorme sin Figma → null, no error.
  assert.equal(extractFigmaClipboard("x".repeat(FIG_CLIPBOARD_LIMITS.maxHtmlChars + 1)), null);
  assert.equal(FIG_CLIPBOARD_LIMITS.maxHtmlChars, 32 * MB);
});

test("readFigmaClipboard: decodifica las capas del portapapeles", () => {
  const out = readFigmaClipboard(pasteHtml(threeLayers()))!;
  assert.deepEqual(out.message.nodeChanges.map((n) => n.name), ["Documento", "Página 1", "Uno", "Dos", "Tres"]);
  const zstd = readFigmaClipboard(pasteHtml(threeLayers(), { messageCompression: "zstd" }))!;
  assert.equal(zstd.message.nodeChanges.length, 5);
});

test("readFigmaClipboard: buffer sin esquema (trozo 0 = mensaje) o dañado → no se pudo leer", () => {
  const message = compress(encodeFigMessage(threeLayers()), "deflate");
  fails(() => readFigmaClipboard(clipboardHtml(canvasFromChunks([message]))), UNREADABLE);
  fails(() => readFigmaClipboard(clipboardHtml(canvasFromChunks([message, message]))), UNREADABLE);
  fails(() => readFigmaClipboard(clipboardHtml(canvasFromChunks([Uint8Array.of(1, 2, 3), message]))), UNREADABLE);
});
