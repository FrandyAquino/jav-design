// Spec 066 · F2-T6: recursos de la captura en vivo con un cliente CDP falso en proceso. Sin Chrome ni red: el falso
// responde `getResourceContent`/`getResponseBody` con bytes crudos como los de `sendRaw` (el `result` sin parsear).
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { CdpListener, CdpParams, RawCdpClient } from "../../../src/server/web/cdp.ts";
import { collectLiveResources, createResourceCollector, decodeRawBase64, LIVE_RESOURCE_LIMITS } from "../../../src/server/web/liveResources.ts";

const SID = "S1";
const FRAME = "F1";
const MiB = 1024 * 1024;

/** PNG mínimo válido para `sniffImage` (cabecera + IHDR), relleno hasta `size` bytes. */
function png(size = 64, seed = 0): Uint8Array {
  const b = new Uint8Array(Math.max(size, 33));
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 10, 0, 0, 0, 10, 8, 6, 0, 0, 0]);
  b[40 % b.length] = seed & 0xff;
  return b;
}

/** WOFF2 mínimo para `sniffFont`. */
function woff2(size = 64): Uint8Array {
  const b = new Uint8Array(size);
  b.set([0x77, 0x4f, 0x46, 0x32]);
  return b;
}

const enc = new TextEncoder();
const raw = (field: "content" | "body", bytes: Uint8Array) => enc.encode(`{"${field}":"${Buffer.from(bytes).toString("base64")}","base64Encoded":true}`);

interface Served {
  content?: Uint8Array | "error" | Uint8Array<ArrayBuffer>;
  body?: Uint8Array | "error";
  delayMs?: number;
}

/** Métodos que el colector puede enviar: ninguno pide nada a la red. */
const ALLOWED = new Set(["Network.enable", "Page.getResourceContent", "Network.getResponseBody"]);

function fakeClient(served: Map<string, Served>) {
  const listeners = new Map<string, Set<CdpListener>>();
  const sent: Array<{ method: string; params: CdpParams; sessionId?: string | undefined; raw: boolean }> = [];
  let inflight = 0;
  let peak = 0;
  const byRequest = new Map<string, string>();
  const emit = (event: string, params: CdpParams, sessionId = SID) => {
    for (const fn of [...(listeners.get(event) ?? [])]) fn(params, sessionId);
  };
  const answer = async (method: string, params: CdpParams, signal?: AbortSignal): Promise<Uint8Array> => {
    const url = method === "Page.getResourceContent" ? String(params.url) : (byRequest.get(String(params.requestId)) ?? "");
    const s = served.get(url) ?? {};
    if (s.delayMs) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, s.delayMs);
        signal?.addEventListener("abort", () => (clearTimeout(t), reject(signal.reason)), { once: true });
      });
    } else await new Promise<void>((r) => setImmediate(r));
    const what = method === "Page.getResourceContent" ? s.content : s.body;
    if (what === undefined || what === "error") throw new Error("No resource with given URL found");
    return what;
  };
  const client: RawCdpClient = {
    async send(method, params = {}, sessionId) {
      sent.push({ method, params, sessionId, raw: false });
      return {};
    },
    async sendRaw(method, params = {}, sessionId, options = {}) {
      sent.push({ method, params, sessionId, raw: true });
      inflight += 1;
      peak = Math.max(peak, inflight);
      try {
        return await answer(method, params, options.signal);
      } finally {
        inflight -= 1;
      }
    },
    setSessionMaxMessage() {},
    rawStats: () => ({ raw: 0, rawFallback: 0 }),
    on(event, fn) {
      let set = listeners.get(event);
      if (!set) listeners.set(event, (set = new Set()));
      set.add(fn);
      return () => set.delete(fn);
    },
    close() {},
    closed: () => false,
  };
  let n = 0;
  /** La página carga `url` (eventos de red de Chrome) con `size` bytes. */
  const load = (url: string, size: number, opts: { finished?: boolean; mime?: string; redirectFrom?: string } = {}) => {
    const requestId = `R${++n}`;
    byRequest.set(requestId, url);
    if (opts.redirectFrom) emit("Network.requestWillBeSent", { requestId, request: { url }, redirectResponse: { url: opts.redirectFrom } });
    emit("Network.responseReceived", { requestId, frameId: FRAME, type: "Image", response: { url, mimeType: opts.mime ?? "image/png", headers: {}, encodedDataLength: 0 } });
    emit("Network.dataReceived", { requestId, dataLength: size, encodedDataLength: size });
    if (opts.finished !== false) emit("Network.loadingFinished", { requestId, encodedDataLength: size });
    return requestId;
  };
  return { client, sent, emit, load, peak: () => peak };
}

