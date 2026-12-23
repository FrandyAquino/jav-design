import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CANVAS_LATCH,
  LATCH_MS,
  normalizeDelta,
  OWN_WHEEL_ATTR,
  wheelBelongsToChrome,
  wheelPlan,
  type Scroller,
  type WheelInput,
} from "../../../../src/editor/features/canvas/wheelModel.ts";

const list = (o: Partial<Scroller> = {}): Scroller => ({ id: "lista", axis: "y", left: 0, top: 0, maxLeft: 0, maxTop: 500, ...o });
const carrusel = (o: Partial<Scroller> = {}): Scroller => ({ id: "carrusel", axis: "x", left: 0, top: 0, maxLeft: 300, maxTop: 0, ...o });

const input = (o: Partial<WheelInput> = {}): WheelInput => ({
  mode: "interact",
  zoomKey: false,
  alt: false,
  shift: false,
  dx: 0,
  dy: 40,
  zoom: 1,
  chain: [list()],
  latch: null,
  now: 1000,
  ...o,
});

test("regla 1: ⌘/Ctrl hace zoom en cualquier modo, también sobre un frame con scroll", () => {
  for (const mode of ["design", "interact"] as const) {
    const r = wheelPlan(input({ mode, zoomKey: true, alt: true, latch: { id: "lista", at: 990 } }));
    assert.deepEqual(r, { plan: { kind: "zoom" }, latch: null });
  }
});

test("regla 2: en diseño sin ⌥ la rueda es pan; con ⌥, scroll", () => {
  assert.deepEqual(wheelPlan(input({ mode: "design", dx: 3, dy: 40 })), { plan: { kind: "pan", dx: 3, dy: 40 }, latch: null });
  const r = wheelPlan(input({ mode: "design", alt: true }));
  assert.deepEqual(r.plan, { kind: "scroll", id: "lista", left: 0, top: 40 });
  assert.deepEqual(r.latch, { id: "lista", at: 1000 });
});

test("regla 3: dentro de LATCH_MS el gesto sigue en el frame enganchado aunque haya otro más interno", () => {
  const chain = [list({ id: "interna", top: 0 }), list({ top: 100 })];
  const r = wheelPlan(input({ chain, latch: { id: "lista", at: 1000 - LATCH_MS + 1 } }));
  assert.deepEqual(r.plan, { kind: "scroll", id: "lista", left: 0, top: 140 });
  assert.deepEqual(r.latch, { id: "lista", at: 1000 }, "el enganche se renueva");
});

test("regla 3: fuera de LATCH_MS es un gesto nuevo", () => {
  const chain = [list({ id: "interna" }), list({ top: 100 })];
  const r = wheelPlan(input({ chain, latch: { id: "lista", at: 1000 - LATCH_MS } }));
  assert.equal(r.plan.kind === "scroll" && r.plan.id, "interna");
});

test("regla 3: enganche a un frame que ya no está en la cadena → gesto nuevo", () => {
  const r = wheelPlan(input({ latch: { id: "otro", at: 990 } }));
  assert.deepEqual(r.plan, { kind: "scroll", id: "lista", left: 0, top: 40 });
});

test("regla 3: enganchado y en el borde → none, sin pasar al lienzo; renueva el enganche", () => {
  const r = wheelPlan(input({ chain: [list({ top: 500 })], latch: { id: "lista", at: 950 } }));
  assert.deepEqual(r, { plan: { kind: "none" }, latch: { id: "lista", at: 1000 } });
  // La inercia sigue llegando: sigue sin pan mientras no haya un hueco ≥ LATCH_MS.
  const r2 = wheelPlan(input({ chain: [list({ top: 500 })], latch: r.latch, now: 1100 }));
  assert.deepEqual(r2.plan, { kind: "none" });
});

test("regla 4: en el borde al empezar → siguiente de la cadena o pan", () => {
  const chain = [list({ id: "interna", top: 500 }), list({ top: 10 })];
  assert.deepEqual(wheelPlan(input({ chain })).plan, { kind: "scroll", id: "lista", left: 0, top: 50 });
  const r = wheelPlan(input({ chain: [list({ top: 500 })], dx: 2 }));
  assert.deepEqual(r, { plan: { kind: "pan", dx: 2, dy: 40 }, latch: { id: CANVAS_LATCH, at: 1000 } });
  // Hacia arriba desde el principio, igual.
  assert.equal(wheelPlan(input({ dy: -40 })).plan.kind, "pan");
});

