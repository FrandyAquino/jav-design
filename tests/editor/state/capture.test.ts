import assert from "node:assert/strict";
import { test } from "node:test";
import { CAPTURE_ERROR_MESSAGES } from "../../../src/core/web/captureCopy.ts";

// `state/capture.ts` se autorregistra en `window` al cargarse: el objetivo existe antes de importarlo.
const g = globalThis as unknown as { window?: unknown; WebSocket: unknown; location: unknown };
const fakeWindow = new EventTarget();
g.window = fakeWindow;

const { connect } = await import("../../../src/editor/services/net.ts");
const { useEditor } = await import("../../../src/editor/state/store.ts");
const { useToasts } = await import("../../../src/editor/state/toasts.ts");
const {
  CAPTURE_EVENT,
  CAPTURE_TOAST_GROUP,
  INITIAL_CAPTURE_STATE,
  availableCaptureReview,
  cancelCapture,
  captureSuccessToast,
  closeCapture,
  confirmCaptureReviewed,
  getCapture,
  openCapture,
  reduceCapture,
  resetCaptureForTests,
  saveCaptureSettings,
  setCaptureField,
  takeCapture,
} = await import("../../../src/editor/state/capture.ts");

type State = ReturnType<typeof getCapture>;
const T = { docId: "d1", pageId: "p1" };
const GHOST = { x: 10, y: 20, w: 100, h: 50, src: "data:image/jpeg;base64,QUJD" };
const open: State = { ...INITIAL_CAPTURE_STATE, bar: "shown", browser: "open", url: "ejemplo.com/app" };

test("transiciones puras: cuenta atrás → capturando → hecho", () => {
  let s = reduceCapture(open, { type: "field", delayMs: 3000 });
  s = reduceCapture(s, { type: "take", target: T, now: 100 });
  assert.equal(s.phase, "countdown");
  assert.equal(s.seconds, 3);
  assert.equal(s.startedAt, null);
  s = reduceCapture(s, { type: "countdown", seconds: 2 });
  assert.equal(s.seconds, 2);
  s = reduceCapture(s, { type: "progress", step: "snapshot", now: 3100 });
  assert.equal(s.phase, "running");
  assert.equal(s.startedAt, 3100);
  assert.equal(s.seconds, null);
  s = reduceCapture(s, { type: "ghost", ghost: GHOST });
  assert.deepEqual(s.ghost, { ...GHOST, ...T });
  s = reduceCapture(s, { type: "progress", step: "insert", now: 3500 });
  assert.equal(s.startedAt, 3100);
  s = reduceCapture(s, { type: "done" });
  assert.equal(s.phase, "idle");
  assert.equal(s.ghost, null);
  assert.equal(s.target, null);
  // Sin retardo, directo a capturando.
  const now = reduceCapture(open, { type: "take", target: T, now: 7 });
  assert.equal(now.phase, "running");
  assert.equal(now.step, "snapshot");
  assert.equal(now.startedAt, 7);
});

test("error borra el fantasma; desconexión a mitad → disconnected y fantasma fuera", () => {
  let s = reduceCapture(reduceCapture(open, { type: "take", target: T, now: 0 }), { type: "ghost", ghost: GHOST });
  const failed = reduceCapture(s, { type: "failed", error: CAPTURE_ERROR_MESSAGES.tooComplex, code: "tooComplex" });
  assert.equal(failed.ghost, null);
  assert.equal(failed.phase, "idle");
  assert.equal(failed.error, CAPTURE_ERROR_MESSAGES.tooComplex);
  s = reduceCapture(s, { type: "disconnected" });
  assert.equal(s.ghost, null);
  assert.equal(s.phase, "idle");
  assert.equal(s.browser, "closed");
  assert.equal(s.url, null);
  assert.equal(s.errorCode, "disconnected");
  assert.equal(s.error, CAPTURE_ERROR_MESSAGES.disconnected);
});

