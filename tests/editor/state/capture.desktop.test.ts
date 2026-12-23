import assert from "node:assert/strict";
import { test } from "node:test";
import { CAPTURE_EMBED_UNAVAILABLE } from "../../../src/core/editorProtocol.ts";
import { CAPTURE_ERROR_MESSAGES } from "../../../src/core/web/captureCopy.ts";
import { webUrlMessage } from "../../../src/core/web/urlPolicy.ts";

// Spec 066 · fase 4, F4-T6: estado y protocolo del editor para la vista integrada del escritorio. Sin Electron ni red:
// transiciones puras y un WebSocket falso. `state/capture.ts` se autorregistra en `window` al cargarse.
const g = globalThis as unknown as { window?: unknown; WebSocket: unknown; location: unknown };
g.window ??= new EventTarget();

const { connect } = await import("../../../src/editor/services/net.ts");
const { useEditor } = await import("../../../src/editor/state/store.ts");
const {
  captureFolderLabelOf,
  capturePickLabelOf,
  captureViewOf,
  captureViewRectOf,
  createViewRectPublisher,
} = await import("../../../src/editor/services/captureClient.ts");
const {
  INITIAL_CAPTURE_STATE,
  canUseElement,
  captureAddressProblem,
  captureEscapeAction,
  escapeCapture,
  getCapture,
  navigateCapture,
  openCapture,
  openCaptureFolder,
  pickCaptureElement,
  publishCaptureViewRect,
  reduceCapture,
  resetCaptureForTests,
  setCaptureAddress,
  setCaptureDevice,
  setCaptureField,
  submitCaptureAddress,
  takeCapture,
} = await import("../../../src/editor/state/capture.ts");

type State = ReturnType<typeof getCapture>;
type View = Parameters<typeof reduceCapture>[1] & { type: "view" };
const embeddedView = (extra: Partial<View["view"]> = {}): View["view"] => ({
  state: "open",
  url: "ejemplo.com/app",
  blocked: null,
  source: "desktop",
  embedded: true,
  canBack: false,
  canForward: false,
  picked: false,
  devtools: false,
  ...extra,
});
const embedded: State = reduceCapture({ ...INITIAL_CAPTURE_STATE, bar: "shown", browser: "open" }, { type: "view", view: embeddedView() });
const JAV_PORTS: ReadonlySet<number> = new Set([4573, 4574, 5173]);
const capitalize = (s: string) => s[0]!.toUpperCase() + s.slice(1);

test("capture:state con fuente: solo `desktop` + `embedded` estrictos activan la vista; lo demás es Chrome con ventana", () => {
  assert.deepEqual(captureViewOf({ state: "open", url: "a.com/", source: "desktop", embedded: true, canBack: true, canForward: "true", picked: 1, devtools: true }), {
    state: "open",
    url: "a.com/",
    blocked: null,
    source: "desktop",
    embedded: true,
    canBack: true,
    canForward: false,
    picked: false,
    devtools: true,
    loading: false,
    loadError: null,
  });
  // Servidor sin puente: la forma de la fase 2, sin campos de la vista integrada.
  assert.deepEqual(captureViewOf({ state: "open", url: "a.com/", embedded: true, picked: true }), { state: "open", url: "a.com/", blocked: null });
  // `source` falso o `embedded` no estricto: nada de la vista integrada aunque traiga banderas.
  for (const msg of [{ state: "open", url: "a.com/", source: "otro", embedded: true, canBack: true, picked: true }, { state: "open", url: "a.com/", source: "desktop", embedded: 1, canBack: true }]) {
    const v = captureViewOf(msg)!;
    assert.equal(v.source, "headed");
    assert.equal(v.embedded, false);
    assert.equal(v.canBack, false);
    assert.equal(v.picked, false);
  }
  assert.equal(embedded.embedded, true);
  assert.equal(embedded.source, "desktop");
});

