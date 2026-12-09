import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { CAPTURE_ERROR_MESSAGES, CAPTURE_PROPOSAL_EXPIRED, CAPTURE_PROPOSAL_STALE } from "../../../src/core/web/captureCopy.ts";

// Propuesta de página parcial (M4): decidir, elegir panel, caducar, cancelar y cierres por destino/vista/dueño.
const g = globalThis as unknown as { window?: unknown; WebSocket: unknown; location: unknown };
g.window = new EventTarget();

const { connect } = await import("../../../src/editor/services/net.ts");
const { useEditor } = await import("../../../src/editor/state/store.ts");
const { useToasts } = await import("../../../src/editor/state/toasts.ts");
const { cancelCapture, decideCapturePage, escapeCapture, getCapture, openCapture, resetCaptureForTests, setCaptureField, takeCapture } =
  await import("../../../src/editor/state/capture.ts");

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

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const doc = () => ({ format: "jav", version: 2, pages: [{ id: "p1", name: "Página 1", children: [] }] }) as never;
const ID = "a".repeat(32);
const ID2 = "b".repeat(32);
const coverage = { reasons: ["panes"], start: 0, end: 900, extent: 3000, steps: 4, pendingImages: 0, missingImages: 1, panes: [{ w: 400, h: 600, extent: 2400 }] };
const ready = (generation: number) => ({ phase: "ready", generation, usable: true, pending: 0, failed: 0 });

type Sent = { type: string; ref: string } & Record<string, unknown>;

async function setup(t: TestContext) {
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
  const out = () => ws.sent.map((s) => JSON.parse(s) as Sent).filter((m) => m.type.startsWith("capture:"));
  resetCaptureForTests();
  useToasts.setState({ toasts: [] });
  useEditor.setState({ docId: "d1", pageId: "p1", doc: doc() });
  openCapture();
  ws.reply({ type: "capture:opened", ref: out()[0]!.ref, ok: true });
  await tick();
  ws.reply({ type: "capture:state", state: "open", url: "ejemplo.com/app", readiness: ready(1) });
  return { ws, out };
}

/** Pide la página entera y deja la propuesta en pantalla. */
async function propose(ctx: Awaited<ReturnType<typeof setup>>, opts: { id?: string; decisionMs?: number } = {}) {
  setCaptureField({ region: "page" });
  assert.equal(takeCapture(), true);
  const take = ctx.out().at(-1)!;
  ctx.ws.reply({ type: "capture:done", ref: take.ref, ok: true, proposal: { id: opts.id ?? ID, decisionMs: opts.decisionMs ?? 120_000, coverage } });
  await tick();
  return take;
}

test("página parcial: propuesta en pantalla, sin importar nada hasta decidir", async (t) => {
  const ctx = await setup(t);
  await propose(ctx);
  const s = getCapture();
  assert.equal(s.phase, "idle");
  assert.equal(s.pageProposal?.id, ID);
  assert.equal(s.target, null);
  // Mientras la propuesta está abierta, «Capturar» no lanza otra toma.
  assert.equal(takeCapture(), false);
  assert.equal(ctx.out().filter((m) => m.type === "capture:take").length, 1);
});

test("aceptar: capture:decide con el id, importación en curso y éxito con aviso", async (t) => {
  const ctx = await setup(t);
  await propose(ctx);
  decideCapturePage(true);
  const decide = ctx.out().at(-1)!;
  assert.equal(decide.type, "capture:decide");
  assert.equal(decide.id, ID);
  assert.equal(decide.accept, true);
  assert.equal(getCapture().pageProposal, null);
  assert.equal(getCapture().phase, "running");
  assert.equal(getCapture().step, "insert");
  ctx.ws.reply({ type: "capture:done", ref: decide.ref, ok: true, id: "cap", name: "ejemplo.com · Captura 1440×900", nodes: 5, warnings: [] });
  await tick();
  assert.equal(getCapture().phase, "idle");
  assert.equal(getCapture().error, null);
  assert.ok(useToasts.getState().toasts.some((x) => x.message.startsWith("Captura creada")));
});

test("cancelar la propuesta: avisa al servidor, sin error ni reintento", async (t) => {
  const ctx = await setup(t);
  await propose(ctx);
  cancelCapture();
  const decide = ctx.out().at(-1)!;
  assert.deepEqual({ type: decide.type, id: decide.id, accept: decide.accept }, { type: "capture:decide", id: ID, accept: false });
  const s = getCapture();
  assert.equal(s.pageProposal, null);
  assert.equal(s.error, null);
  assert.equal(s.retry, null);
  // La respuesta tardía del servidor (canceled) no cambia nada.
  ctx.ws.reply({ type: "capture:done", ref: decide.ref, ok: false, code: "canceled" });
  await tick();
  assert.equal(getCapture().error, null);
});

