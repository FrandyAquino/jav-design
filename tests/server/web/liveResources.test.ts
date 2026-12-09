// Spec 066 · F2-T6: recursos de la captura en vivo con un cliente CDP falso en proceso. Sin Chrome ni red: el falso
// responde `getResourceContent`/`getResponseBody` con bytes crudos como los de `sendRaw` (el `result` sin parsear).
import assert from "node:assert/strict";
import { once } from "node:events";
import { statSync } from "node:fs";
import { createServer } from "node:http";
import { mock, test } from "node:test";
import { svgToNode } from "../../../src/core/operations/svgImport.ts";
import { parseWebTree } from "../../../src/core/web/webTree.ts";
import { cleanStaticSvg } from "../../../src/server/web/resourceSvg.ts";
import { tempProfile } from "../../../src/server/web/captureProfile.ts";
import { createRawCdp, type CdpListener, type CdpParams, type RawCdpClient } from "../../../src/server/web/cdp.ts";
import { launchHeadedChrome } from "../../../src/server/web/headedChrome.ts";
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
  const load = (url: string, size: number, opts: { finished?: boolean; mime?: string; redirectFrom?: string; frameId?: string; status?: number; type?: string; loaderId?: string } = {}) => {
    const requestId = `R${++n}`;
    byRequest.set(requestId, url);
    const frameId = opts.frameId ?? FRAME;
    if (opts.redirectFrom) emit("Network.requestWillBeSent", { requestId, frameId, loaderId: opts.loaderId, request: { url }, redirectResponse: { url: opts.redirectFrom } });
    emit("Network.responseReceived", { requestId, frameId, loaderId: opts.loaderId, type: opts.type ?? "Image", response: { url, status: opts.status ?? 200, mimeType: opts.mime ?? "image/png", headers: {}, encodedDataLength: 0 } });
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
  assert.deepEqual(out.resources.get("https://x.test/a.png#frag")?.bytes, a);
  assert.equal(out.resources.get("https://x.test/a.png#frag")?.contentType, "image/png");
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

test("distingue una URL sin observar, una petición pendiente y un cuerpo sin tamaño sin leerlos", async () => {
  const f = fakeClient(new Map([["https://x.test/p.png", { content: raw("content", png()) }]]));
  const c = await createResourceCollector(f.client, SID);
  f.load("https://x.test/p.png", 100, { finished: false });
  f.load("https://x.test/z.png", 0);
  f.emit("Network.requestWillBeSent", { requestId: "antes", frameId: FRAME, request: { url: "https://x.test/antes.png" } });
  const out = await c.collect([
    { url: "https://x.test/otra.png", kind: "image" },
    { url: "https://x.test/p.png", kind: "image" },
    { url: "https://x.test/z.png", kind: "image" },
    { url: "javascript:alert(1)", kind: "image" },
    { url: "https://x.test/antes.png", kind: "image" },
  ]);
  assert.equal(out.resources.size, 0);
  assert.equal(out.tooLarge.size, 0);
  assert.equal(f.sent.filter((s) => s.raw).length, 0);
  assert.deepEqual([...out.failures.values()], ["missing", "pending", "unknownSize", "decode", "pending"]);
});

test("una imagen reutiliza el cuerpo observado de Fetch solo en su marco y carga vigentes", async () => {
  const url = "https://x.test/preloaded.png";
  const bytes = png();
  const f = fakeClient(new Map([[url, { body: raw("body", bytes) }]]));
  const c = await createResourceCollector(f.client, SID);
  const requests = [{ url, kind: "image" as const }];
  f.load(url, bytes.length, { type: "Fetch", loaderId: "L1" });
  assert.equal((await c.collect(requests, { frameId: FRAME })).failures.get(url), "unscoped");
  f.emit("Page.frameNavigated", { frame: { id: FRAME, loaderId: "L1" } });
  assert.equal((await c.collect(requests, { frameId: "F2" })).failures.get(url), "missing");
  const captured = await c.collect(requests, { frameId: FRAME });
  assert.deepEqual(captured.resources.get(url)?.bytes, bytes);
  assert.deepEqual(f.sent.filter(s => s.raw).map(s => s.method), ["Network.getResponseBody"]);
  f.emit("Page.frameNavigated", { frame: { id: FRAME, loaderId: "L2" } });
  assert.equal((await c.collect(requests, { frameId: FRAME })).failures.get(url), "missing");
  f.load(url, bytes.length, { type: "Fetch", loaderId: "L2" });
  f.load(url, 4 * MiB, { type: "Fetch", loaderId: "L1" });
  assert.deepEqual((await c.collect(requests, { frameId: FRAME })).resources.get(url)?.bytes, bytes);
  f.emit("Page.frameDetached", { frameId: FRAME });
  assert.equal((await c.collect(requests, { frameId: FRAME })).failures.get(url), "missing");
});

test("un PNG visto como Fetch con MIME ajeno queda sin leer y no se atribuye a un bloqueo", async () => {
  const url = "https://x.test/shared";
  const bytes = png();
  const f = fakeClient(new Map([[url, { body: raw("body", bytes) }]]));
  const c = await createResourceCollector(f.client, SID);
  f.emit("Page.frameNavigated", { frame: { id: FRAME, loaderId: "L1" } });
  f.load(url, bytes.length, { type: "Fetch", loaderId: "L1", mime: "application/json" });
  const out = await c.collect([{ url, kind: "image" }], { frameId: FRAME });
  assert.equal(out.failures.get(url), "decode");
  assert.ok(!f.sent.some(s => s.raw));
});

test("solo un bloqueo observado se atribuye al navegador; los fallos de fuente conservan su categoría", async () => {
  const f = fakeClient(new Map());
  const c = await createResourceCollector(f.client, SID);
  const base = "https://x.test/";
  for (const [id, name] of [["pending", "en-curso"], ["blocked", "bloqueada"], ["missing", "fallida"]] as const) {
    f.emit("Network.requestWillBeSent", { requestId: id, frameId: FRAME, request: { url: `${base}${name}.woff2?privado` } });
  }
  f.emit("Network.loadingFailed", { requestId: "blocked", blockedReason: "csp", errorText: "motivo-privado" });
  f.emit("Network.loadingFailed", { requestId: "missing", errorText: "motivo-privado" });
  f.load(`${base}denegada.woff2?privado`, 64, { type: "Font", mime: "font/woff2", status: 403 });
  const res = await collectLiveResources(c, {
    images: [],
    faces: [{ base, css: "@font-face{font-family:Marca;src:url(en-curso.woff2?privado), url(bloqueada.woff2?privado), url(fallida.woff2?privado), url(denegada.woff2?privado)}" }],
  }, { frameId: FRAME });
  assert.deepEqual(res.warnings, [
    "No se pudo cargar 1 recurso de fuente.",
    "1 recurso de fuente seguía pendiente al capturar.",
    "El navegador bloqueó 1 recurso de fuente.",
    "El servidor denegó el acceso a 1 recurso de fuente.",
  ]);
  assert.ok(!f.sent.some(s => s.raw));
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
    type: "Image",
    response: { url: "https://x.test/b.png", status: 200, mimeType: "image/png", headers: { "Content-Length": String(size) }, encodedDataLength: 300 },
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
  // Un SVG con dependencias externas no entra aunque Chrome entregue el cuerpo en base64.
  const svg = enc.encode('<svg xmlns="http://www.w3.org/2000/svg"><use href="https://x.test/sprite.svg#icon"/></svg>');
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

test("blob: solo se copia la respuesta cargada por el marco dueño, incluso si otro marco conoce su URL", async () => {
  const url = "blob:https://x.test/12345678-1234-1234-1234-123456789012";
  const p = png(100);
  const f = fakeClient(new Map([[url, { body: raw("body", p) }]]));
  const c = await createResourceCollector(f.client, SID);
  f.load(url, p.length);
  const wrong = await collectLiveResources(c, { images: [url], faces: [] }, { frameId: "F2" });
  assert.equal(wrong.images.size, 0);
  assert.equal(f.sent.filter(({ raw }) => raw).length, 0);
  const right = await collectLiveResources(c, { images: [url], faces: [] }, { frameId: FRAME });
  assert.deepEqual(right.images.get(0)?.bytes, p);
  assert.ok(f.sent.every(({ method }) => ALLOWED.has(method)));
});

test("las redirecciones y los cuerpos de una carga anterior quedan fuera después de recargar el mismo marco", async () => {
  const url = "https://x.test/img.png";
  const prior = "https://x.test/old/img.png";
  const current = "https://x.test/new/img.png";
  const p = png(60, 1);
  const next = png(60, 2);
  const f = fakeClient(new Map([[prior, { content: raw("content", p) }], [current, { content: raw("content", next) }]]));
  const c = await createResourceCollector(f.client, SID);
  f.emit("Page.frameNavigated", { frame: { id: FRAME, loaderId: "L1" } });
  f.load(prior, p.length, { redirectFrom: url, loaderId: "L1" });
  assert.deepEqual((await collectLiveResources(c, { images: [url], faces: [] }, { frameId: FRAME })).images.get(0)?.bytes, p);
  f.emit("Page.frameNavigated", { frame: { id: FRAME, loaderId: "L2" } });
  assert.equal((await collectLiveResources(c, { images: [url, prior], faces: [] }, { frameId: FRAME })).images.size, 0);
  f.load(current, next.length, { redirectFrom: url, loaderId: "L2" });
  assert.deepEqual((await collectLiveResources(c, { images: [url], faces: [] }, { frameId: FRAME })).images.get(0)?.bytes, next);
});

test("resuelve el archivo de una fuente desde el destino de la hoja cargada tras la redirección", async () => {
  const original = "https://x.test/fonts.css";
  const served = "https://cdn.test/assets/fonts.css";
  const url = "https://cdn.test/assets/fonts/bold.woff2?token=privado";
  const p = woff2(60);
  const f = fakeClient(new Map([[url, { content: raw("content", p) }]]));
  const c = await createResourceCollector(f.client, SID);
  f.load(served, 80, { type: "Stylesheet", redirectFrom: original });
  f.load(url, p.length, { type: "Font", mime: "font/woff2" });
  const face = { css: '@font-face { font-family: "Marca"; font-weight: 700; src: url(fonts/bold.woff2?token=privado); }', base: original };
  const res = await collectLiveResources(c, { images: [], faces: [face] }, { frameId: FRAME });
  assert.deepEqual(res.fonts, [{ family: "Marca", weight: 700, style: "normal", bytes: p }]);
  assert.doesNotMatch(JSON.stringify(res), /privado|cdn\.test/);
});

test("informa fallos de red y decodificación sin incluir la URL ni el motivo de Chromium", async () => {
  const gone = "https://x.test/404?token=privado";
  const broken = "https://x.test/invalid?token=privado";
  const f = fakeClient(new Map([[broken, { content: raw("content", enc.encode("no es una imagen")) }]]));
  const c = await createResourceCollector(f.client, SID);
  f.load(gone, 200, { status: 404 });
  f.load(broken, 18);
  const out = await collectLiveResources(c, { images: [gone, broken], faces: [] });
  assert.equal(out.images.size, 0);
  assert.equal(out.warnings.length, 2);
  assert.match(out.warnings[0]!, /cargar/);
  assert.match(out.warnings[1]!, /formato/);
  assert.doesNotMatch(JSON.stringify(out.warnings), /privado|x\.test/);
  assert.ok(!f.sent.some(({ params }) => params.url === gone));
});

test("una imagen SVG de red autocontenida se limpia antes de entregar vectores", async () => {
  const url = "https://x.test/icon.svg?token=privado";
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
    <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" baseProfile="full" xml:space="preserve" viewBox="0 0 10 10">
      <title>canario privado</title><metadata><canario>privado</canario></metadata>
      <defs><path id="canario-id" d="M1 1H9V9Z" fill="#2358a2" fill-rule="evenodd" clip-rule="evenodd"/></defs>
      <use xlink:href="#canario-id"/>
    </svg>`;
  const content = enc.encode(JSON.stringify({ content: svg, base64Encoded: false }));
  const f = fakeClient(new Map([[url, { content }]]));
  const c = await createResourceCollector(f.client, SID);
  f.load(url, svg.length, { mime: "image/svg+xml" });
  const out = await collectLiveResources(c, { images: [url + "#otra-vista", url], faces: [] });
  assert.equal(out.images.has(0), false);
  assert.match(out.warnings.join(" "), /referencia sin soporte/);
  const image = out.images.get(1);
  assert.equal(image?.contentType, "image/svg+xml");
  const clean = new TextDecoder().decode(image?.bytes);
  assert.match(clean, /<path.*d="M1 1H9V9Z"/);
  assert.match(clean, /fill-rule="evenodd"/);
  assert.match(clean, /<use href="#j0"\/>/);
  assert.doesNotMatch(clean, /canario|privado|token|clip-rule|xlink|baseprofile|space=/);
  assert.match(JSON.stringify(svgToNode(clean).node), /"fill":"#2358a2"/i);
});

test("una imagen XML no adquiere un espacio SVG o XLink que no tenía en origen", () => {
  const path = '<path d="M0 0L8 4Z"/>';
  const ns = 'xmlns="http://www.w3.org/2000/svg"';
  for (const xml of [
    `<svg>${path}</svg>`, `<svg xmlns="urn:otro">${path}</svg>`,
    `<svg ${ns}><g xmlns="urn:otro">${path}</g></svg>`,
    `<svg ${ns} xmlns:xlink="urn:otro">${path}</svg>`,
    `<svg ${ns}><defs><path id="a" d="M0 0L8 4Z"/></defs><use xlink:href="#a"/></svg>`,
  ]) assert.equal(cleanStaticSvg(enc.encode(xml)), null);
  assert.ok(cleanStaticSvg(enc.encode(`<svg ${ns}><g ${ns}>${path}</g></svg>`)));
});

test("los efectos, pinturas y dependencias no representables de un SVG externo dejan un aviso", async () => {
  const effects = [
    '<path d="M1 1H9V9Z" clip-path="url(#c)"/><clipPath id="c"><rect width="5" height="5"/></clipPath>',
    '<path d="M1 1H9V9Z" filter="blur(1px)"/>',
    '<path d="M1 1H9V9Z" fill="url(#g)"/><linearGradient id="g"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient>',
    '<path d="M1 1H9V9Z" fill="var(--color)"/>',
    '<path d="M1 1H9V9Z" stroke="black" stroke-dasharray="2 1 5"/>',
    '<use href="https://x.test/privado.svg#c"/>',
    '<use href="#ausente"/>',
  ];
  const extras = { faces: [], images: effects.map(body => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`)) };
  const c = await createResourceCollector(fakeClient(new Map()).client, SID);
  const result = await collectLiveResources(c, extras);
  assert.equal(result.images.size, 0);
  assert.deepEqual(result.warnings, [`${effects.length} recursos de imagen tienen formatos o referencias sin soporte.`]);
});

