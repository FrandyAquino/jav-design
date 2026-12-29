import assert from "node:assert/strict";
import { test } from "node:test";
import { JAV_FIXED_PORTS } from "../../../src/core/web/urlPolicy.ts";
import { connect, webResultOf } from "../../../src/editor/services/net.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { useToasts } from "../../../src/editor/state/toasts.ts";
import {
  BUSY_REASON,
  OFFLINE_REASON,
  SELECTOR_EMPTY,
  WEB_IMPORT_CANCELED_TOAST,
  WEB_IMPORT_EVENT,
  WEB_IMPORT_TOAST_GROUP,
  cancelWebImport,
  closeWebImport,
  deviceLabel,
  editorJavPorts,
  getWebImport,
  listenWebImportEvent,
  normalizeWebImportUrl,
  openWebImport,
  resetWebImportForTests,
  setWebImportField,
  stepText,
  submitBlocker,
  submitWebImport,
  successToast,
  webErrorText,
  webImportProblem,
} from "../../../src/editor/state/webImport.ts";

const PORTS = editorJavPorts({ port: "4573", protocol: "http:" });
const problem = (url: string, ports = PORTS) => webImportProblem({ url }, ports)?.message ?? null;

test("webImportProblem: cada problema local con su copy (mayúscula inicial) y lo válido pasa", () => {
  assert.equal(problem(""), "Escribe la dirección de una página");
  assert.equal(problem("   "), "Escribe la dirección de una página");
  assert.equal(problem("file:///etc/passwd"), "Solo se pueden importar páginas http o https");
  assert.equal(problem("javascript:alert(1)"), "Solo se pueden importar páginas http o https");
  assert.equal(problem("http://usuario:clave@localhost:4872/"), "La dirección no puede llevar usuario ni contraseña");
  assert.equal(problem("http://0.0.0.0:3000/"), "Usa localhost o 127.0.0.1 en lugar de 0.0.0.0");
  assert.equal(problem("http://localhost:99999/"), "El puerto no es válido");
  assert.equal(problem("http://localhost:6000/"), "Ese puerto no se usa para páginas web");
  assert.equal(problem(`https://ejemplo.com/${"a".repeat(2050)}`), "La dirección es demasiado larga (máx. 2048 caracteres)");
  for (const port of JAV_FIXED_PORTS) {
    assert.equal(problem(`localhost:${port}`), "Esa dirección es la del propio Jav Design; abre tu web en otro puerto", `puerto ${port}`);
  }
  assert.equal(problem("http://0x7f.0.0.1:5173/"), "Esa dirección es la del propio Jav Design; abre tu web en otro puerto");
  assert.equal(problem("http://[::ffff:127.0.0.1]:4573/"), "Esa dirección es la del propio Jav Design; abre tu web en otro puerto");
  // Sin red: lo de localhost y de Internet pasa (la red privada y el DNS los decide el servidor).
  assert.equal(problem("localhost:3000"), null);
  assert.equal(problem("https://ejemplo.com"), null);
  assert.equal(problem("ejemplo.com"), null);
  assert.equal(problem("http://192.168.1.10:8080/"), null);
});

test("webImportProblem: el puerto del propio editor también es de Jav", () => {
  const ports = editorJavPorts({ port: "4871", protocol: "http:" });
  assert.equal(problem("http://localhost:4871/", ports), "Esa dirección es la del propio Jav Design; abre tu web en otro puerto");
  assert.equal(problem("http://localhost:4871/", PORTS), null);
  // Sin puerto en `location`: el del esquema.
  assert.ok(editorJavPorts({ port: "", protocol: "http:" }).has(80));
  assert.ok(editorJavPorts(undefined).has(4573));
});

test("webImportProblem: selector solo en «Un elemento»", () => {
  const ok = "http://localhost:3000/";
  assert.equal(webImportProblem({ url: ok, mode: "page", selector: "" }, PORTS), null);
  assert.deepEqual(webImportProblem({ url: ok, mode: "element", selector: "  " }, PORTS), { field: "selector", message: SELECTOR_EMPTY });
  assert.equal(webImportProblem({ url: ok, mode: "element", selector: "x".repeat(201) }, PORTS)?.field, "selector");
  assert.equal(webImportProblem({ url: ok, mode: "element", selector: "a\nb" }, PORTS)?.field, "selector");
  assert.equal(webImportProblem({ url: ok, mode: "element", selector: "#precios" }, PORTS), null);
  // La URL manda: si está mal, el problema es de la URL.
  assert.equal(webImportProblem({ url: "", mode: "element", selector: "" }, PORTS)?.field, "url");
});

