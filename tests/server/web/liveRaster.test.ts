import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import test from "node:test";
import { CaptureError } from "../../../src/server/web/captureSource.ts";
import type { CdpParams } from "../../../src/server/web/cdp.ts";
import { captureRaster, rasterDensity, RASTER_LIMITS } from "../../../src/server/web/liveRaster.ts";

// «Como imagen» con un canal CDP falso: topes, reintento de formato y avisos de cobertura.

function crc32(bytes: Uint8Array): number {
  let c = ~0;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function png(w: number, h: number): string {
  const chunk = (type: string, data: Uint8Array) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "ascii");
    Buffer.from(data).copy(out, 8);
    out.writeUInt32BE(crc32(new Uint8Array(out.subarray(4, 8 + data.length))), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h, 0);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())]).toString("base64");
}
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 4, 0, 4, 1, 1, 0x11, 0, 0xff, 0xd9]).toString("base64");

function fake(opts: { content?: { width: number; height: number }; innerPane?: boolean; rejectPng?: boolean }) {
  const shots: CdpParams[] = [];
  const send = async (method: string, params: CdpParams): Promise<CdpParams> => {
    if (method === "Page.getLayoutMetrics") return {
      cssVisualViewport: { pageX: 0, pageY: 0, clientWidth: 1440, clientHeight: 900, zoom: 1 },
      cssLayoutViewport: { pageX: 0, pageY: 0, clientWidth: 1440, clientHeight: 900 },
      visualViewport: { clientWidth: 1440 }, layoutViewport: { clientWidth: 1440 },
      cssContentSize: { x: 0, y: 0, ...(opts.content ?? { width: 1440, height: 900 }) },
    };
    if (method === "Runtime.evaluate") return { result: { value: opts.innerPane === true } };
    if (method === "Page.captureScreenshot") {
      shots.push(params);
      if (params.format === "png" && opts.rejectPng) throw new Error("respuesta demasiado grande");
      return { data: params.format === "png" ? png(4, 4) : JPEG };
    }
    return {};
  };
  return { send, shots };
}
const signal = () => new AbortController().signal;

test("una página más alta que el tope se recorta y se marca, no se toma por un viewport", async () => {
  const { send, shots } = fake({ content: { width: 1440, height: 120_000 } });
  const r = await captureRaster(send, "page", { contextId: 1 }, signal());
  assert.equal(r.truncated, true);
  assert.equal(r.h, RASTER_LIMITS.maxHeight);
  assert.ok(shots.length > 1, "en franjas");
});

test("si el puente rechaza el PNG por tamaño, prueba JPEG", async () => {
  const { send, shots } = fake({ rejectPng: true });
  const r = await captureRaster(send, "viewport", { contextId: 1 }, signal());
  assert.equal(r.tiles.length, 1);
  assert.deepEqual(shots.map((s) => s.format), ["png", "jpeg"]);
});

test("una región demasiado ancha se rechaza antes de pedir píxeles", async () => {
  const { send, shots } = fake({ content: { width: 120_000, height: 900 } });
  await assert.rejects(captureRaster(send, "page", { contextId: 1 }, signal()), (e: unknown) => e instanceof CaptureError && e.code === "tooComplex");
  assert.equal(shots.length, 0);
  assert.ok(Math.round(6000 * rasterDensity(6000, 800, 2)) < RASTER_LIMITS.side);
});

test("un panel interno con scroll en una página de alto fijo se avisa", async () => {
  const { send } = fake({ innerPane: true });
  const r = await captureRaster(send, "page", { contextId: 1 }, signal());
  assert.equal(r.innerPane, true);
});
