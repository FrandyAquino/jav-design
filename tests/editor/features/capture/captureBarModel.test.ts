import assert from "node:assert/strict";
import { test } from "node:test";
import { CAPTURE_BLOCK_MESSAGES, CAPTURE_CLOSED_MESSAGE, CAPTURE_CRASHED_MESSAGE, CAPTURE_ERROR_MESSAGES } from "../../../../src/core/web/captureCopy.ts";
import {
  barKeyAction,
  barLayout,
  blockedText,
  BUSY_REASON,
  captureBlocker,
  captureButtonLabel,
  captureButtonLook,
  captureStatus,
  CLOSED_REASON,
  countdownAnnouncement,
  countdownText,
  DELAY_OPTIONS,
  delayTriggerName,
  elapsedSeconds,
  errorBlock,
  ghostScreenRect,
  ghostVisibleHere,
  isNarrow,
  NO_DOC_REASON,
  NO_PAGE_REASON,
  NO_PAGE_TEXT,
  OFFLINE_SHORT_TEXT,
  OFFLINE_TEXT,
  OPENING_TEXT,
  OPTIONS_LABEL,
  optionsTip,
  REGION_OPTIONS,
  showCancel,
  stepText,
  urlLabel,
  URL_VISIBLE_CHARS,
} from "../../../../src/editor/features/capture/captureBarModel.ts";

type S = Parameters<typeof captureStatus>[0];
const base: S = { browser: "open", url: "example.com/precios", phase: "idle", seconds: null, error: null, errorCode: null };

test("copy exacto de § Experiencia: región, retardo, pasos", () => {
  assert.deepEqual(REGION_OPTIONS.map((o) => o.label), ["Lo visible", "Página entera"]);
  assert.deepEqual(DELAY_OPTIONS.map((o) => o.label), ["Al instante", "En 3 s", "En 5 s"]);
  assert.deepEqual(DELAY_OPTIONS.map((o) => o.value), [0, 3000, 5000]);
  assert.equal(stepText("snapshot", 0), "Capturando…");
  assert.equal(stepText("convert", 3), "Convirtiendo… · 3 s");
  assert.equal(stepText("images", 12), "Guardando imágenes… · 12 s");
  assert.equal(stepText("insert", 1), "Creando capas… · 1 s");
  assert.equal(stepText(null, 2), "Capturando… · 2 s");
  assert.equal(delayTriggerName(3000), "Retardo: En 3 s");
});

test("estado: abriendo, sin página, URL, cerrado, crashed, sin conexión", () => {
  assert.deepEqual(captureStatus({ ...base, browser: "opening", url: null }, true), { text: OPENING_TEXT, tip: OPENING_TEXT, tone: "busy", spinner: true, reopen: false, errorInStatus: false, counter: null });
  assert.equal(OPENING_TEXT, "Abriendo el navegador…");
  assert.equal(captureStatus({ ...base, url: null }, true).text, NO_PAGE_TEXT);
  assert.equal(NO_PAGE_TEXT, "Sin página abierta");
  const open = captureStatus(base, true);
  assert.equal(open.text, "example.com/precios");
  assert.equal(open.tone, "ok");
  const closed = captureStatus({ ...base, browser: "closed", url: null }, true);
  assert.equal(closed.text, CAPTURE_CLOSED_MESSAGE);
  assert.equal(closed.text, "El navegador se cerró");
  assert.equal(closed.reopen, true);
  const crashed = captureStatus({ ...base, browser: "crashed", url: null }, true);
  assert.equal(crashed.text, CAPTURE_CRASHED_MESSAGE);
  assert.equal(crashed.text, "El navegador de captura se cerró de forma inesperada.");
  assert.equal(crashed.reopen, true);
  // La banda de arriba ya explica la conexión perdida: en la barra, solo «Sin conexión»; la frase completa, en el tip.
  const off = captureStatus(base, false);
  assert.equal(off.text, OFFLINE_SHORT_TEXT);
  assert.equal(off.text, "Sin conexión");
  assert.equal(off.tip, OFFLINE_TEXT);
  assert.equal(OFFLINE_TEXT, "Sin conexión con el servidor Jav");
  // «Capturar» conserva el motivo completo.
  assert.equal(captureBlocker(base, { connected: false, hasDoc: true }), OFFLINE_TEXT);
});

test("profileLocked y otherOwner son el estado, no una alerta repetida", () => {
  for (const code of ["profileLocked", "otherOwner"] as const) {
    const s: S = { ...base, browser: "closed", url: null, errorCode: code, error: CAPTURE_ERROR_MESSAGES[code] };
    const st = captureStatus(s, true);
    assert.equal(st.text, CAPTURE_ERROR_MESSAGES[code]);
    assert.equal(st.reopen, true);
    assert.equal(st.errorInStatus, true);
    assert.equal(errorBlock(s, st), null);
  }
  assert.equal(CAPTURE_ERROR_MESSAGES.profileLocked, "El navegador de captura está abierto en otra instancia de Jav Design.");
});

