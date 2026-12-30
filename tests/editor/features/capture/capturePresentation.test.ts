import assert from "node:assert/strict";
import { test } from "node:test";
import { capturePresentation, HISTORY_RETENTION_NOTE, isNativeShell, VIEW_OPENING_TEXT } from "../../../../src/editor/features/capture/captureBarModel.ts";

// `state/capture.ts` se autorregistra en `window` al cargarse: el objetivo existe antes de importarlo.
const g = globalThis as unknown as { window?: unknown };
g.window ??= new EventTarget();
const { INITIAL_CAPTURE_STATE, reduceCapture } = await import("../../../../src/editor/state/capture.ts");
type State = typeof INITIAL_CAPTURE_STATE;

const view = (extra: Record<string, unknown> = {}) => ({ state: "open" as const, url: "a.com/", blocked: null, ...extra });
const desktopView = view({ source: "desktop", embedded: true, canBack: false, canForward: false, picked: false, devtools: false });
const opening: State = reduceCapture(INITIAL_CAPTURE_STATE, { type: "opening" });

test("la pista nativa sale solo de Electron/ en el agente de usuario", () => {
  assert.equal(isNativeShell("Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/150 Electron/44.10.0 Safari/537.36"), true);
  assert.equal(isNativeShell("Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/150 Safari/537.36"), false);
  assert.equal(isNativeShell(undefined), false);
  assert.equal(isNativeShell(""), false);
});

test("pedir la apertura enseña la barra en el mismo cambio y nunca flotante en escritorio", () => {
  assert.equal(opening.bar, "shown", "`opening` trae la barra: no hay un cuadro intermedio con bar mostrada y navegador cerrado");
  assert.equal(opening.sourceKnown, false);
  assert.equal(capturePresentation(opening, true), "preparing");
  // Sin pista nativa (navegador o Chrome externo): igual que antes, barra flotante con «Abriendo…».
  assert.equal(capturePresentation(opening, false), "floating");
});

test("respuesta de apertura anterior al estado: el lateral sigue reservado, sin barra flotante", () => {
  const replied = reduceCapture(opening, { type: "opened", notice: null });
  assert.equal(replied.browser, "open");
  assert.equal(replied.embedded, false, "la vista integrada aún no está confirmada");
  assert.equal(capturePresentation(replied, true), "preparing");
  const docked = reduceCapture(replied, { type: "view", view: desktopView });
  assert.equal(capturePresentation(docked, true), "docked");
  assert.equal(docked.sourceKnown, true);
});

test("estado antes que la respuesta: el lateral con vista no vuelve a la reserva", () => {
  const early = reduceCapture(opening, { type: "view", view: desktopView });
  assert.equal(capturePresentation(early, true), "docked");
  assert.equal(capturePresentation(reduceCapture(early, { type: "opened", notice: null }), true), "docked");
});

test("Chrome externo confirmado (estado headed o aviso de vista no disponible) sí usa la barra flotante", () => {
  const headed = reduceCapture(reduceCapture(opening, { type: "opened", notice: null }), { type: "view", view: view({ source: "headed", embedded: false }) });
  assert.equal(headed.sourceKnown, true);
  assert.equal(capturePresentation(headed, true), "floating");
  // Servidor sin puente: estado sin `source` es también una fuente conocida.
  assert.equal(capturePresentation(reduceCapture(opening, { type: "view", view: view() }), true), "floating");
  // El aviso de la respuesta ya confirma Chrome externo, sin esperar al estado.
  const noticed = reduceCapture(opening, { type: "opened", notice: "No hay vista integrada en este escritorio." as never });
  assert.equal(noticed.sourceKnown, true);
  assert.equal(capturePresentation(noticed, true), "floating");
});

test("errores, cierre y reabrir se muestran en la barra flotante; oculta no pinta nada", () => {
  const failed = reduceCapture(opening, { type: "openFailed", error: "No se pudo abrir.", code: null });
  assert.equal(capturePresentation(failed, true), "floating", "el error y «Abrir de nuevo» viven en la barra");
  assert.equal(failed.sourceKnown, false);
  const closed = reduceCapture(reduceCapture(opening, { type: "opened", notice: null }), { type: "closed" });
  assert.equal(capturePresentation(closed, true), "floating");
  const crashed = reduceCapture(reduceCapture(opening, { type: "view", view: desktopView }), { type: "view", view: { state: "crashed", url: null, blocked: null } as never });
  assert.equal(capturePresentation(crashed, true), "floating");
  assert.equal(crashed.sourceKnown, false);
  assert.equal(capturePresentation(reduceCapture(opening, { type: "hide" }), true), "none");
  assert.equal(capturePresentation(INITIAL_CAPTURE_STATE, true), "none");
});

test("reabrir tras cerrar vuelve a reservar el lateral: la fuente anterior no se arrastra", () => {
  const docked = reduceCapture(opening, { type: "view", view: desktopView });
  const closed = reduceCapture(docked, { type: "closed" });
  const again = reduceCapture(closed, { type: "opening" });
  assert.equal(again.sourceKnown, false);
  assert.equal(again.embedded, false);
  assert.equal(capturePresentation(again, true), "preparing");
});

test("copia de la apertura y de la retención del historial", () => {
  assert.equal(VIEW_OPENING_TEXT, "Abriendo el navegador…");
  assert.match(HISTORY_RETENTION_NOTE, /Recordar sesiones/);
  assert.doesNotMatch(HISTORY_RETENTION_NOTE, /se borra al cerrar/);
});

test("frame web vivo: con la vista en el lienzo no se pinta ni el lateral ni la barra flotante", async () => {
  const { capturePresentation } = await import("../../../../src/editor/features/capture/captureBarModel.ts");
  const open = { bar: "shown" as const, browser: "open" as const, embedded: true, sourceKnown: true };
  assert.equal(capturePresentation({ ...open, host: "canvas" }, true), "none");
  assert.equal(capturePresentation({ ...open, host: "panel" }, true), "docked");
});
