import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { LIVE_CAPTURE_LIMITS } from "../../../src/core/editorProtocol.ts";
import { CAPTURE_ERROR_MESSAGES } from "../../../src/core/web/captureCopy.ts";
import {
  CAPTURE_CLIENT_TIMEOUTS,
  CaptureCanceled,
  CaptureRequestError,
  captureErrorText,
  captureGhostOf,
  captureResultOf,
  captureViewOf,
  createCaptureClient,
  framesOrTimeout,
  type CapturePush,
  type CaptureTakeEvent,
} from "../../../src/editor/services/captureClient.ts";
import { createPendingRequests } from "../../../src/editor/services/pendingRequests.ts";

const CANARY = "CANARIO_PAGINA_7f3a";

function setup(open = true) {
  let n = 0;
  const requests = createPendingRequests(() => `r${++n}`);
  const sent: Record<string, unknown>[] = [];
  const transport = {
    requests,
    open,
    isOpen: () => transport.open,
    send: (m: Record<string, unknown>) => (transport.open ? (sent.push(m), true) : false),
  };
  return { client: createCaptureClient(transport), sent, requests, transport };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

test("take: manda solo región y retardo de las listas; el resto no sale", async () => {
  const { client, sent } = setup();
  const handle = client.take({ region: "page", delayMs: 3000 }, () => {});
  assert.deepEqual(sent, [{ type: "capture:take", ref: handle.ref, region: "page", delayMs: 3000 }]);
  // Fuera de las listas: no se envía nada.
  const bad = client.take({ region: "element" as never, delayMs: 1000 as never }, () => {});
  await assert.rejects(bad.promise, CaptureRequestError);
  assert.equal(sent.length, 1);
  handle.cancel();
  await assert.rejects(handle.promise, CaptureCanceled);
  assert.deepEqual(sent[1], { type: "capture:cancel", ref: handle.ref });
});

test("take: empujes de su ref llegan validados; los de otro ref o con forma rara se ignoran", async () => {
  const { client } = setup();
  const events: CaptureTakeEvent[] = [];
  const handle = client.take({ region: "viewport", delayMs: 5000 }, (e) => events.push(e));
  assert.equal(client.receive({ type: "capture:countdown", ref: "otro", seconds: 4 }), false);
  assert.equal(client.receive({ type: "capture:countdown", ref: handle.ref, seconds: 4 }), true);
  assert.equal(client.receive({ type: "capture:countdown", ref: handle.ref, seconds: 99 }), false);
  assert.equal(client.receive({ type: "capture:progress", ref: handle.ref, step: "<script>" }), false);
  assert.equal(client.receive({ type: "capture:progress", ref: handle.ref, step: "convert" }), true);
  assert.equal(client.receive({ type: "capture:ghost", ref: handle.ref, x: 10, y: 20, w: 100, h: 50, data: "/9j/AA==" }), true);
  assert.equal(client.receive({ type: "capture:ghost", ref: handle.ref, x: 10, y: 20, w: 100, h: 50, data: "javascript:alert(1)" }), false);
  assert.deepEqual(events, [
    { type: "countdown", seconds: 4 },
    { type: "progress", step: "convert" },
    { type: "ghost", ghost: { x: 10, y: 20, w: 100, h: 50, src: "data:image/jpeg;base64,/9j/AA==" } },
  ]);
  // `done` de otro ref no cierra esta.
  client.receive({ type: "capture:done", ref: "otro", ok: true, id: "x" });
  client.receive({ type: "capture:done", ref: handle.ref, ok: true, id: "cap", name: "localhost · Captura 1440×900", nodes: 3, warnings: [] });
  const result = await handle.promise;
  assert.ok("nodes" in result);
  assert.equal(result.id, "cap");
  assert.equal(result.nodes, 3);
  // Tras cerrarse, sus empujes ya no llegan.
  assert.equal(client.receive({ type: "capture:progress", ref: handle.ref, step: "insert" }), false);
});

test("errores: solo textos fijos del catálogo, nunca el texto del servidor (canario)", async () => {
  const { client } = setup();
  const handle = client.take({ region: "viewport", delayMs: 0 }, () => {});
  client.receive({ type: "capture:done", ref: handle.ref, ok: false, code: "tooComplex", error: `Chrome dijo ${CANARY}` });
  await assert.rejects(handle.promise, (err: unknown) => {
    assert.ok(err instanceof CaptureRequestError);
    assert.equal(err.message, CAPTURE_ERROR_MESSAGES.tooComplex);
    assert.equal(err.code, "tooComplex");
    return true;
  });
  // Código desconocido → texto genérico fijo, sin el del servidor.
  assert.equal(captureErrorText(null, CANARY), CAPTURE_ERROR_MESSAGES.convert);
  // `chromeMissing` es el único con texto del servidor (una línea).
  assert.equal(captureErrorText("chromeMissing", "No se encontró Chrome."), "No se encontró Chrome.");
  assert.equal(captureErrorText("chromeMissing", "a\nb"), CAPTURE_ERROR_MESSAGES.convert);
});

test("open/close/settings/clearData por ref; sin conexión rechaza sin enviar", async () => {
  const { client, sent, transport } = setup();
  const opened = client.open();
  client.receive({ type: "capture:opened", ref: sent[0]!.ref, ok: false, code: "otherOwner", error: CANARY });
  await assert.rejects(opened, { message: CAPTURE_ERROR_MESSAGES.otherOwner });
  const saved = client.saveSettings(false);
  assert.deepEqual(sent[1], { type: "capture:saveSettings", ref: sent[1]!.ref, remember: false });
  client.receive({ type: "capture:settings", ref: sent[1]!.ref, ok: true, settings: { remember: false }, browserOpen: true });
  assert.deepEqual(await saved, { remember: false, engine: "duckduckgo", browserOpen: true });
  const cleared = client.clearData();
  client.receive({ type: "capture:cleared", ref: sent[2]!.ref, ok: true });
  await cleared;
  transport.open = false;
  await assert.rejects(client.close(), { message: CAPTURE_ERROR_MESSAGES.disconnected });
  assert.equal(sent.length, 3);
});

test("conexión perdida: rejectAll rechaza con «disconnected» y se avisa a los oyentes", async () => {
  const { client, requests } = setup();
  const pushes: CapturePush[] = [];
  client.onPush((p) => pushes.push(p));
  const handle = client.take({ region: "viewport", delayMs: 0 }, () => {});
  requests.rejectAll();
  client.disconnected();
  await assert.rejects(handle.promise, (err: unknown) => err instanceof CaptureRequestError && err.code === "disconnected");
  assert.deepEqual(pushes, [{ type: "disconnected" }]);
  await tick();
});

test("capture:state: forma comprobada, URL acotada y sin controles", () => {
  const { client } = setup();
  const pushes: CapturePush[] = [];
  client.onPush((p) => pushes.push(p));
  assert.equal(client.receive({ type: "capture:state", state: "bogus" }), false);
  assert.equal(client.receive({ type: "capture:state", state: "open", url: "ejemplo.com/app", blocked: "jav" }), true);
  assert.deepEqual(pushes, [{ type: "state", view: { state: "open", url: "ejemplo.com/app", blocked: "jav" } }]);
  assert.equal(captureViewOf({ state: "open", url: "x".repeat(LIVE_CAPTURE_LIMITS.urlChars + 1) })?.url, null);
  assert.equal(captureViewOf({ state: "open", url: "a\nb" })?.url, null);
  assert.equal(captureViewOf({ state: "open", url: "a", blocked: "otro" })?.blocked, null);
});

test("fantasma: topes de tamaño y coordenadas", () => {
  const ok = { x: 0, y: 0, w: 10, h: 10, data: "QUJD" };
  assert.ok(captureGhostOf(ok));
  assert.equal(captureGhostOf({ ...ok, data: "A".repeat(LIVE_CAPTURE_LIMITS.ghostChars + 4) }), null);
  assert.equal(captureGhostOf({ ...ok, w: 0 }), null);
  assert.equal(captureGhostOf({ ...ok, x: Number.NaN }), null);
  assert.equal(captureGhostOf({ ...ok, y: 1e12 }), null);
});

test("resultado: claves del resumen, cifras saneadas y avisos acotados", () => {
  const r = captureResultOf({ id: "a", name: "h · Captura 1×1", device: "tablet", width: 1440, height: -1, nodes: 2.5, svgs: 1, warnings: ["uno", 3, "x\ny", ...Array(20).fill("w")] });
  assert.ok(r);
  assert.deepEqual(Object.keys(r).sort(), ["blocked", "device", "height", "id", "images", "name", "nodes", "origin", "placeholders", "svgs", "texts", "warnings", "width"]);
  assert.equal(r.height, 0);
  assert.equal(r.nodes, 0);
  assert.equal(r.device, "tablet");
  assert.equal(r.warnings.length, 8);
  assert.equal(r.warnings[0], "uno");
  assert.equal(captureResultOf({ name: "sin id" }), null);
});

test("take sin respuesta (p. ej. desde un socket que no es el dueño): tope de tiempo, rechazo y cancel al servidor", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const { client, sent, requests } = setup();
    const handle = client.take({ region: "viewport", delayMs: 3000 }, () => {});
    let settled = false;
    const outcome = handle.promise.then(
      () => "ok",
      (e: unknown) => e,
    );
    void outcome.then(() => (settled = true));
    mock.timers.tick(CAPTURE_CLIENT_TIMEOUTS.take + 3000 - 1);
    await Promise.resolve();
    assert.equal(settled, false, "no rechaza antes del tope (más el retardo)");
    mock.timers.tick(1);
    const err = await outcome;
    // `CaptureRequestError` sin código de cancelación: la barra lo trata como `failed` y vuelve a reposo.
    assert.ok(err instanceof CaptureRequestError);
    assert.equal(err.code, null);
    assert.ok(!(err instanceof CaptureCanceled));
    assert.equal(requests.has(handle.ref, "capture:take"), false, "ya no queda pendiente");
    assert.deepEqual(sent.at(-1), { type: "capture:cancel", ref: handle.ref });
    // Una respuesta tardía se ignora.
    assert.equal(client.receive({ type: "capture:done", ref: handle.ref, ok: true, id: "x" }), false);
  } finally {
    mock.timers.reset();
  }
});