test("errores: bloque de alerta con el texto fijo; la cancelación no es error", () => {
  const s: S = { ...base, error: CAPTURE_ERROR_MESSAGES.tooComplex, errorCode: "tooComplex" };
  assert.equal(errorBlock(s, captureStatus(s, true)), "La página es demasiado compleja para capturarla.");
  const c: S = { ...base, error: CAPTURE_ERROR_MESSAGES.canceled, errorCode: "canceled" };
  assert.equal(errorBlock(c, captureStatus(c, true)), null);
  assert.equal(errorBlock(base, captureStatus(base, true)), null);
});

test("cuenta atrás: texto, anuncio único y estado", () => {
  assert.equal(countdownText(3), "Capturando en 3…");
  assert.equal(countdownText(0.4), "Capturando en 1…");
  assert.equal(countdownAnnouncement(5000), "Capturando en 5…");
  // El contador va aparte (nunca se trunca); el texto truncable es el host de la página.
  const st = captureStatus({ ...base, phase: "countdown", seconds: 2 }, true);
  assert.equal(st.counter, "Capturando en 2…");
  assert.equal(st.text, "example.com/precios");
  assert.equal(st.tip, "example.com/precios · Capturando en 2…");
  assert.equal(st.tone, "busy");
  const long = "tienda.ejemplo.com/" + "x".repeat(120);
  const lst = captureStatus({ ...base, url: long, phase: "countdown", seconds: 3 }, true);
  assert.equal(lst.counter, "Capturando en 3…");
  assert.ok(lst.text.length <= URL_VISIBLE_CHARS && lst.text.includes("…"));
  const bare = captureStatus({ ...base, url: null, phase: "countdown", seconds: 1 }, true);
  assert.equal(bare.text, "");
  assert.equal(bare.counter, "Capturando en 1…");
  // Fuera de la cuenta atrás no hay contador.
  assert.equal(captureStatus(base, true).counter, null);
});

test("motivos de «Capturar» deshabilitado", () => {
  const ok = { connected: true, hasDoc: true };
  assert.equal(captureBlocker(base, ok), null);
  assert.equal(captureBlocker({ ...base, url: null }, ok), NO_PAGE_REASON);
  assert.equal(NO_PAGE_REASON, "Abre una página en el navegador de captura");
  assert.equal(captureBlocker(base, { connected: false, hasDoc: true }), OFFLINE_TEXT);
  assert.equal(captureBlocker({ ...base, phase: "running" }, ok), BUSY_REASON);
  assert.equal(captureBlocker({ ...base, phase: "countdown" }, ok), BUSY_REASON);
  assert.equal(captureBlocker({ ...base, browser: "opening" }, ok), OPENING_TEXT);
  assert.equal(captureBlocker({ ...base, browser: "closed" }, ok), CLOSED_REASON);
  assert.equal(captureBlocker({ ...base, browser: "crashed" }, ok), CLOSED_REASON);
  assert.equal(captureBlocker(base, { connected: true, hasDoc: false }), NO_DOC_REASON);
});

test("botón primario y «Cancelar»", () => {
  assert.equal(captureButtonLabel("idle"), "Capturar");
  assert.equal(captureButtonLabel("countdown"), "Capturar");
  assert.equal(captureButtonLabel("running"), "Capturando…");
  assert.equal(showCancel("idle"), false);
  assert.equal(showCancel("countdown"), true);
  assert.equal(showCancel("running"), true);
});

test("segundos transcurridos nunca negativos", () => {
  assert.equal(elapsedSeconds(null, 5000), 0);
  assert.equal(elapsedSeconds(1000, 3999), 2);
  assert.equal(elapsedSeconds(5000, 1000), 0);
});

test("modo estrecho por debajo de 520 px de lienzo", () => {
  assert.equal(isNarrow(519), true);
  assert.equal(isNarrow(520), false);
  assert.equal(isNarrow(1200), false);
  // Sin medir aún: no se decide estrecho.
  assert.equal(isNarrow(0), false);
});

test("URL truncada por el medio con la completa en el tip", () => {
  const short = urlLabel("example.com/a");
  assert.deepEqual(short, { text: "example.com/a", tip: "example.com/a" });
  const long = `app.example.com/${"carpeta/".repeat(20)}final`;
  const r = urlLabel(long);
  assert.equal(r.tip, long);
  assert.equal(r.text.length, URL_VISIBLE_CHARS);
  assert.ok(r.text.startsWith("app.example.com…"));
  assert.ok(r.text.endsWith("final"));
  const noPath = urlLabel("x".repeat(200));
  assert.equal(noPath.text.length, URL_VISIBLE_CHARS);
  assert.ok(noPath.text.includes("…"));
  const hugeHost = urlLabel(`${"h".repeat(80)}.com/ruta`);
  assert.equal(hugeHost.text.length, URL_VISIBLE_CHARS);
});