test("elegir → picked → región «Elemento»; sin elemento la región no se puede escoger", () => {
  // Sin elemento elegido «Elemento» no entra (ni en la vista integrada ni en Chrome con ventana).
  assert.equal(reduceCapture(embedded, { type: "field", region: "element" }), embedded);
  const headed = reduceCapture(embedded, { type: "view", view: { state: "open", url: "a.com/", blocked: null } });
  assert.equal(headed.embedded, false);
  assert.equal(reduceCapture(headed, { type: "pickStart" }), headed);

  let s = reduceCapture(embedded, { type: "pickStart" });
  assert.equal(s.picking, true);
  // Eligiendo no se captura.
  assert.equal(reduceCapture(s, { type: "take", target: { docId: "d", pageId: "p" }, now: 1 }), s);
  s = reduceCapture(s, { type: "pickDone", label: "section · 1200×640", path: ["body", "section"] });
  assert.equal(s.picking, false);
  assert.equal(s.picked, "section · 1200×640");
  assert.equal(s.region, "element");
  assert.equal(canUseElement(s), true);
  // El servidor confirma que sigue elegido: la etiqueta se queda.
  s = reduceCapture(s, { type: "view", view: embeddedView({ picked: true }) });
  assert.equal(s.picked, "section · 1200×640");
  assert.equal(s.region, "element");
  // Se puede cambiar a otra región y volver.
  s = reduceCapture(s, { type: "field", region: "page" });
  s = reduceCapture(s, { type: "field", region: "element" });
  assert.equal(s.region, "element");
  // Navegar suelta el elemento (el servidor manda `picked: false`): la región vuelve a «Lo visible».
  const lost = reduceCapture(s, { type: "view", view: embeddedView({ picked: false }) });
  assert.equal(lost.picked, null);
  assert.equal(lost.region, "viewport");
  // Cerrar el navegador borra todo lo de la vista integrada.
  const closed = reduceCapture(s, { type: "closed" });
  assert.equal(closed.picked, null);
  assert.equal(closed.embedded, false);
  assert.equal(closed.region, "viewport");
  // Durante una captura de «Elemento» un `view` sin elemento no le cambia la región a mitad.
  const running = reduceCapture(s, { type: "take", target: { docId: "d", pageId: "p" }, now: 1 });
  assert.equal(running.phase, "running");
  assert.equal(reduceCapture(running, { type: "view", view: embeddedView({ picked: false }) }).region, "element");
});

test("Esc sube un nivel: cancela «Elegir elemento» sin cerrar la barra, luego el borrador, luego cierra", () => {
  const picking = reduceCapture(embedded, { type: "pickStart" });
  assert.equal(captureEscapeAction(picking), "cancelPick");
  const after = reduceCapture(picking, { type: "pickEnd" });
  assert.equal(after.picking, false);
  assert.equal(after.bar, "shown");
  assert.equal(after.browser, "open");
  assert.equal(after.error, null);
  const draft = reduceCapture(after, { type: "address", value: "otra.com" });
  assert.equal(captureEscapeAction(draft), "discardAddress");
  const clean = reduceCapture(draft, { type: "addressDiscard" });
  assert.equal(clean.address, null);
  assert.equal(captureEscapeAction(clean), "close");
});