test("Network.enable con los topes de D8 al crear el colector, en la sesión de la pestaña", async () => {
  const f = fakeClient(new Map());
  await createResourceCollector(f.client, SID);
  assert.deepEqual(f.sent[0], { method: "Network.enable", params: { maxTotalBufferSize: 64 * MiB, maxResourceBufferSize: 8 * MiB }, sessionId: SID, raw: false });
});

test("orden: getResourceContent primero; si falla, getResponseBody; los dos por sendRaw", async () => {
  const a = png(100, 1);
  const b = png(100, 2);
  const served = new Map<string, Served>([
    ["https://x.test/a.png", { content: raw("content", a) }],
    ["https://x.test/b.png", { content: "error", body: raw("body", b) }],
  ]);
  const f = fakeClient(served);
  const c = await createResourceCollector(f.client, SID);
  f.load("https://x.test/a.png", 100);
  const rb = f.load("https://x.test/b.png", 100);
  const out = await c.collect([
    { url: "https://x.test/a.png#frag", kind: "image" },
    { url: "https://x.test/b.png", kind: "image" },
  ]);
  assert.deepEqual(out.resources.get("https://x.test/a.png")?.bytes, a);
  assert.equal(out.resources.get("https://x.test/a.png")?.contentType, "image/png");
  assert.deepEqual(out.resources.get("https://x.test/b.png")?.bytes, b);
  const calls = f.sent.filter((s) => s.method !== "Network.enable");
  assert.ok(calls.every((s) => s.raw && s.sessionId === SID));
  assert.deepEqual(
    calls.filter((s) => s.params.url === "https://x.test/b.png" || s.params.requestId === rb).map((s) => s.method),
    ["Page.getResourceContent", "Network.getResponseBody"],
  );
  assert.deepEqual(calls.find((s) => s.params.url === "https://x.test/a.png")?.params, { frameId: FRAME, url: "https://x.test/a.png" });
  assert.ok(!calls.some((s) => s.method === "Network.getResponseBody" && s.params.requestId !== rb), "a.png no necesitó la reserva");
});

test("lista blanca de métodos enviados: nada pide red (sin loadNetworkResource, sin fetch)", async () => {
  const served = new Map<string, Served>([["https://x.test/a.png", { content: "error", body: "error" }]]);
  const f = fakeClient(served);
  const c = await createResourceCollector(f.client, SID);
  f.load("https://x.test/a.png", 100);
  await c.collect([
    { url: "https://x.test/a.png", kind: "image" },
    { url: "https://x.test/nunca.png", kind: "image" },
    { url: "https://x.test/f.woff2", kind: "font" },
  ]);
  for (const s of f.sent) assert.ok(ALLOWED.has(s.method), s.method);
});

test("URL desconocida, sin terminar o sin tamaño → ausente sin error y sin pedir nada", async () => {
  const f = fakeClient(new Map([["https://x.test/p.png", { content: raw("content", png()) }]]));
  const c = await createResourceCollector(f.client, SID);
  f.load("https://x.test/p.png", 100, { finished: false });
  f.load("https://x.test/z.png", 0);
  const out = await c.collect([
    { url: "https://x.test/otra.png", kind: "image" },
    { url: "https://x.test/p.png", kind: "image" },
    { url: "https://x.test/z.png", kind: "image" },
    { url: "javascript:alert(1)", kind: "image" },
  ]);
  assert.equal(out.resources.size, 0);
  assert.equal(out.tooLarge.size, 0);
  assert.equal(f.sent.filter((s) => s.raw).length, 0);
});

test("imagen de 3 MiB + 1 → ausente con imageTooLarge, sin pedirla; 3 MiB justos → copiada", async () => {
  const each = LIVE_RESOURCE_LIMITS.imageEach;
  assert.equal(each, 3 * MiB);
  const big = png(each + 1);
  const fit = png(each, 7);
  const served = new Map<string, Served>([
    ["https://x.test/big.png", { content: raw("content", big) }],
    ["https://x.test/fit.png", { content: raw("content", fit) }],
    // Tamaño anunciado pequeño pero cuerpo grande (gzip, cabecera falsa): también fuera.
    ["https://x.test/liar.png", { content: raw("content", big) }],
  ]);
  const f = fakeClient(served);
  const c = await createResourceCollector(f.client, SID);
  f.load("https://x.test/big.png", each + 1);
  f.load("https://x.test/fit.png", each);
  f.load("https://x.test/liar.png", 10);
  const out = await collectLiveResources(c, { images: ["https://x.test/big.png", "https://x.test/fit.png", "https://x.test/liar.png"], faces: [] });
  assert.equal(out.images.has(0), false);
  assert.equal(out.images.get(1)?.bytes.byteLength, each);
  assert.equal(out.images.has(2), false);
  assert.deepEqual(out.notes, ["imageTooLarge"]);
  assert.ok(!f.sent.some((s) => s.params.url === "https://x.test/big.png"), "la grande ni se pide");
});