test("regla 4: un gesto que empezó como pan sigue siendo pan aunque un frame quede bajo el puntero", () => {
  const first = wheelPlan(input({ chain: [] }));
  assert.equal(first.plan.kind, "pan");
  const next = wheelPlan(input({ latch: first.latch, now: 1050 }));
  assert.deepEqual(next.plan, { kind: "pan", dx: 0, dy: 40 });
  const later = wheelPlan(input({ latch: next.latch, now: 1050 + LATCH_MS }));
  assert.equal(later.plan.kind, "scroll");
});

test("regla 4: eje no permitido → el carrusel deja pasar la rueda vertical a la lista", () => {
  const chain = [carrusel(), list()];
  assert.deepEqual(wheelPlan(input({ chain, dy: 40 })).plan, { kind: "scroll", id: "lista", left: 0, top: 40 });
  assert.deepEqual(wheelPlan(input({ chain, dx: 30, dy: 0 })).plan, { kind: "scroll", id: "carrusel", left: 30, top: 0 });
  // Solo eje x y rueda vertical, sin nada más: pan.
  assert.equal(wheelPlan(input({ chain: [carrusel()], dy: 40 })).plan.kind, "pan");
  // Un eje no permitido no se toca aunque haya delta en él.
  assert.deepEqual(wheelPlan(input({ chain: [carrusel({ top: 7 })], dx: 30, dy: 40 })).plan, { kind: "scroll", id: "carrusel", left: 30, top: 7 });
});

test("regla 4: both mueve los dos ejes", () => {
  const s: Scroller = { id: "mapa", axis: "both", left: 10, top: 10, maxLeft: 100, maxTop: 100 };
  assert.deepEqual(wheelPlan(input({ chain: [s], dx: 20, dy: -5 })).plan, { kind: "scroll", id: "mapa", left: 30, top: 5 });
});

test("regla 5: delta ÷ zoom, redondeado a 2 decimales y recortado a [0, max]", () => {
  assert.deepEqual(wheelPlan(input({ zoom: 2 })).plan, { kind: "scroll", id: "lista", left: 0, top: 20 });
  assert.deepEqual(wheelPlan(input({ zoom: 3, dy: 10 })).plan, { kind: "scroll", id: "lista", left: 0, top: 3.33 });
  assert.deepEqual(wheelPlan(input({ zoom: 0.5, chain: [list({ top: 480 })] })).plan, { kind: "scroll", id: "lista", left: 0, top: 500 });
  assert.deepEqual(wheelPlan(input({ dy: -100, chain: [list({ top: 30 })] })).plan, { kind: "scroll", id: "lista", left: 0, top: 0 });
});

test("regla 5: normalizeDelta: píxeles, líneas × 16 y páginas × 800", () => {
  assert.deepEqual(normalizeDelta({ deltaX: 3, deltaY: 7, deltaMode: 0 }, false), { dx: 3, dy: 7 });
  assert.deepEqual(normalizeDelta({ deltaX: 1, deltaY: 3, deltaMode: 1 }, false), { dx: 16, dy: 48 });
  assert.deepEqual(normalizeDelta({ deltaX: 0, deltaY: 1, deltaMode: 2 }, false), { dx: 0, dy: 800 });
});

test("regla 5: Mayús sin deltaX convierte deltaY en horizontal; con deltaX no toca nada", () => {
  assert.deepEqual(normalizeDelta({ deltaX: 0, deltaY: 3, deltaMode: 1 }, true), { dx: 48, dy: 0 });
  assert.deepEqual(normalizeDelta({ deltaX: 5, deltaY: 2, deltaMode: 0 }, true), { dx: 5, dy: 2 });
  assert.deepEqual(normalizeDelta({ deltaX: 0, deltaY: 3, deltaMode: 0 }, false), { dx: 0, dy: 3 });
});

// Nodo falso: `closest` responde según los atributos de su cadena de padres.
const node = (attrs: string[], parent: { closest(sel: string): unknown } | null = null) => ({
  closest: (sel: string): unknown => (attrs.some((a) => sel === `[${a}]`) ? {} : (parent?.closest(sel) ?? null)),
});

test("rueda sobre una lista del chrome (Vista general): la desplaza el navegador, salvo ⌘/Ctrl que sigue siendo zoom del lienzo", () => {
  const item = node([], node([OWN_WHEEL_ATTR], node(["data-jav-ignore"])));
  assert.equal(wheelBelongsToChrome(item, false), true);
  assert.equal(wheelBelongsToChrome(item, true), false);
  // Minimapa, reglas y zoom solo llevan data-jav-ignore: la rueda sigue moviendo la cámara.
  assert.equal(wheelBelongsToChrome(node([], node(["data-jav-ignore"])), false), false);
});
