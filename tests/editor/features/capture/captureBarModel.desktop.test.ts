import assert from "node:assert/strict";
import { test } from "node:test";
import type { CaptureState } from "../../../../src/editor/state/capture.ts";
import { capturePickLabelOf } from "../../../../src/editor/services/captureClient.ts";
import {
  barKeyAction,
  BUSY_REASON,
  captureBlocker,
  DEVICE_OPTIONS,
  deviceTriggerName,
  DEVTOOLS_TEXT,
  EMBED_FIXED,
  embeddedBarLayout,
  embeddedBlocker,
  embeddedControls,
  embeddedOptionsTip,
  folderTip,
  HIDDEN_VIEW_RECT,
  navBlocker,
  navTip,
  NO_BACK_REASON,
  NO_FORWARD_REASON,
  PICKING_REASON,
  pickTip,
  rectsCross,
  regionLabel,
  regionOptions,
  slotWidthFor,
  VIEW_OVERLAY_SELECTOR,
  viewRectFor,
} from "../../../../src/editor/features/capture/captureBarModel.ts";

// Spec 066 · fase 4, F4-T7: modelo puro de la barra integrada y de la zona de la vista (sin Electron ni DOM).
// `state/capture.ts` se autorregistra en `window` al cargarse: el objetivo existe antes de importarlo.
const g = globalThis as unknown as { window?: unknown };
g.window ??= new EventTarget();
const { INITIAL_CAPTURE_STATE } = await import("../../../../src/editor/state/capture.ts");

const EMBED: CaptureState = { ...INITIAL_CAPTURE_STATE, bar: "shown", browser: "open", url: "brisa-cafe.com/menu", source: "desktop", embedded: true };
const CANARY = "CANARIO_PAGINA_v1st4";

test("disposición de la barra integrada: completa, iconos, menú y dos filas al estrecharse", () => {
  assert.equal(embeddedBarLayout(0), "full", "sin medir aún: completa (la medida llega en el primer fotograma)");
  assert.equal(embeddedBarLayout(1160), "full");
  assert.equal(embeddedBarLayout(1159), "icons");
  assert.equal(embeddedBarLayout(720), "icons");
  assert.equal(embeddedBarLayout(719), "menu");
  assert.equal(embeddedBarLayout(500), "menu");
  assert.equal(embeddedBarLayout(499), "stacked");
  assert.equal(embeddedBarLayout(320), "stacked");
});

test("prioridad al estrecharse: navegación, «Elegir elemento», «Capturar» y X nunca salen de la fila", () => {
  for (const layout of ["full", "icons", "menu", "stacked"] as const) {
    const c = embeddedControls(layout);
    for (const fixed of EMBED_FIXED) assert.ok(c.row.includes(fixed), `${layout}: falta ${fixed}`);
    // «Capturar» va siempre justo antes de la X (al final, donde no lo empuja nada).
    assert.deepEqual(c.row.slice(-2), ["capture", "close"], layout);
  }
  assert.deepEqual(embeddedControls("full"), {
    rows: 1,
    row: ["back", "forward", "reload", "address", "pick", "folder", "region", "delay", "device", "more", "capture", "close"],
    icons: false,
    folderName: true,
  });
  const icons = embeddedControls("icons");
  assert.equal(icons.icons, true);
  assert.equal(icons.folderName, false, "en iconos el nombre de la carpeta va solo en data-tip");
  // Por debajo de 720 px, región, retardo, dispositivo, carpeta y agrupar se recogen en un solo menú.
  for (const layout of ["menu", "stacked"] as const) {
    const c = embeddedControls(layout);
    for (const gone of ["folder", "region", "delay", "device", "more"] as const) assert.ok(!c.row.includes(gone), `${layout}: ${gone} debería estar en el menú`);
    assert.ok(c.row.includes("options"));
  }
  assert.equal(embeddedControls("menu").rows, 1);
  assert.equal(embeddedControls("stacked").rows, 2);
});

test("rectángulo de la vista: vacío (oculta) cuando una capa abierta cruza la zona", () => {
  const slot = { x: 240, y: 48, w: 600, h: 700 };
  assert.deepEqual(viewRectFor(slot, []), slot);
  // Un menú que cae dentro.
  assert.deepEqual(viewRectFor(slot, [{ x: 700, y: 100, w: 200, h: 160 }]), HIDDEN_VIEW_RECT);
  // La paleta o un diálogo que la cubre entera.
  assert.deepEqual(viewRectFor(slot, [{ x: 0, y: 0, w: 2000, h: 1200 }]), HIDDEN_VIEW_RECT);
  // Tocar el borde no cruza; una capa en el lienzo (a la derecha) no la oculta.
  assert.deepEqual(viewRectFor(slot, [{ x: 840, y: 48, w: 300, h: 40 }]), slot);
  assert.deepEqual(viewRectFor(slot, [{ x: 900, y: 800, w: 300, h: 40 }]), slot);
  // Capas cerradas (sin tamaño) no cuentan.
  assert.deepEqual(viewRectFor(slot, [{ x: 300, y: 100, w: 0, h: 0 }]), slot);
  // Zona sin tamaño (aún sin medir o plegada): oculta.
  assert.deepEqual(viewRectFor({ x: 0, y: 0, w: 0, h: 500 }, []), HIDDEN_VIEW_RECT);
  assert.deepEqual(viewRectFor(null, []), HIDDEN_VIEW_RECT);
  assert.equal(rectsCross({ x: 0, y: 0, w: 10, h: 10 }, { x: 9, y: 9, w: 5, h: 5 }), true);
  assert.equal(rectsCross({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 5, h: 5 }), false);
});