const chromePath = process.env.CHROME_PATH;
const hasChrome = !!chromePath && statSync(chromePath, { throwIfNoEntry: false })?.isFile();

test("Chrome: imagen precargada y SVG obtenido con Fetch, sin leer entre cargas ni generar peticiones", {
  skip: hasChrome ? false : "sin CHROME_PATH", timeout: 30_000,
}, async () => {
  const pixels = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf1sAAAAASUVORK5CYII=", "base64");
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" xml:space="preserve" viewBox="0 0 10 10"><defs><path id="canario" d="M1 1H9V9Z"/></defs><use xlink:href="#canario"/></svg>';
  let visits = 0;
  const assets = new Map([
    ["/pre.png", { bytes: pixels, mime: "image/png", requests: 0 }],
    ["/fetched.svg", { bytes: Buffer.from(svg), mime: "image/svg+xml", requests: 0 }],
  ]);
  const fixture = createServer((req, res) => {
    const asset = assets.get(req.url ?? "");
    if (asset) {
      asset.requests++;
      res.writeHead(200, { "Content-Type": asset.mime, "Content-Length": asset.bytes.length, "Cache-Control": "max-age=3600" });
      res.end(asset.bytes);
    } else if (req.url === "/") {
      res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
      res.end(++visits === 1
        ? '<!doctype html><link rel="preload" as="fetch" href="/pre.png" crossorigin><body></body>'
        : '<!doctype html><body></body>');
    } else res.writeHead(404).end();
  });
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  const address = fixture.address();
  assert.ok(address && typeof address === "object");
  const origin = `http://127.0.0.1:${address.port}`;
  try {
    const profile = await tempProfile();
    const chrome = await launchHeadedChrome({ chromePath: chromePath!, size: { width: 800, height: 600 }, profile, persistent: false, headlessForTests: true });
    const client = createRawCdp(chrome.input, chrome.output);
    try {
      const { targetId } = ((await client.send("Target.getTargets")).targetInfos as CdpParams[]).find(p => p.type === "page")!;
      const sessionId = String((await client.send("Target.attachToTarget", { targetId, flatten: true })).sessionId);
      const send = (method: string, params: CdpParams = {}) => client.send(method, params, sessionId);
      const raws: string[] = [];
      const types = new Set<string>();
      // Chromium puede emitir también una respuesta Image desde caché. Este colector ve únicamente la
      // primera respuesta para probar la reserva sobre cuerpos y renderizado de Chrome reales.
      const firstResponseOnly: RawCdpClient = {
        ...client,
        on(event, fn) {
          return client.on(event, (p, sid) => {
            if (sid === sessionId && event === "Network.responseReceived" && String((p.response as CdpParams).url).startsWith(origin)) {
              types.add(String(p.type));
              if (p.type === "Image") return;
            }
            fn(p, sid);
          });
        },
        sendRaw(method, ...args) {
          raws.push(method);
          return client.sendRaw(method, ...args);
        },
      };
      await send("Page.enable");
      const allResponses = await createResourceCollector(client, sessionId);
      const collector = await createResourceCollector(firstResponseOnly, sessionId);
      const load = async (method: string, params?: CdpParams) => {
        const finished = new Promise<void>(resolve => {
          const off = client.on("Page.loadEventFired", (_p, sid) => {
            if (sid !== sessionId) return;
            off();
            resolve();
          });
        });
        await send(method, params);
        await finished;
        return ((await send("Page.getFrameTree")).frameTree as { frame: { id: string; loaderId: string } }).frame;
      };
      const first = await load("Page.navigate", { url: origin });
      const rendered = await send("Runtime.evaluate", {
        expression: `(async () => {
          await (await fetch('/fetched.svg')).text();
          return await Promise.all(['/pre.png', '/fetched.svg'].map(async path => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.src = path;
            document.body.appendChild(img);
            await img.decode();
            return img.currentSrc;
          }));
        })()`, awaitPromise: true, returnByValue: true,
      });
      const images = [`${origin}/pre.png`, `${origin}/fetched.svg`];
      assert.deepEqual((rendered.result as CdpParams).value, images);
      assert.ok(types.has("Other") && types.has("Fetch"));
      const requestsBefore = [...assets.values()].map(asset => asset.requests);
      assert.deepEqual(requestsBefore, [1, 1], "la pintura reutilizó las dos respuestas");
      for (const session of [allResponses, collector]) {
        const captured = await collectLiveResources(session, { images, faces: [] }, { frameId: first.id });
        assert.deepEqual([...captured.images.values()].map(asset => asset.contentType), ["image/png", "image/svg+xml"]);
        assert.match(new TextDecoder().decode(captured.images.get(1)!.bytes), /<use href="#j0"\/>/);
        assert.deepEqual(captured.warnings, []);
      }
      assert.deepEqual(raws, ["Network.getResponseBody", "Network.getResponseBody"]);
      assert.deepEqual([...assets.values()].map(asset => asset.requests), requestsBefore);
      const second = await load("Page.reload");
      assert.equal(second.id, first.id);
      assert.notEqual(second.loaderId, first.loaderId);
      assert.equal((await collectLiveResources(collector, { images, faces: [] }, { frameId: second.id })).images.size, 0);
      assert.equal(raws.length, 2, "recargar no habilita cuerpos de la generación anterior");
      assert.deepEqual([...assets.values()].map(asset => asset.requests), requestsBefore);
    } finally {
      client.close();
      await chrome.kill();
    }
  } finally {
    await new Promise<void>((resolve, reject) => fixture.close(error => error ? reject(error) : resolve()));
  }
});