test("cambio de documento durante la captura → fantasma fuera y la captura sigue", () => {
  let s = reduceCapture(reduceCapture(open, { type: "take", target: T, now: 0 }), { type: "ghost", ghost: GHOST });
  assert.equal(reduceCapture(s, { type: "docChanged", docId: "d1" }), s);
  s = reduceCapture(s, { type: "docChanged", docId: "d2" });
  assert.equal(s.ghost, null);
  assert.equal(s.phase, "running", "la captura sigue: el lote va al documento fijado");
  assert.deepEqual(s.target, T);
});

test("región y retardo solo de las listas; no cambian durante la captura", () => {
  assert.equal(reduceCapture(open, { type: "field", region: "selector" as never }), open);
  assert.equal(reduceCapture(open, { type: "field", delayMs: 1000 }), open);
  const s = reduceCapture(open, { type: "field", region: "page", delayMs: 5000 });
  assert.equal(s.region, "page");
  assert.equal(s.delayMs, 5000);
  const running = reduceCapture(s, { type: "take", target: T, now: 0 });
  assert.equal(reduceCapture(running, { type: "field", region: "viewport" }), running);
  assert.equal(reduceCapture(running, { type: "take", target: T, now: 1 }), running);
});

test("estado del navegador, cerrado/caído y ajustes de próxima apertura", () => {
  let s = reduceCapture(open, { type: "view", view: { state: "open", url: "otra.com/x", blocked: "jav" } });
  assert.equal(s.url, "otra.com/x");
  assert.equal(s.blocked, "jav");
  s = reduceCapture(s, { type: "view", view: { state: "crashed", url: "otra.com/x", blocked: null } });
  assert.equal(s.browser, "crashed");
  assert.equal(s.url, null);
  // Guardado con el navegador abierto → vale en la próxima apertura; abrir lo consume.
  s = reduceCapture(open, { type: "settings", remember: false, browserOpen: true, saved: true });
  assert.equal(s.pendingRemember, false);
  assert.equal(reduceCapture(s, { type: "opening" }).pendingRemember, null);
  assert.equal(reduceCapture(open, { type: "settings", remember: false, browserOpen: false, saved: true }).pendingRemember, null);
});

test("aviso de éxito: con avisos lleva `tip` con la lista", () => {
  assert.deepEqual(captureSuccessToast({ name: "h · Captura 1440×900", nodes: 1, warnings: [] }), { message: "Captura creada: «h · Captura 1440×900» · 1 capa", duration: 4000 });
  const t = captureSuccessToast({ name: "h", nodes: 12, warnings: ["a", "b"] });
  assert.equal(t.message, "Captura creada: «h» · 12 capas · 2 avisos");
  assert.equal(t.tip, "a\nb");
});

test("el evento jav:capture-web abre la barra sin llamada explícita", () => {
  resetCaptureForTests();
  useEditor.setState({ connected: false });
  fakeWindow.dispatchEvent(new Event(CAPTURE_EVENT));
  assert.equal(getCapture().bar, "shown");
  // Sin conexión, el navegador no se abre: el error lo dice.
  assert.equal(getCapture().errorCode, "disconnected");
  closeCapture();
  assert.equal(getCapture().bar, "hidden");
});

/** WebSocket falso para `connect()`: guarda lo enviado y deja contestar a mano. */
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
const doc = (ids: string[]) =>
  ({ format: "jav", version: 2, pages: [{ id: "p1", name: "Página 1", children: ids.map((id) => ({ id, type: "frame", name: id, x: 0, y: 0, width: 10, height: 10, children: [] })) }] }) as never;