test("avisos de bloqueo con el texto fijo", () => {
  assert.equal(blockedText(null), null);
  assert.equal(blockedText("jav"), CAPTURE_BLOCK_MESSAGES.jav);
  assert.equal(blockedText("other"), "Jav bloqueó una dirección no permitida.");
});

test("fantasma: coordenadas del mundo a pantalla y solo en el documento fijado", () => {
  assert.deepEqual(ghostScreenRect({ x: 100, y: 50, w: 400, h: 300 }, { x: 10, y: 20 }, 0.5), { x: 60, y: 45, w: 200, h: 150 });
  assert.deepEqual(ghostScreenRect({ x: 0, y: 0, w: 0, h: 0 }, { x: 0, y: 0 }, 0), { x: 0, y: 0, w: 1, h: 1 });
  const g = { docId: "a", pageId: "p1" };
  assert.equal(ghostVisibleHere(g, { docId: "a", pageId: "p1" }), true);
  assert.equal(ghostVisibleHere(g, { docId: "b", pageId: "p1" }), false);
  assert.equal(ghostVisibleHere(g, { docId: "a", pageId: "p2" }), false);
  assert.equal(ghostVisibleHere(null, { docId: "a", pageId: "p1" }), false);
});

test("teclas: Enter captura fuera de botones y menús; Escape cierra", () => {
  assert.equal(barKeyAction("Escape", { role: null, tag: "BUTTON" }), "close");
  assert.equal(barKeyAction("Enter", { role: "group", tag: "DIV" }), "capture");
  assert.equal(barKeyAction("Enter", { role: "radio", tag: "BUTTON" }), "capture");
  assert.equal(barKeyAction("Enter", { role: null, tag: "BUTTON" }), null);
  assert.equal(barKeyAction("Enter", { role: "menuitemradio", tag: "BUTTON" }), null);
  assert.equal(barKeyAction("a", { role: null, tag: "DIV" }), null);
  // M4: Enter no captura desde la casilla de preparación ni dentro de la propuesta de página parcial; Escape sí cierra.
  assert.equal(barKeyAction("Enter", { role: null, tag: "INPUT", checkbox: true }), null);
  assert.equal(barKeyAction("Enter", { role: "group", tag: "SECTION", proposal: true }), null);
  assert.equal(barKeyAction("Escape", { role: "group", tag: "SECTION", proposal: true }), "close");
});

test("disposición: texto, iconos (< 520) y menú «Opciones de captura» (< 400)", () => {
  assert.equal(barLayout(0), "full");
  assert.equal(barLayout(520), "full");
  assert.equal(barLayout(519), "icons");
  assert.equal(barLayout(400), "icons");
  assert.equal(barLayout(399), "menu");
  assert.equal(barLayout(320), "menu");
  assert.equal(OPTIONS_LABEL, "Opciones de captura");
  assert.equal(optionsTip("page", 3000), "Opciones de captura. Página entera · En 3 s");
});

test("aspecto de «Capturar»: oculto con el navegador cerrado, en curso, bloqueado o listo", () => {
  const closed = captureStatus({ ...base, browser: "closed", url: null }, true);
  const crashed = captureStatus({ ...base, browser: "crashed", url: null }, true);
  const open = captureStatus(base, true);
  assert.equal(captureButtonLook("idle", closed, captureBlocker({ ...base, browser: "closed", url: null }, { connected: true, hasDoc: true })), "hidden");
  assert.equal(captureButtonLook("idle", crashed, "x"), "hidden");
  assert.equal(captureButtonLook("countdown", open, BUSY_REASON), "busy");
  assert.equal(captureButtonLook("running", open, BUSY_REASON), "busy");
  assert.equal(captureButtonLook("idle", open, NO_PAGE_REASON), "blocked");
  assert.equal(captureButtonLook("idle", open, null), "ready");
});

test("conexión perdida: el error solo sale si cortó una captura en curso", () => {
  const s = { error: CAPTURE_ERROR_MESSAGES.disconnected, errorCode: "disconnected" as const };
  const st = { errorInStatus: false };
  assert.equal(errorBlock(s, st, false), null);
  assert.equal(errorBlock(s, st, true), CAPTURE_ERROR_MESSAGES.disconnected);
  // Otros errores no dependen de eso.
  assert.equal(errorBlock({ error: "x", errorCode: "convert" as const }, st, false), "x");
});