test("fuentes del @font-face del ayudante → resolveFonts, con su tope por archivo", async () => {
  const font = woff2(200);
  const served = new Map<string, Served>([
    ["https://x.test/f/inter.woff2", { content: raw("content", font) }],
    ["https://x.test/f/grande.woff2", { content: raw("content", woff2(10)) }],
  ]);
  const f = fakeClient(served);
  const c = await createResourceCollector(f.client, SID);
  f.load("https://x.test/f/inter.woff2", 200, { mime: "font/woff2", type: "Font" });
  f.load("https://x.test/f/grande.woff2", 5 * MiB, { mime: "font/woff2", type: "Font" });
  const css = `@font-face{font-family:"Marca";src:url(f/inter.woff2) format("woff2");font-weight:400}
    @font-face{font-family:"Grande";src:url(f/grande.woff2) format("woff2")}`;
  const out = await collectLiveResources(c, { images: [], faces: [{ css, base: "https://x.test/app.css" }, { css: 1, base: null }] });
  assert.equal(out.fonts.length, 1);
  assert.equal(out.fonts[0]!.family, "Marca");
  assert.deepEqual(out.fonts[0]!.bytes, font);
  assert.deepEqual(out.notes, []);
  assert.match(out.warnings.join(), /1 recurso de fuente supera/);
});