test("Escape con la propuesta abierta la cancela sin cerrar la barra", async (t) => {
  const ctx = await setup(t);
  await propose(ctx);
  escapeCapture();
  assert.equal(getCapture().pageProposal, null);
  assert.equal(getCapture().browser, "open");
  assert.equal(ctx.out().at(-1)!.accept, false);
});

test("elegir panel: take con pane y proposalId, la propuesta se libera y un fallo permite reintentar", async (t) => {
  const ctx = await setup(t);
  await propose(ctx);
  assert.equal(takeCapture("page", 0), true);
  const take = ctx.out().at(-1)!;
  assert.equal(take.type, "capture:take");
  assert.equal(take.region, "page");
  assert.equal(take.pane, 0);
  assert.equal(take.proposalId, ID);
  assert.equal(getCapture().pageProposal, null);
  assert.equal(getCapture().phase, "running");
  // Sin propuesta, un panel no se puede pedir.
  ctx.ws.reply({ type: "capture:done", ref: take.ref, ok: false, code: "timeout" });
  await tick();
  assert.equal(takeCapture("page", 0), false);
  const s = getCapture();
  assert.equal(s.error, CAPTURE_ERROR_MESSAGES.timeout);
  assert.equal(s.errorCode, "timeout");
  assert.equal(s.retry?.region, "page");
  assert.deepEqual(s.retry?.target, { docId: "d1", pageId: "p1" });
});

test("elegir panel puede devolver otra propuesta: sustituye a la anterior", async (t) => {
  const ctx = await setup(t);
  await propose(ctx);
  assert.equal(takeCapture("page", 0), true);
  const take = ctx.out().at(-1)!;
  ctx.ws.reply({ type: "capture:done", ref: take.ref, ok: true, proposal: { id: ID2, decisionMs: 120_000, coverage } });
  await tick();
  assert.equal(getCapture().pageProposal?.id, ID2);
});

test("caduca el plazo de decisión: nada se importa, mensaje de tiempo agotado y reintento", async (t) => {
  const ctx = await setup(t);
  await propose(ctx, { decisionMs: 15 });
  assert.ok(getCapture().pageProposal);
  await tick(60);
  const s = getCapture();
  assert.equal(s.pageProposal, null);
  assert.equal(s.error, CAPTURE_PROPOSAL_EXPIRED);
  assert.equal(s.errorCode, "timeout");
  assert.equal(s.retry?.region, "page");
  assert.equal(ctx.out().filter((m) => m.type === "capture:decide" && m.accept === true).length, 0);
});

test("Escape en la vista nativa cierra solo la propuesta vigente sin error ni otra decisión", async t => {
  const ctx = await setup(t);
  await propose(ctx);
  ctx.ws.reply({ type: "capture:proposalClosed", id: ID2, reason: "canceled" });
  assert.equal(getCapture().pageProposal?.id, ID);
  ctx.ws.reply({ type: "capture:proposalClosed", id: ID, reason: "canceled" });
  assert.equal(getCapture().pageProposal, null);
  assert.equal(getCapture().error, null);
  assert.equal(getCapture().retry, null);
  assert.equal(ctx.out().filter(m => m.type === "capture:decide").length, 0);
});

test("el servidor cierra la propuesta: «expired» y «stale» se explican distinto", async (t) => {
  const ctx = await setup(t);
  await propose(ctx);
  ctx.ws.reply({ type: "capture:proposalClosed", id: ID2, reason: "expired" });
  assert.equal(getCapture().pageProposal?.id, ID, "un id ajeno no cierra la propuesta");
  ctx.ws.reply({ type: "capture:proposalClosed", id: ID, reason: "inventado" });
  assert.equal(getCapture().pageProposal?.id, ID, "una razón fuera del catálogo se ignora");
  ctx.ws.reply({ type: "capture:proposalClosed", id: ID, reason: "expired" });
  assert.equal(getCapture().pageProposal, null);
  assert.equal(getCapture().error, CAPTURE_PROPOSAL_EXPIRED);
  assert.ok(getCapture().retry);

  await propose(ctx, { id: ID2 });
  ctx.ws.reply({ type: "capture:proposalClosed", id: ID2, reason: "stale" });
  assert.equal(getCapture().pageProposal, null);
  assert.equal(getCapture().error, CAPTURE_PROPOSAL_STALE);
  assert.equal(getCapture().retry, null);
});

test("cambiar de documento o de página de destino descarta la propuesta con aviso de cambio", async (t) => {
  const ctx = await setup(t);
  await propose(ctx);
  useEditor.setState({ pageId: "p2" });
  const s = getCapture();
  assert.equal(s.pageProposal, null);
  assert.equal(s.error, CAPTURE_PROPOSAL_STALE);
  assert.equal(s.errorCode, "stale");
  assert.equal(s.retry, null);
  assert.deepEqual({ type: ctx.out().at(-1)!.type, accept: ctx.out().at(-1)!.accept }, { type: "capture:decide", accept: false });
});