test("stepText: cada paso con sus segundos", () => {
  assert.equal(stepText("launch", 0), "Abriendo un navegador aparte… · 0 s");
  assert.equal(stepText("load", 12), "Cargando la página… · 12 s");
  assert.equal(stepText("settle", 3.9), "Esperando a que termine de cargar… · 3 s");
  assert.equal(stepText("extract", 20), "Leyendo la página… · 20 s");
  assert.equal(stepText("images", 21), "Guardando imágenes… · 21 s");
  assert.equal(stepText("insert", -1), "Creando capas… · 0 s");
});

test("successToast: singular/plural de capas y avisos, avisos en el tip y duración", () => {
  assert.deepEqual(successToast({ name: "localhost · Escritorio 1440", nodes: 312, warnings: [] }), {
    message: "Web importada: «localhost · Escritorio 1440» · 312 capas",
    duration: 4000,
  });
  assert.equal(successToast({ name: "a", nodes: 1, warnings: [] }).message, "Web importada: «a» · 1 capa");
  const one = successToast({ name: "a", nodes: 5, warnings: ["Se ignoraron 2 pseudo-elementos (::before, ::after)."] });
  assert.equal(one.message, "Web importada: «a» · 5 capas · 1 aviso");
  assert.equal(one.tip, "Se ignoraron 2 pseudo-elementos (::before, ::after).");
  assert.equal(one.duration, 8000);
  const three = successToast({ name: "a", nodes: 5, warnings: ["x", "y", "z"] });
  assert.equal(three.message, "Web importada: «a» · 5 capas · 3 avisos");
  assert.equal(three.tip, "x\ny\nz");
});

test("webErrorText y submitBlocker", () => {
  assert.equal(webErrorText("la página respondió con el error 403"), "No se pudo importar la web: la página respondió con el error 403");
  assert.equal(webErrorText("No se pudo importar la web: la página pesa más de 5 MB"), "No se pudo importar la web: la página pesa más de 5 MB");
  assert.equal(webErrorText("Ya hay una importación de web en curso; espera a que termine."), "Ya hay una importación de web en curso; espera a que termine.");
  const base = { phase: "idle" as const, url: "", mode: "page" as const, selector: "" };
  assert.equal(submitBlocker(base, true, PORTS), "Escribe la dirección de una página");
  assert.equal(submitBlocker({ ...base, url: "localhost:3000" }, false, PORTS), OFFLINE_REASON);
  assert.equal(submitBlocker({ ...base, url: "localhost:3000" }, true, PORTS), null);
  assert.equal(submitBlocker({ ...base, url: "localhost:4573" }, true, PORTS), "Esa dirección es la del propio Jav Design; abre tu web en otro puerto");
  assert.equal(submitBlocker({ ...base, phase: "running", url: "localhost:3000" }, true, PORTS), BUSY_REASON);
  assert.equal(deviceLabel("mobile"), "Móvil · 390");
});

test("webResultOf: solo las claves del resumen, con forma comprobada", () => {
  assert.equal(webResultOf({ ok: true }), null);
  const r = webResultOf({ id: "web-1", name: "n", origin: "http://localhost:3000", nodes: 3, texts: -1, images: "2", warnings: ["a", 4, ...Array(10).fill("b")], extra: "CANARIO" });
  assert.deepEqual(r, { id: "web-1", name: "n", origin: "http://localhost:3000", nodes: 3, texts: 0, images: 0, warnings: ["a", "b", "b", "b", "b", "b", "b", "b"] });
});