test("una cara que falta se anuncia solo si su estilo y peso se usan en el árbol", async () => {
  const regular = "https://x.test/fonts/regular.woff2";
  const file = woff2(150);
  const fake = fakeClient(new Map([[regular, { content: raw("content", file) }]]));
  const collector = await createResourceCollector(fake.client, SID);
  fake.load(regular, file.length, { type: "Font", mime: "font/woff2" });
  const box = { x: 0, y: 0, w: 200, h: 120 };
  const faces = [{
    base: "https://x.test/fonts/style.css",
    css: '@font-face{font-family:Marca;src:url(regular.woff2);font-weight:400}' +
      '@font-face{font-family:Marca;src:url(negrita.woff2?token=privado);font-weight:700}',
  }];
  for (const weight of [400, 700]) {
    const tree = parseWebTree({
      v: 2, viewport: { w: box.w, h: box.h }, page: { w: box.w, h: box.h, measuredH: box.h, bg: "#ffffff" },
      root: { k: "text", tag: "p", box, text: "Visible", font: { families: ["Marca"], size: 18, weight, lineHeight: 24, letterSpacing: 0 } },
    });
    const result = await collectLiveResources(collector, { images: [], faces }, { frameId: FRAME, tree });
    assert.equal(result.fonts[0]?.weight, 400);
    assert.equal(result.warnings.length, weight === 700 ? 1 : 0);
    if (weight === 700) assert.match(result.warnings[0]!, /Faltó una cara/);
    assert.doesNotMatch(result.warnings.join(), /privado|Marca/);
  }
});