test("campo «Dirección»: normaliza como 025 y rechaza el puerto de Jav en local con el texto de 025", () => {
  const javText = capitalize(webUrlMessage("javPort"));
  for (const raw of ["localhost:4573", "127.0.0.1:5173/x", "http://[::1]:4574/"]) {
    assert.equal(captureAddressProblem(raw, JAV_PORTS).problem, javText, raw);
  }
  // El puerto propio del editor (no fijo) también.
  assert.equal(captureAddressProblem("localhost:4600", new Set([...JAV_PORTS, 4600])).problem, javText);
  assert.deepEqual(captureAddressProblem("  localhost:3000 ", JAV_PORTS), { url: "http://localhost:3000/", problem: null });
  assert.deepEqual(captureAddressProblem("ejemplo.com", JAV_PORTS), { url: "https://ejemplo.com/", problem: null });
  // En una IP pública el 4573 es de otra máquina (como 025).
  assert.equal(captureAddressProblem("http://8.8.8.8:4573/", JAV_PORTS).problem, null);
  assert.equal(captureAddressProblem("javascript:alert(1)", JAV_PORTS).problem, capitalize(webUrlMessage("scheme")));

  const s = reduceCapture(embedded, { type: "addressProblem", url: "http://localhost:4573/", message: javText });
  assert.equal(s.address, "http://localhost:4573/");
  assert.equal(s.addressProblem, javText);
  // Escribir quita el problema.
  assert.equal(reduceCapture(s, { type: "address", value: "x" }).addressProblem, null);
  // Navegar solo en la vista integrada abierta; bloqueada conserva lo escrito y enseña el bloqueo.
  const nav = reduceCapture(embedded, { type: "navigateStart", url: "https://otra.com/" });
  assert.equal(nav.navigating, true);
  const blocked = reduceCapture(nav, { type: "navigated", blocked: "other" });
  assert.equal(blocked.navigating, false);
  assert.equal(blocked.blocked, "other");
  assert.equal(blocked.address, "https://otra.com/");
  const ok = reduceCapture(nav, { type: "navigated", blocked: null });
  assert.equal(ok.address, null);
  const headed = reduceCapture(embedded, { type: "view", view: { state: "open", url: "a.com/", blocked: null } });
  assert.equal(reduceCapture(headed, { type: "navigateStart" }), headed);
});

test("atrás/adelante, dispositivo y carpeta como estado", () => {
  const s = reduceCapture(embedded, { type: "view", view: embeddedView({ canBack: true, canForward: false, devtools: true }) });
  assert.equal(s.canBack, true);
  assert.equal(s.canForward, false);
  assert.equal(s.devtools, true);
  assert.equal(reduceCapture(s, { type: "device", device: "mobile" }).device, "mobile");
  assert.equal(reduceCapture(s, { type: "device", device: "watch" }), s);
  assert.equal(reduceCapture(s, { type: "folder", label: "mi-sitio" }).folderLabel, "mi-sitio");
  // Perder la vista integrada (pasa a Chrome con ventana) las borra.
  const headed = reduceCapture(reduceCapture(s, { type: "folder", label: "mi-sitio" }), { type: "view", view: { state: "open", url: "a.com/", blocked: null } });
  assert.equal(headed.canBack, false);
  assert.equal(headed.devtools, false);
  assert.equal(headed.folderLabel, null);
});

test("etiquetas del servidor: solo «{etiqueta} · {w}×{h}» y carpetas de una línea ≤ 60", () => {
  assert.equal(capturePickLabelOf("div · 300×200"), "div · 300×200");
  assert.equal(capturePickLabelOf("my-card · 1×1"), "my-card · 1×1");
  for (const bad of ["div#CANARIO · 3×2", "div.CANARIO · 3×2", "CANARIO", "DIV · 3×2", "div · 3×2 CANARIO", 5, null]) assert.equal(capturePickLabelOf(bad), null, String(bad));
  assert.equal(captureFolderLabelOf("sitio"), "sitio");
  assert.equal(captureFolderLabelOf("a\nb"), null);
  assert.equal(captureFolderLabelOf("x".repeat(61)), null);
});