test("el evento jav:import-web abre el diálogo; cerrar lo cierra", () => {
  resetWebImportForTests();
  const target = new EventTarget();
  const stop = listenWebImportEvent(target);
  target.dispatchEvent(new Event(WEB_IMPORT_EVENT));
  assert.equal(getWebImport().open, true);
  closeWebImport();
  assert.equal(getWebImport().open, false);
  stop();
  target.dispatchEvent(new Event(WEB_IMPORT_EVENT));
  assert.equal(getWebImport().open, false);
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

test("flujo con servidor: problema local sin enviar, progreso, cancelar, error y éxito", async (t) => {
  const g = globalThis as unknown as { WebSocket: unknown; location: unknown };
  const saved = { ws: g.WebSocket, location: g.location };
  g.WebSocket = FakeSocket;
  g.location = { protocol: "http:", host: "127.0.0.1:4573", port: "4573" };
  const dispose = connect();
  t.after(() => {
    dispose();
    g.WebSocket = saved.ws;
    g.location = saved.location;
    resetWebImportForTests();
  });
  const ws = FakeSocket.last!;
  ws.open();
  const out = () => ws.sent.map((s) => JSON.parse(s) as { type: string; ref?: string; url?: string; device?: string; selector?: string }).filter((m) => m.type.startsWith("web:"));
  resetWebImportForTests();
  useToasts.setState({ toasts: [] });

  // Problema local: no sale nada y se muestra bajo el campo.
  openWebImport();
  setWebImportField({ url: "http://localhost:4573/" });
  assert.equal(submitWebImport(), false);
  assert.equal(getWebImport().showProblem, true);
  assert.equal(out().length, 0);

  // Normaliza al salir del campo.
  setWebImportField({ url: "localhost:3000" });
  normalizeWebImportUrl();
  assert.equal(getWebImport().url, "http://localhost:3000/");

  // idle → running → cancelar → idle (sigue abierto con los valores).
  setWebImportField({ device: "mobile", mode: "element", selector: " #precios " });
  assert.equal(submitWebImport(), true);
  let s = getWebImport();
  assert.equal(s.phase, "running");
  assert.equal(s.step, "launch");
  const first = out()[0]!;
  const shown = useEditor.getState();
  // #15: manda el documento y la página que muestra para que el servidor los compare.
  assert.deepEqual({ ...first, ref: undefined }, { type: "web:import", ref: undefined, url: "http://localhost:3000/", device: "mobile", selector: "#precios", docId: shown.docId, page: shown.pageId });
  // Mientras importa, los campos no cambian y otro envío no sale.
  setWebImportField({ url: "otra" });
  assert.equal(getWebImport().url, "http://localhost:3000/");
  assert.equal(submitWebImport(), false);
  ws.reply({ type: "web:progress", ref: first.ref, step: "load" });
  assert.equal(getWebImport().step, "load");
  ws.reply({ type: "web:progress", ref: first.ref, step: "<script>" });
  assert.equal(getWebImport().step, "load");
  // Cancelar (#21): se pide al servidor y se espera su respuesta definitiva antes de anunciar nada.
  cancelWebImport();
  s = getWebImport();
  assert.equal(s.phase, "running");
  assert.equal(s.canceling, true);
  assert.deepEqual(out()[1], { type: "web:cancel", ref: first.ref });
  assert.equal(useToasts.getState().toasts.find((x) => x.group === WEB_IMPORT_TOAST_GROUP), undefined);
  assert.equal(submitWebImport(), false, "mientras se cancela no se puede repetir");
  cancelWebImport();
  assert.equal(out().length, 2, "un segundo Cancelar no manda otro web:cancel");
  // El servidor confirma la cancelación anterior al commit: ahora sí, idle y aviso.
  ws.reply({ type: "web:imported", ref: first.ref, ok: false, error: "Importación cancelada", code: "canceled" });
  await tick();
  s = getWebImport();
  assert.equal(s.phase, "idle");
  assert.equal(s.canceling, false);
  assert.equal(s.open, true);
  assert.equal(s.error, null);
  assert.equal(useToasts.getState().toasts.find((x) => x.group === WEB_IMPORT_TOAST_GROUP)?.message, WEB_IMPORT_CANCELED_TOAST);

  // Error del servidor: idle, abierto, motivo con el prefijo.
  assert.equal(submitWebImport(), true);
  const second = out()[2]!;
  ws.reply({ type: "web:imported", ref: second.ref, ok: false, error: "ningún elemento coincide con «#precios»" });
  await tick();
  s = getWebImport();
  assert.equal(s.phase, "idle");
  assert.equal(s.open, true);
  assert.equal(s.error, "No se pudo importar la web: ningún elemento coincide con «#precios»");

  // Conexión perdida durante la importación.
  assert.equal(submitWebImport(), true);
  ws.readyState = 3;
  ws.onclose?.();
  await tick();
  // #21: la respuesta se perdió; no se afirma que se canceló ni que falló.
  assert.equal(getWebImport().error, "Se perdió la conexión antes de saber si la web se importó. Revisa el documento antes de volver a importarla.");
  assert.equal(getWebImport().uncertain, true);

  // Éxito: cierra, aviso y, cuando el frame llega al documento, selección + encuadre.
  dispose();
  const dispose2 = connect();
  t.after(dispose2);
  const sock = FakeSocket.last!;
  sock.open();
  setWebImportField({ mode: "page" });
  assert.equal(submitWebImport(), true);
  const third = sock.sent.map((x) => JSON.parse(x) as { type: string; ref: string; selector?: string }).find((m) => m.type === "web:import")!;
  assert.equal(third.selector, undefined, "«Página entera» no manda selector");
  const fitBefore = useEditor.getState().fitRequest;
  sock.reply({ type: "web:imported", ref: third.ref, ok: true, id: "web", name: "localhost · Móvil 390", origin: "http://localhost:3000", nodes: 12, texts: 3, images: 1, warnings: [] });
  await tick();
  s = getWebImport();
  assert.equal(s.open, false);
  assert.equal(s.phase, "idle");
  assert.equal(useToasts.getState().toasts.find((x) => x.group === WEB_IMPORT_TOAST_GROUP)?.message, "Web importada: «localhost · Móvil 390» · 12 capas");
  useEditor.setState({
    doc: { format: "jav", version: 2, pages: [{ id: "p1", name: "Página 1", children: [{ id: "web", type: "frame", name: "w", x: 0, y: 0, width: 390, height: 800, children: [] }] }] } as never,
  });
  assert.deepEqual(useEditor.getState().selection, ["web"]);
  assert.equal(useEditor.getState().fitRequest, fitBefore + 1);
  assert.equal(useEditor.getState().tool, "select");
});

test("#21: un éxito en tránsito tras Cancelar se enseña una vez y no se anuncia cancelación", async (t) => {
  const g = globalThis as unknown as { WebSocket: unknown; location: unknown };
  const saved = { ws: g.WebSocket, location: g.location };
  g.WebSocket = FakeSocket;
  g.location = { protocol: "http:", host: "127.0.0.1:4573", port: "4573" };
  const dispose = connect();
  t.after(() => {
    dispose();
    g.WebSocket = saved.ws;
    g.location = saved.location;
    resetWebImportForTests();
  });
  const ws = FakeSocket.last!;
  ws.open();
  resetWebImportForTests();
  useToasts.setState({ toasts: [] });
  const msgs = () => ws.sent.map((x) => JSON.parse(x) as { type: string; ref: string });
  openWebImport();
  setWebImportField({ url: "localhost:3000" });
  assert.equal(submitWebImport(), true);
  const ref = msgs().find((m) => m.type === "web:import")!.ref;
  ws.reply({ type: "web:progress", ref, step: "insert" });
  cancelWebImport();
  // El servidor ya había confirmado el lote: su éxito llega después del web:cancel.
  ws.reply({ type: "web:imported", ref, ok: true, id: "web", name: "localhost · Escritorio 1440", origin: "http://localhost:3000", nodes: 26, texts: 8, images: 0, warnings: [] });
  await tick();
  const s = getWebImport();
  assert.equal(s.phase, "idle");
  assert.equal(s.canceling, false);
  assert.equal(s.open, false);
  const toasts = useToasts.getState().toasts.filter((x) => x.group === WEB_IMPORT_TOAST_GROUP).map((x) => x.message);
  assert.ok(!toasts.includes(WEB_IMPORT_CANCELED_TOAST));
  assert.ok(toasts.some((m) => m.startsWith("Web importada")));
  assert.equal(msgs().filter((m) => m.type === "web:import").length, 1);
});

test("#21: desconexión tras Cancelar → resultado incierto con aviso, nunca «cancelada»", async (t) => {
  const g = globalThis as unknown as { WebSocket: unknown; location: unknown };
  const saved = { ws: g.WebSocket, location: g.location };
  g.WebSocket = FakeSocket;
  g.location = { protocol: "http:", host: "127.0.0.1:4573", port: "4573" };
  const dispose = connect();
  t.after(() => {
    dispose();
    g.WebSocket = saved.ws;
    g.location = saved.location;
    resetWebImportForTests();
  });
  const ws = FakeSocket.last!;
  ws.open();
  resetWebImportForTests();
  useToasts.setState({ toasts: [] });
  openWebImport();
  setWebImportField({ url: "localhost:3000" });
  assert.equal(submitWebImport(), true);
  cancelWebImport();
  closeWebImport();
  ws.readyState = 3;
  ws.onclose?.();
  await tick();
  const s = getWebImport();
  assert.equal(s.phase, "idle");
  assert.equal(s.uncertain, true);
  assert.match(s.error ?? "", /Revisa el documento antes de volver a importarla/);
  const toasts = useToasts.getState().toasts.filter((x) => x.group === WEB_IMPORT_TOAST_GROUP).map((x) => x.message);
  assert.deepEqual(toasts, [s.error]);
});