test("tamaño contado una vez: content-length + trozos de dataReceived de 3000 KiB → copiada (no 6000 KiB)", async () => {
  const size = 3000 * 1024;
  const img = png(size, 9);
  const f = fakeClient(new Map([["https://x.test/b.png", { content: raw("content", img) }]]));
  const c = await createResourceCollector(f.client, SID);
  // Como Chrome: cabecera con el tamaño, el cuerpo en trozos y `loadingFinished` con lo transferido (+ cabeceras).
  f.emit("Network.responseReceived", {
    requestId: "RB",
    frameId: FRAME,
    response: { url: "https://x.test/b.png", mimeType: "image/png", headers: { "Content-Length": String(size) }, encodedDataLength: 300 },
  });
  for (let i = 0; i < 3; i++) f.emit("Network.dataReceived", { requestId: "RB", dataLength: size / 3, encodedDataLength: size / 3 });
  f.emit("Network.loadingFinished", { requestId: "RB", encodedDataLength: size + 300 });
  const out = await collectLiveResources(c, { images: ["https://x.test/b.png"], faces: [] });
  assert.equal(out.images.get(0)?.bytes.byteLength, size);
  assert.deepEqual(out.notes, []);
});

test("tope total de imágenes (12 MiB) y como mucho 4 en vuelo", async () => {
  const served = new Map<string, Served>();
  const f = fakeClient(served);
  const c = await createResourceCollector(f.client, SID);
  const urls: string[] = [];
  for (let i = 0; i < 10; i++) {
    const url = `https://x.test/${i}.png`;
    served.set(url, { content: raw("content", png(2 * MiB, i)), delayMs: 5 });
    f.load(url, 2 * MiB);
    urls.push(url);
  }
  const out = await collectLiveResources(c, { images: urls, faces: [] }, { budgetMs: 10_000 });
  let total = 0;
  for (const img of out.images.values()) total += img.bytes.byteLength;
  assert.equal(out.images.size, 6);
  assert.ok(total <= LIVE_RESOURCE_LIMITS.imageTotal);
  assert.ok(f.peak() <= 4 && f.peak() >= 2, `en vuelo: ${f.peak()}`);
});

test("respuesta cruda con forma rara → ausente sin lanzar", async () => {
  const p = png();
  const b64 = Buffer.from(p).toString("base64");
  const shapes = [
    `{"content":"<svg/>","base64Encoded":false}`,
    `{"content":"${b64}","base64Encoded":true,"extra":1}`,
    `{"content":"${b64.slice(0, 10)}\\u0041${b64.slice(10)}","base64Encoded":true}`,
    `{"body":"${b64}","base64Encoded":true}`,
    `{"content":"${b64}=","base64Encoded":true}`,
    `{"content":"","base64Encoded":true}`,
    `[1,2,3]`,
    ``,
  ];
  const served = new Map<string, Served>();
  const f = fakeClient(served);
  const c = await createResourceCollector(f.client, SID);
  const urls = shapes.map((s, i) => {
    const url = `https://x.test/raro${i}.png`;
    // La reserva (`getResponseBody`) recibe la misma forma rara con su campo `body`.
    served.set(url, { content: enc.encode(s), body: enc.encode(i === 3 ? s.replace('"body"', '"cuerpo"') : s.replace('"content"', '"body"')) });
    f.load(url, 100);
    return url;
  });
  const out = await collectLiveResources(c, { images: urls, faces: [] });
  assert.equal(out.images.size, 0);
  assert.deepEqual(out.notes, []);
  // Bytes que no son imagen (aunque vengan en base64): fuera, nunca SVG como imagen.
  const svg = enc.encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
  served.set("https://x.test/i.svg", { content: raw("content", svg) });
  f.load("https://x.test/i.svg", svg.length, { mime: "image/svg+xml" });
  assert.equal((await collectLiveResources(c, { images: ["https://x.test/i.svg"], faces: [] })).images.size, 0);
});

test("decodeRawBase64 acepta las dos órdenes de claves y acota antes de decodificar", () => {
  const p = png(30);
  const b64 = Buffer.from(p).toString("base64");
  assert.deepEqual(decodeRawBase64(enc.encode(`{"base64Encoded":true,"body":"${b64}"}`), "body", 1000), p);
  assert.deepEqual(decodeRawBase64(enc.encode(`{"body":"${b64}","base64Encoded":true}`), "body", 1000), p);
  assert.equal(decodeRawBase64(enc.encode(`{"body":"${b64}","base64Encoded":true}`), "body", 10), "tooBig");
  assert.equal(decodeRawBase64(enc.encode(`{"body":"${b64}","base64Encoded":true}`), "content", 1000), null);
});

