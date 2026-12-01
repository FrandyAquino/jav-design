import assert from "node:assert/strict";
import { test } from "node:test";
import { selectionRasterCanvas, SelectionRasterUnsupportedError } from "../../../src/editor/services/selectionRaster.ts";

test("abortar antes de capturar no lee ni clona el DOM y conserva el motivo", async () => {
  const controller = new AbortController();
  const reason = new Error("La selección cambió");
  controller.abort(reason);
  const untouched = new Proxy({}, { get() { throw new Error("No debe leer el DOM"); } }) as HTMLElement;
  await assert.rejects(selectionRasterCanvas(untouched, { width: 10, height: 10, pixelRatio: 1, signal: controller.signal }), error => error === reason);
});

test("el contenido no admitido usa un error distinguible para fallback, sin clonar", async () => {
  const node = { matches: () => true, cloneNode() { throw new Error("No debe clonar"); } } as unknown as HTMLElement;
  await assert.rejects(selectionRasterCanvas(node, { width: 10, height: 10, pixelRatio: 1 }), SelectionRasterUnsupportedError);
});