test("viewRect agrupado: un envío por fotograma como mucho, solo con la vista integrada, sin repetir el mismo", () => {
  const frames: (() => void)[] = [];
  const sent: unknown[] = [];
  let on = true;
  const pub = createViewRectPublisher(
    (r) => (sent.push(r), true),
    () => on,
    { request: (fn) => frames.push(fn), cancel: () => frames.splice(0) },
  );
  for (let i = 0; i < 50; i++) pub.publish({ x: 10, y: 20, w: 300 + i, h: 400.4 });
  assert.equal(frames.length, 1, "un solo fotograma pendiente para 50 rectángulos");
  assert.equal(sent.length, 0, "nada se manda fuera del fotograma");
  frames.shift()!();
  assert.deepEqual(sent, [{ x: 10, y: 20, w: 349, h: 400 }], "solo el último, en enteros");
  // El mismo rectángulo otra vez: fotograma, pero sin envío.
  pub.publish({ x: 10, y: 20, w: 349, h: 400 });
  frames.shift()!();
  assert.equal(sent.length, 1);
  // Sin vista integrada no se programa nada; al volver, `resend` manda el último.
  on = false;
  pub.publish({ x: 0, y: 0, w: 10, h: 10 });
  assert.equal(frames.length, 0);
  on = true;
  pub.resend();
  frames.shift()!();
  assert.deepEqual(sent.at(-1), { x: 0, y: 0, w: 10, h: 10 });
  // Rectángulo vacío o no finito → oculta (`w = h = 0`); tope de coordenadas.
  assert.deepEqual(captureViewRectOf({ x: 5, y: 6, w: 0, h: 50 }), { x: 5, y: 6, w: 0, h: 0 });
  assert.deepEqual(captureViewRectOf({ x: NaN, y: 6, w: 10, h: 10 }), { x: 0, y: 6, w: 0, h: 0 });
  assert.deepEqual(captureViewRectOf({ x: -1e9, y: 0, w: 1e9, h: 1 }), { x: -100_000, y: 0, w: 100_000, h: 1 });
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

test("flujo con servidor: aviso de vista no disponible, elegir/cancelar con Esc, dirección, atrás, dispositivo, carpeta y viewRect", async (t) => {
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
  useEditor.setState({ docId: "d1", pageId: "p1" });

  // Renderer nativo sin puente: Chrome con ventana y el aviso fijo (ningún otro texto del servidor).
  openCapture();
  ws.reply({ type: "capture:opened", ref: out()[0]!.ref, ok: true, notice: CAPTURE_EMBED_UNAVAILABLE });
  await tick();
  assert.equal(getCapture().notice, CAPTURE_EMBED_UNAVAILABLE);
  assert.equal(getCapture().embedded, false);
  ws.reply({ type: "capture:state", state: "open", url: "a.com/", source: "headed", embedded: false });
  assert.equal(pickCaptureElement(), false, "sin vista integrada no hay «Elegir elemento»");
  escapeCapture();
  assert.equal(getCapture().bar, "hidden");

  resetCaptureForTests();
  const base = out().length;
  openCapture();
  ws.reply({ type: "capture:opened", ref: out()[base]!.ref, ok: true, notice: "CANARIO_7" });
  await tick();
  assert.equal(getCapture().notice, null);
  ws.reply({ type: "capture:state", state: "open", url: "ejemplo.com/app", source: "desktop", embedded: true, canBack: true, canForward: false, picked: false, devtools: false });
  assert.equal(getCapture().embedded, true);
  assert.equal(getCapture().canBack, true);

  // Elegir y Esc: cancela la elección (mismo `ref`) sin cerrar la barra ni el navegador.
  assert.equal(pickCaptureElement(), true);
  const pick = out().at(-1)!;
  assert.deepEqual(pick, { type: "capture:pick", ref: pick.ref });
  assert.equal(getCapture().picking, true);
  escapeCapture();
  assert.deepEqual(out().at(-1), { type: "capture:cancel", ref: pick.ref });
  assert.equal(getCapture().picking, false);
  assert.equal(getCapture().bar, "shown");
  assert.equal(getCapture().browser, "open");
  // La respuesta tardía de la elección cancelada no rellena nada.
  ws.reply({ type: "capture:picked", ref: pick.ref, ok: true, label: "div · 5×5" });
  await tick();
  assert.equal(getCapture().picked, null);

  // Elegir de verdad: etiqueta con canario → rechazo; etiqueta limpia → «Elemento».
  assert.equal(pickCaptureElement(), true);
  const bad = out().at(-1)!;
  ws.reply({ type: "capture:picked", ref: bad.ref, ok: true, label: "div#CANARIO_8 · 5×5" });
  await tick();
  assert.equal(getCapture().picked, null);
  assert.ok(!JSON.stringify(getCapture()).includes("CANARIO_8"));
  assert.equal(pickCaptureElement(), true);
  const good = out().at(-1)!;
  ws.reply({ type: "capture:picked", ref: good.ref, ok: true, label: "section · 1200×640" });
  await tick();
  assert.equal(getCapture().region, "element");
  assert.equal(takeCapture(), true);
  const take = out().at(-1)!;
  assert.equal(take.type, "capture:take");
  assert.equal(take.region, "element");
  ws.reply({ type: "capture:done", ref: take.ref, ok: false, code: "stale" });
  await tick();

  assert.match(getCapture().error ?? "", /origen o el destino/);
  assert.equal(getCapture().retry, null);
  ws.reply({ type: "capture:state", ...embeddedView({ readiness: { phase: "failed", reason: "policy", generation: 1, usable: false, pending: 0, failed: 0 }, canBack: true }) });
  const sentBeforePolicy = out().length;
  assert.equal(navigateCapture("reload"), false);
  assert.equal(out().length, sentBeforePolicy);
  // Dirección: puerto de Jav en local → problema y nada enviado; una válida → `capture:navigate` normalizada.
  const before = out().length;
  setCaptureAddress("localhost:4573");
  assert.equal(submitCaptureAddress(), false);
  assert.equal(out().length, before);
  assert.equal(getCapture().addressProblem, capitalize(webUrlMessage("javPort")));
  // Estas apps locales no están en el puerto de la ventana. El servidor aún valida el destino.
  for (const address of ["localhost:5173", "127.0.0.1:4574", "[::1]:5173"]) {
    setCaptureAddress(address);
    assert.equal(submitCaptureAddress(), true, address);
    const request = out().at(-1)!;
    assert.deepEqual(request, { type: "capture:navigate", ref: request.ref, url: `http://${address}/` });
    ws.reply({ type: "capture:navigated", ref: request.ref, ok: true });
    await tick();
  }
  ws.reply({ type: "capture:state", ...embeddedView({ readiness: { phase: "failed", reason: "jav", generation: 2, usable: false, pending: 0, failed: 0 }, canBack: true }) });
  const beforeReload = out().length;
  assert.equal(navigateCapture("reload"), false);
  assert.equal(out().length, beforeReload);
  setCaptureAddress("localhost:3000");
  assert.equal(submitCaptureAddress(), true);
  const nav = out().at(-1)!;
  assert.deepEqual(nav, { type: "capture:navigate", ref: nav.ref, url: "http://localhost:3000/" });
  assert.equal(getCapture().navigating, true);
  ws.reply({ type: "capture:navigated", ref: nav.ref, ok: false, blocked: "jav" });
  await tick();
  assert.equal(getCapture().navigating, false);
  assert.equal(getCapture().blocked, "jav");
  assert.equal(getCapture().address, "http://localhost:3000/");
  escapeCapture();
  assert.equal(getCapture().address, null);
  assert.equal(getCapture().bar, "shown");

  // Atrás (permitido) y adelante (no: `canForward` false, no envía nada).
  assert.equal(navigateCapture("forward"), false);
  assert.equal(navigateCapture("back"), true);
  const back = out().at(-1)!;
  assert.deepEqual(back, { type: "capture:nav", ref: back.ref, op: "back" });
  ws.reply({ type: "capture:navigated", ref: back.ref, ok: true });
  ws.reply({ type: "capture:state", ...embeddedView({ readiness: { phase: "ready", generation: 2, usable: true, pending: 0, failed: 0 } }) });
  await tick();
  assert.equal(getCapture().navigating, false);

  // Dispositivo: cambia al confirmarlo el servidor.
  const dev = setCaptureDevice("mobile");
  const devMsg = out().at(-1)!;
  assert.deepEqual(devMsg, { type: "capture:device", ref: devMsg.ref, device: "mobile" });
  assert.equal(getCapture().device, "desktop");
  ws.reply({ type: "capture:deviceChanged", ref: devMsg.ref, ok: true });
  assert.equal(await dev, true);
  assert.equal(getCapture().device, "mobile");

  // Carpeta: diálogo cerrado (`ok: false` sin código) → sin cambio ni error; con nombre → queda en la barra.
  const cancelled = openCaptureFolder();
  ws.reply({ type: "capture:folder", ref: out().at(-1)!.ref, ok: false });
  assert.equal(await cancelled, false);
  assert.equal(getCapture().error, null);
  const folder = openCaptureFolder();
  ws.reply({ type: "capture:folder", ref: out().at(-1)!.ref, ok: true, label: "mi-sitio" });
  assert.equal(await folder, true);
  assert.equal(getCapture().folderLabel, "mi-sitio");

  // viewRect: muchos en el mismo fotograma → un solo mensaje con el último.
  const rectsBefore = out().filter((m) => m.type === "capture:viewRect").length;
  for (let i = 0; i < 20; i++) publishCaptureViewRect({ x: 0, y: 48, w: 700 + i, h: 500 });
  await new Promise((r) => setTimeout(r, 40));
  const rects = out().filter((m) => m.type === "capture:viewRect").slice(rectsBefore);
  assert.equal(rects.length, 1);
  assert.deepEqual(rects[0], { type: "capture:viewRect", x: 0, y: 48, w: 719, h: 500 });

  // Un error de la elección llega con el texto fijo, sin el del servidor.
  assert.equal(pickCaptureElement(), true);
  ws.reply({ type: "capture:picked", ref: out().at(-1)!.ref, ok: false, code: "noPage", error: "CANARIO_9" });
  await tick();
  assert.equal(getCapture().error, CAPTURE_ERROR_MESSAGES.noPage);
  assert.equal(getCapture().bar, "shown");
  // Región tras soltar el elemento en el servidor.
  setCaptureField({ region: "element" });
  ws.reply({ type: "capture:state", state: "open", url: "ejemplo.com/otra", source: "desktop", embedded: true, picked: false });
  assert.equal(getCapture().region, "viewport");
});

test("la preparación gobierna captura y elección, incluso al recargar la misma dirección", () => {
  const readiness = { phase: "ready", generation: 1, pending: 0, failed: 0, usable: true } as const;
  const s = reduceCapture(embedded, { type: "view", view: embeddedView({ readiness }) });
  const picking = reduceCapture(s, { type: "pickStart" });
  assert.equal(picking.picking, true);
  const next = reduceCapture(picking, { type: "view", view: embeddedView({ readiness: { ...readiness, phase: "loading", generation: 2, usable: false } }) });
  assert.equal(next.picking, false);
  assert.equal(reduceCapture(next, { type: "pickDone", label: "button · 1×1", path: ["button"] }), next);
  for (const phase of ["loading", "settling", "failed", "empty", "stopped", "partial", "ready"] as const) {
    for (const usable of [true, false]) {
      const current = reduceCapture(s, { type: "view", view: embeddedView({ readiness: { ...readiness, phase, usable } }) });
      const allowed = usable && ["ready", "partial", "stopped"].includes(phase);
      assert.equal(reduceCapture(current, { type: "take", target: { docId: "d", pageId: "p" }, now: 1 }) !== current, allowed, phase);
      assert.equal(reduceCapture(current, { type: "pickStart" }).picking, allowed, phase);
    }
  }
});

test("Detener conserva el elemento confirmado mientras la generación y el bloqueo nativos siguen vigentes", () => {
  const r = { phase: "settling", generation: 4, pending: 1, failed: 0, usable: true } as const;
  const picked = { ...embedded, region: "element" as const, picked: "button · 4×5", pickedKeys: ["k"], pickedPath: ["button"], readiness: r };
  const stopping = reduceCapture(picked, { type: "navigateStart", stop: true });
  const stopped = reduceCapture(stopping, { type: "view", view: embeddedView({ picked: true, readiness: { ...r, phase: "stopped" } }) });
  assert.equal(stopped.region, "element");
  assert.equal(stopped.picked, picked.picked);
  assert.deepEqual(stopped.pickedKeys, ["k"]);
  const cleared = reduceCapture(stopped, { type: "view", view: embeddedView({ picked: false, readiness: { ...r, phase: "stopped", usable: false } }) });
  assert.equal(cleared.picked, null);
  assert.equal(cleared.region, "viewport");
});