test("flujo con servidor: abrir, capturar, ref ajeno ignorado, éxito con selección y encuadre", async (t) => {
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
  const out = () => ws.sent.map((s) => JSON.parse(s) as { type: string; ref: string } & Record<string, unknown>).filter((m) => m.type.startsWith("capture:"));
  resetCaptureForTests();
  useToasts.setState({ toasts: [] });
  useEditor.setState({ docId: "d1", pageId: "p1", doc: doc([]) });

  openCapture();
  assert.equal(getCapture().browser, "opening");
  ws.reply({ type: "capture:opened", ref: out()[0]!.ref, ok: true });
  await tick();
  assert.equal(getCapture().browser, "open");
  // Sin página todavía: «Capturar» no envía.
  assert.equal(takeCapture(), false);
  ws.reply({ type: "capture:state", state: "open", url: "ejemplo.com/app" });
  assert.equal(getCapture().url, "ejemplo.com/app");

  setCaptureField({ region: "page", delayMs: 3000 });
  assert.equal(takeCapture(), true);
  const take = out()[1]!;
  assert.deepEqual(take, { type: "capture:take", ref: take.ref, operationId: take.operationId, operationSeq: 1, expectedDocId: "d1", expectedPageId: "p1", region: "page", delayMs: 3000 });
  assert.equal(getCapture().phase, "countdown");
  // Empujes de otra captura (otro ref) no cambian nada.
  ws.reply({ type: "capture:countdown", ref: "ajeno", seconds: 1 });
  ws.reply({ type: "capture:ghost", ref: "ajeno", x: 0, y: 0, w: 5, h: 5, data: "QUJD" });
  assert.equal(getCapture().seconds, 3);
  assert.equal(getCapture().ghost, null);
  ws.reply({ type: "capture:countdown", ref: take.ref, seconds: 2 });
  assert.equal(getCapture().seconds, 2);
  ws.reply({ type: "capture:progress", ref: take.ref, step: "snapshot" });
  ws.reply({ type: "capture:ghost", ref: take.ref, x: 1, y: 2, w: 30, h: 40, data: "QUJD" });
  assert.equal(getCapture().phase, "running");
  assert.deepEqual(getCapture().ghost, { x: 1, y: 2, w: 30, h: 40, src: "data:image/jpeg;base64,QUJD", docId: "d1", pageId: "p1" });

  const fitBefore = useEditor.getState().fitRequest;
  ws.reply({ type: "capture:done", ref: take.ref, ok: true, id: "cap", name: "ejemplo.com · Captura 1440×900", nodes: 5, warnings: ["Algo"] });
  await tick();
  assert.equal(getCapture().phase, "idle");
  assert.equal(getCapture().ghost, null);
  const toast = useToasts.getState().toasts.find((x) => x.group === CAPTURE_TOAST_GROUP);
  assert.equal(toast?.message, "Captura creada: «ejemplo.com · Captura 1440×900» · 5 capas · 1 aviso");
  assert.equal(toast?.tip, "Algo\nLa importación se puede deshacer en un paso.");
  useEditor.setState({ doc: doc(["cap"]) });
  assert.deepEqual(useEditor.getState().selection, ["cap"]);
  assert.equal(useEditor.getState().fitRequest, fitBefore + 1);

  // Cambio de documento durante la captura: fantasma fuera y sin selección ni encuadre al terminar.
  setCaptureField({ delayMs: 0 });
  assert.equal(takeCapture(), true);
  const second = out().at(-1)!;
  ws.reply({ type: "capture:ghost", ref: second.ref, x: 1, y: 2, w: 30, h: 40, data: "QUJD" });
  assert.ok(getCapture().ghost);
  useEditor.setState({ docId: "d2", doc: doc([]), selection: [] });
  assert.equal(getCapture().ghost, null);
  const fit2 = useEditor.getState().fitRequest;
  ws.reply({ type: "capture:done", ref: second.ref, ok: true, id: "cap2", name: "x", nodes: 1, warnings: [] });
  await tick();
  useEditor.setState({ doc: doc(["cap2"]) });
  assert.equal(useEditor.getState().fitRequest, fit2);
  assert.deepEqual(useEditor.getState().selection, []);

  // Error con canario en el texto del servidor → solo el texto fijo.
  assert.equal(takeCapture(), true);
  const third = out().at(-1)!;
  ws.reply({ type: "capture:done", ref: third.ref, ok: false, code: "noPage", error: "CANARIO_9" });
  await tick();
  assert.equal(getCapture().error, CAPTURE_ERROR_MESSAGES.noPage);

  assert.equal(takeCapture(), true);
  const moved = out().at(-1)!;
  useEditor.setState({ pageId: "otra" });
  assert.equal(out().at(-1)!.type, "capture:cancel");
  ws.reply({ type: "capture:done", ref: moved.ref, ok: false, code: "canceled" });
  await tick();
  assert.match(getCapture().error ?? "", /página de destino/);
  assert.equal(getCapture().retry, null);
  useEditor.setState({ pageId: "p1" });

  // Cancelar en la cuenta atrás.
  setCaptureField({ delayMs: 5000 });
  assert.equal(takeCapture(), true);
  const fourth = out().at(-1)!;
  cancelCapture();
  assert.equal(getCapture().canceling, true);
  ws.reply({ type: "capture:done", ref: fourth.ref, ok: false, code: "canceled" });
  await tick();
  assert.equal(getCapture().phase, "idle");
  assert.deepEqual(out().at(-1), { type: "capture:cancel", ref: fourth.ref });
  assert.equal(getCapture().error, null);

  // Ajustes con el navegador abierto: valen en la próxima apertura.
  const pending = saveCaptureSettings(false);
  const save = out().at(-1)!;
  assert.deepEqual(save, { type: "capture:saveSettings", ref: save.ref, remember: false });
  ws.reply({ type: "capture:settings", ref: save.ref, ok: true, settings: { remember: false }, browserOpen: true });
  await pending;
  assert.equal(getCapture().pendingRemember, false);

  // Desconexión a mitad: disconnected y fantasma fuera.
  setCaptureField({ delayMs: 0 });
  useEditor.setState({ docId: "d1" });
  assert.equal(takeCapture(), true);
  const fifth = out().at(-1)!;
  const receipt = "b".repeat(32);
  ws.reply({ type: "capture:receipt", ref: fifth.ref, operationId: fifth.operationId, receipt });
  ws.reply({ type: "capture:ghost", ref: fifth.ref, x: 1, y: 2, w: 30, h: 40, data: "QUJD" });
  assert.ok(getCapture().ghost);
  ws.readyState = 3;
  ws.onclose?.();
  await tick();
  assert.equal(getCapture().ghost, null);
  assert.equal(getCapture().phase, "idle");
  assert.equal(getCapture().uncertain?.docId, "d1");
  assert.equal(getCapture().browser, "closed");
  const disconnectAgain = connect();
  t.after(disconnectAgain);
  const next = FakeSocket.last!;
  next.open();
  assert.equal(takeCapture(), false);
  next.reply({ type: "doc", id: "d1", page: "p1", revision: 8, doc: doc(["saved"]), documents: [] });
  const captureMessages = () => next.sent.map(line => JSON.parse(line)).filter(m => m.type.startsWith("capture:"));
  const [lookup] = captureMessages();
  assert.equal(lookup.type, "capture:recover");
  assert.equal(lookup.operationId, fifth.operationId);
  assert.equal(lookup.receipt, receipt);
  assert.notEqual(lookup.ref, fifth.ref);
  assert.equal(getCapture().recovery, "checking");
  next.reply({ type: "capture:done", ref: lookup.ref, ok: true, id: "saved", nodes: 1, name: "Confirmada" });
  await tick();
  assert.equal(getCapture().uncertain, null);
  assert.deepEqual(useEditor.getState().selection, ["saved"]);
  assert.equal(captureMessages().filter(m => m.type === "capture:take").length, 0);

  // Sin recibo, la siguiente captura exige revisión humana y confirmación de la revisión del documento.
  next.reply({ type: "capture:state", state: "open", url: "ejemplo.com/" });
  assert.equal(takeCapture(), true);
  const missing = captureMessages().at(-1);
  next.reply({ type: "capture:done", ref: missing.ref, ok: false, unknown: true });
  await tick();
  assert.equal(getCapture().recovery, "review");
  assert.equal(takeCapture(), false);
  const reviewed = confirmCaptureReviewed();
  const confirmation = JSON.parse(next.sent.at(-1)!);
  assert.equal(confirmation.type, "doc:confirm");
  next.reply({ type: "doc:confirmed", ref: confirmation.ref, ok: true, sequence: 8, revision: "r8" });
  await reviewed;
  assert.equal(getCapture().uncertain, null);
  assert.equal(captureMessages().filter(m => m.type === "capture:take").length, 1);

  assert.equal(takeCapture(), true);
  const interrupted = captureMessages().at(-1);
  next.reply({ type: "capture:receipt", ref: interrupted.ref, operationId: interrupted.operationId, receipt });
  next.reply({ type: "capture:done", ref: interrupted.ref, ok: false, unknown: true });
  await tick();
  const recovering = captureMessages().at(-1);
  assert.equal(recovering.type, "capture:recover");
  next.reply({ type: "capture:done", ref: recovering.ref, ok: false, code: "disconnected" });
  await tick();
  assert.equal(getCapture().uncertain, null);
  assert.equal(getCapture().error, "La conexión se perdió antes de insertar la captura.");

  const ready = { phase: "ready", generation: 1, pending: 0, failed: 0, usable: true };
  next.reply({ type: "capture:state", state: "open", url: "ejemplo.com/", readiness: ready });
  assert.equal(takeCapture(), true);
  const superseded = captureMessages().at(-1);
  next.reply({ type: "capture:state", state: "open", url: "ejemplo.com/", readiness: { ...ready, generation: 2 } });
  assert.equal(captureMessages().at(-1).type, "capture:cancel");
  next.reply({ type: "capture:done", ref: superseded.ref, ok: false, code: "canceled" });
  await tick();
  assert.match(getCapture().error ?? "", /página de origen/);
  assert.equal(getCapture().retry, null);

  const loseAcknowledgement = async () => {
    assert.equal(takeCapture(), true);
    const last = captureMessages().at(-1);
    next.reply({ type: "capture:done", ref: last.ref, ok: false, unknown: true });
    await tick();
  };
  const snapshot = (id: string, page: string, revision: number, ids: string[]) => next.reply({
    type: "doc", id, page, revision, doc: { format: "jav", version: 2, pages: [{ id: page, name: page, children: [] }] },
    documents: ids.map(id => ({ id, name: id, updatedAt: "" })),
  });
  const confirmReview = (sequence: number) => {
    const request = JSON.parse(next.sent.at(-1)!);
    assert.equal(request.type, "doc:confirm");
    assert.equal(request.docId, useEditor.getState().docId);
    next.reply({ type: "doc:confirmed", ref: request.ref, ok: true, sequence, revision: "r" + sequence });
  };
  await loseAcknowledgement();
  snapshot("d1", "p2", 9, ["d1"]);
  assert.equal(availableCaptureReview(getCapture()), "missingPage");
  const restored = confirmCaptureReviewed("missingPage");
  snapshot("d1", "p1", 10, ["d1"]);
  confirmReview(10);
  await restored;
  assert.ok(getCapture().uncertain, "la página reapareció antes de confirmar");
  snapshot("d1", "p2", 11, ["d1"]);
  const pageReview = confirmCaptureReviewed("missingPage");
  confirmReview(11);
  await pageReview;
  assert.equal(getCapture().uncertain, null);

  await loseAcknowledgement();
  snapshot("d2", "p3", 12, ["d1", "d2"]);
  assert.equal(availableCaptureReview(getCapture()), null, "hay que volver al destino si todavía existe");
  snapshot("d2", "p3", 13, ["d2"]);
  assert.equal(availableCaptureReview(getCapture()), "missingDocument");
  const oldReview = confirmCaptureReviewed("missingDocument");
  confirmReview(12);
  await oldReview;
  assert.ok(getCapture().uncertain, "una confirmación obsoleta no descarta nada");
  assert.equal(takeCapture(), false);
  const takeCount = captureMessages().filter(m => m.type === "capture:take").length;
  const documentReview = confirmCaptureReviewed("missingDocument");
  confirmReview(13);
  await documentReview;
  assert.equal(getCapture().uncertain, null);
  assert.equal(captureMessages().filter(m => m.type === "capture:take").length, takeCount);

});