test("capture:proposalClosed: id de 32 hex y razón del catálogo; lo demás se ignora", () => {
  const { client } = setup();
  const pushes: CapturePush[] = [];
  client.onPush((push) => pushes.push(push));
  const id = "d".repeat(32);
  assert.equal(client.receive({ type: "capture:proposalClosed", id, reason: "expired" }), true);
  assert.equal(client.receive({ type: "capture:proposalClosed", id, reason: "stale" }), true);
  assert.equal(client.receive({ type: "capture:proposalClosed", id, reason: "canceled" }), true);
  assert.equal(client.receive({ type: "capture:proposalClosed", id, reason: "<script>" }), false);
  assert.equal(client.receive({ type: "capture:proposalClosed", id: "x", reason: "expired" }), false);
  assert.deepEqual(pushes, [{ type: "proposalClosed", id, reason: "expired" }, { type: "proposalClosed", id, reason: "stale" }, { type: "proposalClosed", id, reason: "canceled" }]);
});

test("framesOrTimeout: sin fotogramas (Electron los congela) el temporizador ejecuta una sola vez", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const frozen = { request: () => 1, cancel: mock.fn() };
  const fn = mock.fn();
  framesOrTimeout(frozen, 50).request(fn);
  t.mock.timers.tick(49);
  assert.equal(fn.mock.callCount(), 0);
  t.mock.timers.tick(1);
  assert.equal(fn.mock.callCount(), 1);
  assert.equal(frozen.cancel.mock.callCount(), 1, "se cancela el fotograma pendiente");
  t.mock.timers.tick(200);
  assert.equal(fn.mock.callCount(), 1);
});

test("framesOrTimeout: si llega el fotograma, el temporizador ya no ejecuta; cancel anula ambos", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let pending: (() => void) | null = null;
  const frames = { request: (f: () => void) => { pending = f; return 7; }, cancel: mock.fn() };
  const fn = mock.fn();
  const s = framesOrTimeout(frames, 50);
  s.request(fn);
  pending!();
  t.mock.timers.tick(100);
  assert.equal(fn.mock.callCount(), 1);
  const other = mock.fn();
  const h = s.request(other);
  s.cancel(h);
  t.mock.timers.tick(100);
  assert.equal(other.mock.callCount(), 0);
});