test("navegar en la vista (otra generación) descarta la propuesta; cerrar el navegador no añade aviso propio", async (t) => {
  const ctx = await setup(t);
  await propose(ctx);
  ctx.ws.reply({ type: "capture:state", state: "open", url: "ejemplo.com/otra", readiness: ready(2) });
  assert.equal(getCapture().pageProposal, null);
  assert.equal(getCapture().error, CAPTURE_PROPOSAL_STALE);

  await propose(ctx, { id: ID2 });
  ctx.ws.reply({ type: "capture:state", state: "closed" });
  assert.equal(getCapture().pageProposal, null);
  assert.equal(getCapture().browser, "closed");
  assert.notEqual(getCapture().error, CAPTURE_PROPOSAL_STALE);
});

test("dueño perdido: conexión caída cierra la propuesta y dice que se perdió la conexión", async (t) => {
  const ctx = await setup(t);
  await propose(ctx);
  ctx.ws.readyState = 3;
  ctx.ws.onclose?.();
  await tick();
  assert.equal(getCapture().pageProposal, null);
  assert.equal(getCapture().errorCode, "disconnected");
});

test("cancelar tras aceptar: capture:cancel con el ref de la decisión y sin error", async (t) => {
  const ctx = await setup(t);
  await propose(ctx);
  decideCapturePage(true);
  const decide = ctx.out().at(-1)!;
  cancelCapture();
  const cancel = ctx.out().at(-1)!;
  assert.deepEqual({ type: cancel.type, ref: cancel.ref }, { type: "capture:cancel", ref: decide.ref });
  assert.equal(getCapture().canceling, true);
  ctx.ws.reply({ type: "capture:done", ref: decide.ref, ok: false, code: "canceled" });
  await tick();
  const s = getCapture();
  assert.equal(s.phase, "idle");
  assert.equal(s.error, null);
  assert.equal(s.retry, null);
});

test("cancelar tras aceptar cuando el commit ganó: se informa que la captura se insertó", async (t) => {
  const ctx = await setup(t);
  await propose(ctx);
  decideCapturePage(true);
  const decide = ctx.out().at(-1)!;
  cancelCapture();
  ctx.ws.reply({ type: "capture:done", ref: decide.ref, ok: true, id: "cap", name: "x", nodes: 2, warnings: [] });
  await tick();
  assert.equal(getCapture().phase, "idle");
  const toast = useToasts.getState().toasts.find((x) => x.message.includes("Captura creada"));
  assert.match(toast?.message ?? "", /se insertó antes de cancelarla/);
});

test("la cancelación pedida gana a una propuesta que llega tarde: no se enseña y se libera en el servidor", async (t) => {
  const ctx = await setup(t);
  setCaptureField({ region: "page" });
  assert.equal(takeCapture(), true);
  const take = ctx.out().at(-1)!;
  cancelCapture();
  ctx.ws.reply({ type: "capture:done", ref: take.ref, ok: true, proposal: { id: ID, decisionMs: 120_000, coverage } });
  await tick();
  assert.equal(getCapture().pageProposal, null);
  assert.equal(getCapture().phase, "idle");
  assert.equal(getCapture().error, null);
  assert.deepEqual({ type: ctx.out().at(-1)!.type, accept: ctx.out().at(-1)!.accept }, { type: "capture:decide", accept: false });
});

test("tiempo agotado, origen cambiado y cancelación del usuario se distinguen en la toma", async (t) => {
  const ctx = await setup(t);
  setCaptureField({ region: "page" });

  assert.equal(takeCapture(), true);
  ctx.ws.reply({ type: "capture:done", ref: ctx.out().at(-1)!.ref, ok: false, code: "timeout" });
  await tick();
  assert.equal(getCapture().error, CAPTURE_ERROR_MESSAGES.timeout);
  assert.ok(getCapture().retry, "un plazo agotado se puede reintentar");

  assert.equal(takeCapture(), true);
  ctx.ws.reply({ type: "capture:done", ref: ctx.out().at(-1)!.ref, ok: false, code: "stale" });
  await tick();
  assert.equal(getCapture().error, CAPTURE_ERROR_MESSAGES.stale);
  assert.equal(getCapture().retry, null, "una vista cambiada no se reintenta a ciegas");

  assert.equal(takeCapture(), true);
  // Escape en la vista nativa: el servidor responde `canceled` sin que el editor lo haya pedido.
  ctx.ws.reply({ type: "capture:done", ref: ctx.out().at(-1)!.ref, ok: false, code: "canceled" });
  await tick();
  assert.equal(getCapture().error, null);
  assert.equal(getCapture().phase, "idle");
});