test("capas que ocultan la vista: diálogos, menús, la paleta y los avisos (no el aria-live de los avisos)", () => {
  for (const sel of ['[role="dialog"]', '[role="menu"]', '[aria-modal="true"]', "[data-jav-commands]", '[role="region"][aria-label="Avisos"] > :not([role="status"])']) {
    assert.ok(VIEW_OVERLAY_SELECTOR.split(", ").includes(sel), `falta ${sel}`);
  }
});

test("ancho de la zona: el recordado, sin dejar el lienzo por debajo de 320 px", () => {
  assert.equal(slotWidthFor(720, 0), 720, "sin medir: el recordado");
  assert.equal(slotWidthFor(720, 1600), 720);
  assert.equal(slotWidthFor(720, 860), 540);
  assert.equal(slotWidthFor(1400, 1000), 680);
  // Ventana muy estrecha: la zona conserva un mínimo usable.
  assert.equal(slotWidthFor(720, 400), 240);
});

test("dispositivos: «Escritorio · 1440», «Tablet · 768», «Móvil · 390»", () => {
  assert.deepEqual(DEVICE_OPTIONS.map((o) => o.label), ["Escritorio · 1440", "Tablet · 768", "Móvil · 390"]);
  assert.equal(deviceTriggerName("tablet"), "Dispositivo: Tablet · 768");
  assert.equal(embeddedOptionsTip("element", 3000, "mobile"), "Opciones de captura. Elemento · En 3 s · Móvil · 390");
});

test("región «Elemento» solo con algo elegido en la vista integrada", () => {
  assert.deepEqual(regionOptions(EMBED).map((o) => o.value), ["viewport", "page"]);
  assert.deepEqual(regionOptions({ ...EMBED, picked: "section · 1200×640" }).map((o) => o.value), ["viewport", "page", "element"]);
  assert.deepEqual(regionOptions({ ...EMBED, embedded: false, picked: "div · 1×1" }).map((o) => o.value), ["viewport", "page"]);
  assert.equal(regionLabel("element"), "Elemento");
});

test("navegación: motivos de Atrás/Adelante/Recargar y tooltip con el motivo tras un punto", () => {
  const s = { ...EMBED, canBack: true, canForward: false };
  assert.equal(navBlocker("back", s), null);
  assert.equal(navBlocker("forward", s), NO_FORWARD_REASON);
  assert.equal(navBlocker("back", { ...s, canBack: false }), NO_BACK_REASON);
  assert.equal(navBlocker("reload", s), null);
  assert.equal(navBlocker("reload", { ...s, navigating: true }), "Cargando la página…");
  assert.equal(navBlocker("reload", { ...s, phase: "running" }), BUSY_REASON);
  assert.equal(navTip("Adelante", NO_FORWARD_REASON), "Adelante. No hay página siguiente");
  assert.equal(navTip("Atrás", null), "Atrás");
});

test("«Capturar» con DevTools abiertas o eligiendo: bloqueado con el motivo; sin vista integrada no cambia", () => {
  assert.equal(embeddedBlocker({ ...EMBED, devtools: true }), DEVTOOLS_TEXT);
  assert.equal(DEVTOOLS_TEXT, "Cierra las herramientas de desarrollo para capturar.");
  assert.equal(embeddedBlocker({ ...EMBED, picking: true }), PICKING_REASON);
  assert.equal(embeddedBlocker(EMBED), null);
  assert.equal(embeddedBlocker({ ...INITIAL_CAPTURE_STATE, devtools: true }), null);
  // El motivo común sigue mandando primero (sin conexión, en curso…).
  assert.equal(captureBlocker(EMBED, { connected: true, hasDoc: true }) ?? embeddedBlocker({ ...EMBED, devtools: true }), DEVTOOLS_TEXT);
});

test("«Elegir elemento»: tooltip según el estado; la etiqueta elegida nunca lleva texto de la página", () => {
  assert.equal(pickTip(EMBED), "Elegir elemento");
  assert.equal(pickTip({ ...EMBED, picking: true }), "Elegir elemento. Pulsa un elemento en la vista. Esc cancela");
  assert.equal(pickTip({ ...EMBED, picked: "section · 1200×640" }), "Elegir elemento. Elegido: section · 1200×640");
  assert.equal(pickTip({ ...EMBED, phase: "running" }), `Elegir elemento. ${BUSY_REASON}`);
  // Canario: una etiqueta con id, clase o texto no pasa el cliente, así que nunca llega a un tooltip.
  for (const bad of [`div#${CANARY} · 10×10`, `div.${CANARY} · 10×10`, `div · 10×10 ${CANARY}`]) assert.equal(capturePickLabelOf(bad), null);
  const label = capturePickLabelOf("div · 10×10");
  assert.equal(label, "div · 10×10");
  assert.ok(!pickTip({ ...EMBED, picked: label }).includes(CANARY));
});

test("«Abrir carpeta…»: el nombre completo en el tooltip", () => {
  assert.equal(folderTip(null), "Abrir carpeta…");
  assert.equal(folderTip("landing-local"), "Abrir carpeta… Abierta: landing-local");
});

test("teclas: Enter en «Dirección» navega; Esc sube un nivel (la barra llama a escapeCapture)", () => {
  assert.equal(barKeyAction("Enter", { role: null, tag: "INPUT", address: true }), "navigate");
  assert.equal(barKeyAction("Escape", { role: null, tag: "INPUT", address: true }), "close");
  // Fuera del campo, Enter sigue capturando como en la fase 2.
  assert.equal(barKeyAction("Enter", { role: "group", tag: "DIV" }), "capture");
  assert.equal(barKeyAction("Enter", { role: null, tag: "BUTTON", address: false }), null);
});
