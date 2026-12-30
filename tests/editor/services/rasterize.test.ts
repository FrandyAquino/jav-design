import assert from "node:assert/strict";
import { test } from "node:test";
import { canvasPngBlob, loadImage, paintRasterLayer, restoreFontSizes } from "../../../src/editor/services/rasterize.ts";

test("la reserva de selección conserva tamaños fraccionarios y respeta contenido generado y SVG", () => {
  const node = (localName: string, fontSize: string, ...children: Element[]) =>
    ({ localName, style: { fontSize }, children }) as unknown as HTMLElement;
  const original = node("div", "16px", node("span", "12.75px"), node("svg", "12px", node("text", "8px")), node("canvas", "12px"));
  const span = node("span", "11.9px"), generated = node("style", "10px");
  const svgText = node("text", "1em"), image = node("img", "11.9px");
  const clone = node("div", "15.9px", span, node("svg", "11.9px", svgText), image, generated);
  const previous = Object.getOwnPropertyDescriptor(globalThis, "getComputedStyle");
  Object.defineProperty(globalThis, "getComputedStyle", { value: (el: HTMLElement) => el.style, configurable: true });
  try {
    restoreFontSizes(original, clone);
    assert.equal(clone.style.fontSize, "16px");
    assert.equal(span.style.fontSize, "12.75px");
    assert.equal(svgText.style.fontSize, "1em");
    assert.equal(image.style.fontSize, "11.9px");
    assert.equal(generated.style.fontSize, "10px");
  } finally {
    if (previous) Object.defineProperty(globalThis, "getComputedStyle", previous);
    else Reflect.deleteProperty(globalThis, "getComputedStyle");
  }
});

test("una capa cancelada no serializa más DOM ni modifica lo ya pintado", async () => {
  const abort = new AbortController();
  const cause = new Error("Documento cambiado");
  abort.abort(cause);
  const untouched = new Proxy({}, { get: () => assert.fail("se consultó un recurso cancelado") });
  await assert.rejects(paintRasterLayer(untouched as HTMLCanvasElement, untouched as HTMLElement,
    { width: 960, height: 800, pixelRatio: 1568 / 960 }, abort.signal), error => error === cause);
});

test("PNG asíncrono no usa base64 y conserva el blob del navegador", async () => {
  const expected = new Blob(["png"], { type: "image/png" });
  const canvas = { toBlob(callback: BlobCallback, type: string) { assert.equal(type, "image/png"); callback(expected); }, toDataURL() { throw new Error("No usar base64"); } } as unknown as HTMLCanvasElement;
  assert.equal(await canvasPngBlob(canvas), expected);
});

test("abortar la codificación rechaza inmediatamente y descarta el callback tardío", async () => {
  let callback!: BlobCallback;
  const canvas = { toBlob(fn: BlobCallback) { callback = fn; } } as HTMLCanvasElement;
  const controller = new AbortController();
  const pending = canvasPngBlob(canvas, controller.signal);
  controller.abort(new Error("Cancelada"));
  await assert.rejects(pending, /Cancelada/);
  callback(new Blob(["png"]));
  assert.throws(() => canvasPngBlob(canvas, controller.signal), /Cancelada/);
});

test("un PNG ausente o un canvas contaminado conserva el error", async () => {
  await assert.rejects(canvasPngBlob({ toBlob(fn: BlobCallback) { fn(null); } } as HTMLCanvasElement), /codificar/);
  await assert.rejects(canvasPngBlob({ toBlob() { throw new Error("tainted"); } } as unknown as HTMLCanvasElement), /tainted/);
});

test("una imagen que no carga rechaza con su evento y suelta la URL", async () => {
  class FakeImage {
    src = "";
    crossOrigin = "";
    decoding = "";
    onload: (() => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
  }
  const original = globalThis.Image;
  let img!: FakeImage;
  globalThis.Image = function () { img = new FakeImage(); return img; } as unknown as typeof Image;
  try {
    const pending = loadImage("data:image/svg+xml,<svg/>");
    const event = { type: "error" };
    img.onerror!(event);
    await assert.rejects(pending, (error) => error === event);
    assert.equal(img.src, "data:,");
    assert.equal(img.onload, null);
    assert.equal(img.onerror, null);
  } finally {
    globalThis.Image = original;
  }
});