test("una sola cara variable observada cubre 400 y 700 aunque falte la cara fija de 500", async () => {
  const variable = "https://x.test/fonts/variable.woff2";
  const file = woff2(150);
  const fake = fakeClient(new Map([[variable, { content: raw("content", file) }]]));
  const collector = await createResourceCollector(fake.client, SID);
  fake.load(variable, file.length, { type: "Font", mime: "font/woff2" });
  const faces = [{
    base: "https://x.test/fonts/style.css",
    css: '@font-face{font-family:Marca;src:url(variable.woff2);font-weight:100 900}' +
      '@font-face{font-family:Marca;src:url(media.woff2);font-weight:500}',
  }];
  const box = { x: 0, y: 0, w: 200, h: 120 };
  const tree = parseWebTree({
    v: 2, viewport: { w: box.w, h: box.h }, page: { w: box.w, h: box.h, measuredH: box.h, bg: "#ffffff" },
    root: { k: "box", tag: "div", box, children: [400, 700].map((weight, i) => ({
      k: "text", tag: "p", box: { ...box, y: i * 24, h: 24 }, text: "Visible",
      font: { families: ["Marca"], size: 18, weight, lineHeight: 24, letterSpacing: 0 },
    })) },
  });
  const result = await collectLiveResources(collector, { images: [], faces }, { frameId: FRAME, tree });
  assert.deepEqual(result.fonts, [{ family: "Marca", weight: 400, weightRange: [100, 900], style: "normal", bytes: file }]);
  assert.deepEqual(result.warnings, []);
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
