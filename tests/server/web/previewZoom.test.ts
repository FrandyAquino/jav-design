import assert from "node:assert/strict";
import test from "node:test";
import { createPreviewZoom } from "../../../src/server/web/previewZoom.ts";
import type { DesktopConnection } from "../../../src/server/web/desktopBridge.ts";

test("la escala usa los límites nativos y mantiene el ancho lógico al ajustar el panel", async () => {
  const calls: unknown[] = [];
  const conn = { closed: () => false, cdp: { send: async (_: string, p: unknown) => { calls.push(p); return {}; } } } as unknown as DesktopConnection;
  const preview = createPreviewZoom();
  preview.bounds({ width: 800, height: 600 });
  await preview.apply(conn, null, 75);
  assert.deepEqual(preview.point(150, 90), { x: 200, y: 120 });
  preview.bounds({ width: 400, height: 600 });
  await preview.apply(conn, null, "fit");
  assert.deepEqual(preview.state(null), { mode: "fit", scale: .5, width: 800 });
  assert.deepEqual(calls.at(-1), { width: 800, height: 600, scale: .5, mobile: false, deviceScaleFactor: 0 });
  preview.bounds({ width: 600, height: 600 });
  assert.ok(preview.needsFit(null));
  await preview.apply(conn, null, 100);
  preview.bounds({ width: 525, height: 400 });
  assert.deepEqual(preview.state(null), { mode: 100, scale: 1, width: 525 });
  assert.deepEqual(calls.at(-1), {});
  preview.reset();
  assert.equal(preview.state(null), undefined);
});

test("una orden de una vista cerrada no sustituye la escala de la siguiente", async () => {
  let done!: () => void;
  const conn = { closed: () => false, cdp: { send: () => new Promise<void>(r => { done = r; }) } } as unknown as DesktopConnection;
  const preview = createPreviewZoom();
  preview.bounds({ width: 800, height: 600 });
  const old = preview.apply(conn, null, 50);
  await assert.rejects(preview.apply(conn, null, 75));
  preview.reset();
  preview.bounds({ width: 640, height: 480 });
  done();
  await assert.rejects(old);
  assert.deepEqual(preview.state(null), { mode: 100, scale: 1, width: 640 });
});
