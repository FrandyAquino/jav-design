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

test("con dispositivo, «Ajustar» encaja el ancho y el alto emulado llena el panel", async () => {
  const calls: unknown[] = [];
  const conn = { closed: () => false, cdp: { send: async (_: string, p: unknown) => { calls.push(p); return {}; } } } as unknown as DesktopConnection;
  const preview = createPreviewZoom();
  preview.reset("fit");
  preview.bounds({ width: 720, height: 1000 });
  assert.ok(preview.needsFit("desktop"));
  await preview.apply(conn, "desktop", "fit");
  assert.deepEqual(calls.at(-1), { width: 1440, height: 2000, scale: .5, mobile: false, deviceScaleFactor: 0 });
  assert.deepEqual(preview.point(360, 100), { x: 720, y: 200 });
  assert.equal(preview.needsFit("desktop"), false);
  // Solo cambia el alto del panel: hay que re-emular el alto, no la escala.
  preview.bounds({ width: 720, height: 800 });
  assert.ok(preview.needsFit("desktop"));
});

test("un cambio de alto conserva el zoom elegido (no vuelve a «Ajustar»)", async () => {
  const calls: { scale?: number; height?: number }[] = [];
  const conn = { closed: () => false, cdp: { send: async (_: string, p: { scale?: number; height?: number }) => { calls.push(p); return {}; } } } as unknown as DesktopConnection;
  const preview = createPreviewZoom();
  preview.reset("fit");
  preview.bounds({ width: 720, height: 700 });
  await preview.apply(conn, "desktop", 100);
  preview.bounds({ width: 720, height: 750 });
  assert.ok(preview.needsFit("desktop"));
  await preview.apply(conn, "desktop", preview.mode);
  assert.equal(preview.mode, 100);
  assert.deepEqual([calls.at(-1)!.scale, calls.at(-1)!.height], [1, 750]);
});

test("frame web: la escala sigue al frame en pantalla en los dos sentidos con el ancho del dispositivo", async () => {
  const calls: Record<string, unknown>[] = [];
  const conn = { closed: () => false, cdp: { send: async (_: string, p: Record<string, unknown>) => { calls.push(p); return {}; } } } as unknown as DesktopConnection;
  const preview = createPreviewZoom();
  // Frame de 1440×900 a 50 %: 720×450 en pantalla.
  preview.bounds({ width: 720, height: 450 });
  await preview.apply(conn, "desktop", "frame");
  assert.deepEqual(calls.at(-1), { width: 1440, height: 900, scale: 0.5, mobile: false, deviceScaleFactor: 0 });
  assert.deepEqual(preview.state("desktop"), { mode: "frame", scale: 0.5, width: 1440 });
  assert.deepEqual(preview.point(360, 225), { x: 720, y: 450 });
  // A 200 %: más de 1, mismo ancho lógico (nunca se re-maqueta a lo ancho del panel).
  preview.bounds({ width: 2880, height: 1800 });
  assert.ok(preview.needsFit("desktop"));
  await preview.apply(conn, "desktop", "frame");
  assert.deepEqual(calls.at(-1), { width: 1440, height: 900, scale: 2, mobile: false, deviceScaleFactor: 0 });
  // Topes.
  preview.bounds({ width: 1440 * 9, height: 900 * 9 });
  await preview.apply(conn, "desktop", "frame");
  assert.equal(preview.state("desktop")?.scale, 4);
  // Solo moverse (mismo tamaño) no pide encajar.
  assert.equal(preview.needsFit("desktop"), false);
});
