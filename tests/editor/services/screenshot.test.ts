import assert from "node:assert/strict";
import { test } from "node:test";
import { fastCaptureFallback, SELECTION_MARGIN, selectionRegion, selectionScale, withStage } from "../../../src/editor/services/screenshot.ts";
import { SelectionRasterUnsupportedError } from "../../../src/editor/services/selectionRaster.ts";
import { useEditor } from "../../../src/editor/state/store.ts";

test("cancelar una captura colgada libera el escenario y permite la siguiente", async () => {
  const keys = ["document", "CSS", "requestAnimationFrame", "cancelAnimationFrame"] as const;
  const descriptors = keys.map((key) => Object.getOwnPropertyDescriptor(globalThis, key));
  const original = useEditor.getState();
  const world = {} as HTMLElement;
  Object.defineProperties(globalThis, {
    document: { configurable: true, value: { querySelector: () => ({ hasAttribute: () => false, querySelector: () => world }) } },
    CSS: { configurable: true, value: { escape: (value: string) => value } },
    requestAnimationFrame: { configurable: true, value: (fn: () => void) => { queueMicrotask(fn); return 1; } },
    cancelAnimationFrame: { configurable: true, value: () => {} },
  });
  try {
    const controller = new AbortController();
    let entered!: () => void;
    const ready = new Promise<void>((resolve) => { entered = resolve; });
    const pending = withStage("p", "Prueba", () => { entered(); return new Promise<never>(() => {}); }, controller.signal);
    await ready;
    controller.abort(new Error("Cancelada"));
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([
      pending.then(() => "completed", () => "aborted"),
      new Promise<string>((resolve) => { timeout = setTimeout(() => resolve("blocked"), 100); }),
    ]);
    clearTimeout(timeout);
    assert.equal(result, "aborted");
    assert.equal(useEditor.getState().stage, null);
    assert.equal(await withStage("p", "Siguiente", async () => "lista"), "lista");
    assert.equal(useEditor.getState().stage, null);
  } finally {
    useEditor.setState(original);
    keys.forEach((key, i) => { const descriptor = descriptors[i]; if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); });
  }
});

test("selectionRegion: caja común de la selección con 16 px de margen", () => {
  assert.equal(SELECTION_MARGIN, 16);
  assert.deepEqual(selectionRegion([{ x: 100, y: 50, w: 200, h: 40 }]), { x: 84, y: 34, w: 232, h: 72 });
  assert.deepEqual(
    selectionRegion([
      { x: 0, y: 0, w: 10, h: 10 },
      { x: 90, y: 40, w: 10, h: 20 },
    ]),
    { x: -16, y: -16, w: 132, h: 92 },
  );
});

test("selectionRegion: ignora cajas vacías o no finitas; sin ninguna, null", () => {
  assert.equal(selectionRegion([]), null);
  assert.equal(selectionRegion([{ x: 0, y: 0, w: 0, h: 10 }]), null);
  assert.deepEqual(selectionRegion([{ x: Number.NaN, y: 0, w: 5, h: 5 }, { x: 0, y: 0, w: 4, h: 4 }], 0), { x: 0, y: 0, w: 4, h: 4 });
});

test("selectionScale: el lado mayor no pasa de 1 600 px", () => {
  assert.equal(selectionScale({ w: 400, h: 300 }, 2), 2);
  assert.equal(selectionScale({ w: 1200, h: 300 }, 2), 1600 / 1200);
  assert.equal(selectionScale({ w: 100, h: 3200 }, 1), 0.5);
});

test("captura rápida: solo contenido no admitido o un SVG que no decodifica vuelven al camino canónico", () => {
  assert.equal(fastCaptureFallback(new SelectionRasterUnsupportedError("canvas")), true);
  // El navegador rechaza la decodificación con un `Event`, no con un `Error`.
  assert.equal(fastCaptureFallback(new Event("error")), true);
  // Cancelar o un fallo real no se disfrazan de reserva: se propagan.
  assert.equal(fastCaptureFallback(new DOMException("Cancelada", "AbortError")), false);
  assert.equal(fastCaptureFallback(new Error("el navegador no pudo crear el lienzo de la captura")), false);
});