test("data: decodificado con el tope de siempre, sin tocar Chrome", async () => {
  const f = fakeClient(new Map());
  const c = await createResourceCollector(f.client, SID);
  const small = `data:image/png;base64,${Buffer.from(png(200)).toString("base64")}`;
  const huge = `data:image/png;base64,${Buffer.from(png(LIVE_RESOURCE_LIMITS.imageEach + 10)).toString("base64")}`;
  const out = await collectLiveResources(c, { images: [small, huge, "data:image/png;base64,@@@"], faces: [] });
  assert.equal(out.images.get(0)?.bytes.byteLength, 200);
  assert.equal(out.images.has(1), false);
  assert.equal(out.images.has(2), false);
  assert.deepEqual(out.notes, ["imageTooLarge"]);
  assert.equal(f.sent.filter((s) => s.raw).length, 0);
});

test("redirecciones: la URL de la imagen se sigue hasta su respuesta final", async () => {
  const p = png(80, 3);
  const f = fakeClient(new Map([["https://cdn.test/final.png", { content: raw("content", p) }]]));
  const c = await createResourceCollector(f.client, SID);
  f.load("https://cdn.test/final.png", 80, { redirectFrom: "https://x.test/img" });
  const out = await collectLiveResources(c, { images: ["https://x.test/img"], faces: [] });
  assert.deepEqual(out.images.get(0)?.bytes, p);
});

test("fuentes del @font-face del ayudante → resolveFonts, con su tope por archivo", async () => {
  const font = woff2(200);
  const served = new Map<string, Served>([
    ["https://x.test/f/inter.woff2", { content: raw("content", font) }],
    ["https://x.test/f/grande.woff2", { content: raw("content", woff2(10)) }],
  ]);
  const f = fakeClient(served);
  const c = await createResourceCollector(f.client, SID);
  f.load("https://x.test/f/inter.woff2", 200, { mime: "font/woff2" });
  f.load("https://x.test/f/grande.woff2", 5 * MiB, { mime: "font/woff2" });
  const css = `@font-face{font-family:"Marca";src:url(f/inter.woff2) format("woff2");font-weight:400}
    @font-face{font-family:"Grande";src:url(f/grande.woff2) format("woff2")}`;
  const out = await collectLiveResources(c, { images: [], faces: [{ css, base: "https://x.test/app.css" }, { css: 1, base: null }] });
  assert.equal(out.fonts.length, 1);
  assert.equal(out.fonts[0]!.family, "Marca");
  assert.deepEqual(out.fonts[0]!.bytes, font);
  assert.deepEqual(out.notes, []);
});

test("presupuesto: lo que no llega a tiempo falta; la cancelación de quien llama rechaza", async () => {
  const served = new Map<string, Served>([
    ["https://x.test/lenta.png", { content: raw("content", png(50)), delayMs: 5000 }],
    ["https://x.test/rapida.png", { content: raw("content", png(50, 9)) }],
  ]);
  const f = fakeClient(served);
  const c = await createResourceCollector(f.client, SID);
  f.load("https://x.test/lenta.png", 50);
  f.load("https://x.test/rapida.png", 50);
  const t0 = Date.now();
  const out = await c.collect(
    [
      { url: "https://x.test/lenta.png", kind: "image" },
      { url: "https://x.test/rapida.png", kind: "image" },
    ],
    { budgetMs: 50 },
  );
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(out.resources.has("https://x.test/lenta.png"), false);
  assert.equal(out.resources.has("https://x.test/rapida.png"), true);

  const ctrl = new AbortController();
  const p = c.collect([{ url: "https://x.test/lenta.png", kind: "image" }], { signal: ctrl.signal, budgetMs: 10_000 });
  ctrl.abort(new Error("cancelada"));
  await assert.rejects(p, /cancelada/);
});

test("el registro olvida las respuestas más antiguas por encima de 4000 y solo escucha su sesión", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const f = fakeClient(new Map());
    const c = await createResourceCollector(f.client, SID);
    for (let i = 0; i < LIVE_RESOURCE_LIMITS.maxEntries + 50; i++) f.load(`https://x.test/${i}`, 10);
    assert.equal(c.size(), LIVE_RESOURCE_LIMITS.maxEntries);
    f.emit("Network.responseReceived", { requestId: "otra", frameId: FRAME, response: { url: "https://x.test/otra" } }, "S2");
    assert.equal(c.size(), LIVE_RESOURCE_LIMITS.maxEntries);
    c.dispose();
    assert.equal(c.size(), 0);
  } finally {
    mock.timers.reset();
  }
});
