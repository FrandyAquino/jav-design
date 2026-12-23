import assert from "node:assert/strict";
import { test } from "node:test";
import { CAPTURE_EMBED_UNAVAILABLE } from "../../../src/core/editorProtocol.ts";
import { capturePresentation } from "../../../src/editor/features/capture/captureBarModel.ts";

// Apertura del navegador de captura: una sola decisión de presentación y respuestas tardías que no pisan la apertura
// siguiente. WebSocket falso; `state/capture.ts` se autorregistra en `window` al cargarse.
const g = globalThis as unknown as { window?: unknown; WebSocket: unknown; location: unknown };
g.window ??= new EventTarget();

const { connect } = await import("../../../src/editor/services/net.ts");
const { useEditor } = await import("../../../src/editor/state/store.ts");
const { clearCaptureData, closeCapture, getCapture, loadCaptureHistory, openCapture, resetCaptureForTests } = await import("../../../src/editor/state/capture.ts");

class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket | null = null;
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    FakeSocket.last = this;
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  reply(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const desktop = { type: "capture:state", state: "open", url: "ejemplo.com/app", source: "desktop", embedded: true, canBack: false, canForward: false, picked: false, devtools: false };

async function harness(t: { after(fn: () => void): void }) {
  const saved = { ws: g.WebSocket, location: g.location };
  g.WebSocket = FakeSocket;
  g.location = { protocol: "http:", host: "127.0.0.1:4573", port: "4573", search: "" };
  const dispose = connect();
  t.after(() => {
    dispose();
    g.WebSocket = saved.ws;
    g.location = saved.location;
    resetCaptureForTests();
  });
  const ws = FakeSocket.last!;
  ws.open();
  useEditor.setState({ connected: true, docId: "d1", pageId: "p1" });
  resetCaptureForTests();
  const frames = () => ws.sent.map((s) => JSON.parse(s) as { type: string; ref: string });
  const opens = () => frames().filter((m) => m.type === "capture:open");
  /** Presentación en escritorio: la que decide el lateral, nunca dos veces. */
  const shown = () => capturePresentation(getCapture(), true);
  return { ws, opens, shown, frames };
}

test("escritorio: ningún cuadro flotante entre pedir la apertura y recibir la vista, con la respuesta antes del estado", async (t) => {
  const { ws, opens, shown } = await harness(t);
  const seen: string[] = [];
  const stop = (await import("../../../src/editor/state/capture.ts")).subscribeCapture(() => seen.push(shown()));
  openCapture();
  assert.equal(shown(), "preparing", "el lateral se reserva ya al pedir la apertura");
  ws.reply({ type: "capture:opened", ref: opens()[0]!.ref, ok: true });
  await tick();
  assert.equal(getCapture().browser, "open");
  assert.equal(shown(), "preparing", "respuesta primero: sigue la reserva, sin barra flotante");
  ws.reply(desktop);
  assert.equal(shown(), "docked");
  stop();
  assert.ok(!seen.includes("floating"), `presentaciones vistas: ${seen.join(" → ")}`);
});

test("escritorio: estado antes que la respuesta no vuelve a la reserva", async (t) => {
  const { ws, opens, shown } = await harness(t);
  openCapture();
  ws.reply(desktop);
  assert.equal(shown(), "docked");
  ws.reply({ type: "capture:opened", ref: opens()[0]!.ref, ok: true });
  await tick();
  assert.equal(shown(), "docked");
});

test("borrar datos cierra el lateral e impide que un historial en vuelo vuelva a mostrar visitas", async t => {
  const { ws, opens, frames, shown } = await harness(t);
  openCapture();
  ws.reply(desktop);
  ws.reply({ type: "capture:opened", ref: opens()[0]!.ref, ok: true });
  await tick();
  const history = loadCaptureHistory();
  const old = frames().at(-1)!.ref;
  const clear = clearCaptureData();
  ws.reply({ type: "capture:cleared", ref: frames().at(-1)!.ref, ok: true });
  await clear;
  ws.reply({ type: "capture:history", ref: old, ok: true, entries: [{ id: "12345678", kind: "visit", text: "https://ejemplo.com/", at: 10 }] });
  await history;
  assert.deepEqual(getCapture().history, []);
  assert.equal(shown(), "none");
});

test("Chrome externo confirmado por aviso o por estado headed pasa a la barra flotante", async (t) => {
  const { ws, opens, shown } = await harness(t);
  openCapture();
  ws.reply({ type: "capture:opened", ref: opens()[0]!.ref, ok: true, notice: CAPTURE_EMBED_UNAVAILABLE });
  await tick();
  assert.equal(shown(), "floating");
  closeCapture();
  openCapture();
  ws.reply({ type: "capture:opened", ref: opens()[1]!.ref, ok: true });
  await tick();
  assert.equal(shown(), "preparing");
  ws.reply({ type: "capture:state", state: "open", url: "a.com/", source: "headed", embedded: false });
  assert.equal(shown(), "floating");
});

test("un fallo de apertura sale en la barra flotante con su error y se puede reabrir", async (t) => {
  const { ws, opens, shown } = await harness(t);
  openCapture();
  ws.reply({ type: "capture:opened", ref: opens()[0]!.ref, ok: false, error: "x", code: "unavailable" });
  await tick();
  assert.equal(getCapture().browser, "closed");
  assert.ok(getCapture().error);
  assert.equal(shown(), "floating");
  openCapture();
  assert.equal(opens().length, 2);
  assert.equal(shown(), "preparing");
});

test("cancelar y reabrir rápido: la respuesta tardía de la primera apertura no marca abierta la segunda", async (t) => {
  const { ws, opens, shown } = await harness(t);
  openCapture();
  const first = opens()[0]!.ref;
  closeCapture();
  assert.equal(getCapture().bar, "hidden");
  openCapture();
  const second = opens()[1]!.ref;
  assert.notEqual(first, second);
  ws.reply({ type: "capture:opened", ref: first, ok: true });
  await tick();
  assert.equal(getCapture().browser, "opening", "la respuesta vieja se ignora");
  ws.reply({ type: "capture:opened", ref: second, ok: true });
  await tick();
  assert.equal(getCapture().browser, "open");
  assert.equal(shown(), "preparing");
});

test("el fallo tardío de la primera apertura no pisa la segunda", async (t) => {
  const { ws, opens } = await harness(t);
  openCapture();
  const first = opens()[0]!.ref;
  closeCapture();
  openCapture();
  ws.reply({ type: "capture:opened", ref: first, ok: false, error: "x", code: "unavailable" });
  await tick();
  assert.equal(getCapture().browser, "opening");
  assert.equal(getCapture().error, null);
});

test("empujes de la sesión cerrada: «closed» durante una apertura nueva y «open» sin apertura se ignoran", async (t) => {
  const { ws, opens, shown } = await harness(t);
  openCapture();
  ws.reply(desktop);
  closeCapture();
  // Estado tardío de la sesión que se cerró: no reabre el estado local (ni bloquea el siguiente «Capturar web…»).
  ws.reply(desktop);
  assert.equal(getCapture().browser, "closed");
  openCapture();
  assert.equal(opens().length, 2, "la nueva apertura sí se envía");
  ws.reply({ type: "capture:state", state: "closed" });
  assert.equal(getCapture().browser, "opening", "el cierre de la sesión anterior no tumba la apertura nueva");
  ws.reply({ type: "capture:opened", ref: opens()[1]!.ref, ok: true });
  await tick();
  ws.reply(desktop);
  assert.equal(shown(), "docked");
});

test("sin conexión: la barra muestra el error y no se envía nada", async (t) => {
  const { opens, shown } = await harness(t);
  useEditor.setState({ connected: false });
  openCapture();
  assert.equal(opens().length, 0);
  assert.equal(getCapture().errorCode, "disconnected");
  assert.equal(shown(), "floating");
  useEditor.setState({ connected: true });
});
