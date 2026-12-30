import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { INK_LIMITS } from "../../../src/editor/lib/presentInk.ts";
import { timerElapsed } from "../../../src/editor/lib/presentTimer.ts";
import {
  createPresentSession,
  type SessionDeps,
  type SessionHostState,
} from "../../../src/editor/state/presentationSession.ts";

const frame = (id: string, x: number, name = id) => ({ id, type: "frame", name, x, y: 0, width: 1000, height: 500 });
const makeDoc = (n: number): JavDocument =>
  ({ version: 2, pages: [{ id: "p", name: "P", children: Array.from({ length: n }, (_, i) => frame(`s${i}`, i * 1200, `Slide ${i}`)) }] }) as unknown as JavDocument;

function setup(opts: { slides?: number; reduced?: boolean; blocked?: boolean } = {}) {
  let now = 1_000_000;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const frames = new Map<number, () => void>();
  let host: SessionHostState = { doc: makeDoc(opts.slides ?? 3), docId: "d1", presenting: { pageId: "p", index: 0 } };
  const hostListeners = new Set<() => void>();
  const setHost = (patch: Partial<SessionHostState>) => {
    host = { ...host, ...patch };
    for (const fn of [...hostListeners]) fn();
  };
  const audience = { opened: 0, closed: 0, gone: null as null | (() => void) };
  let fullscreen = 0;
  const deps: SessionDeps = {
    now: () => now,
    setTimeout: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (h) => void timers.delete(h as number),
    requestFrame: (fn) => {
      const id = nextId++;
      frames.set(id, fn);
      return id;
    },
    cancelFrame: (h) => void frames.delete(h as number),
    reducedMotion: () => opts.reduced === true,
    host: {
      snapshot: () => host,
      setPresenting: (presenting) => setHost({ presenting }),
      subscribe: (fn) => {
        hostListeners.add(fn);
        return () => hostListeners.delete(fn);
      },
    },
    audience: {
      open: () => {
        audience.opened++;
        if (opts.blocked) return null;
        return {
          onClosed: (fn) => {
            audience.gone = fn;
            return () => {
              audience.gone = null;
            };
          },
        };
      },
      close: () => void audience.closed++,
    },
    toggleFullscreen: () => void fullscreen++,
  };
  const s = createPresentSession(deps);
  /** Avanza el reloj disparando los temporizadores vencidos en orden. */
  const advance = (ms: number) => {
    const target = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      now = Math.max(now, due[1].at);
      timers.delete(due[0]);
      due[1].fn();
    }
    now = target;
  };
  /** Un fotograma (16 ms). */
  const tick = (ms = 16) => {
    now += ms;
    const pending = [...frames.entries()];
    frames.clear();
    for (const [, fn] of pending) fn();
  };
  return { s, advance, tick, setHost, host: () => host, audience, timers, frames, fullscreen: () => fullscreen, setNow: (n: number) => (now = n) };
}

const index = (t: ReturnType<typeof setup>) => t.host().presenting?.index;

test("begin: estado inicial por modo y vista; sin begin los comandos no hacen nada", () => {
  const t = setup();
  t.s.run({ kind: "nav", action: "next" });
  assert.equal(index(t), 0);
  t.s.begin({ mode: "tour", presenterView: false });
  const st = t.s.get();
  assert.equal(st.mode, "tour");
  assert.equal(st.view, "audience");
  assert.equal(st.audience, "none");
  assert.equal(st.camera, null);
  assert.equal(st.timer.startedAt !== null, true);
  assert.equal(t.audience.opened, 0);
});

test("begin con vista del presentador abre la ventana; bloqueada → estado «blocked»", () => {
  const t = setup();
  t.s.begin({ mode: "slides", presenterView: true });
  assert.equal(t.s.get().view, "presenter");
  assert.equal(t.s.get().audience, "open");
  const b = setup({ blocked: true });
  b.s.begin({ mode: "slides", presenterView: true });
  assert.equal(b.s.get().audience, "blocked");
  assert.equal(b.s.get().view, "presenter");
});

test("begin con `opened`: usa la ventana abierta en el gesto y no abre otra; null → «blocked»; ya cerrada → «closed»", () => {
  const t = setup();
  let gone: (() => void) | null = null;
  t.s.begin({ mode: "slides", presenterView: true, opened: { onClosed: (fn) => ((gone = fn), () => {}) } });
  assert.equal(t.audience.opened, 0);
  assert.equal(t.s.get().audience, "open");
  gone!();
  assert.equal(t.s.get().audience, "closed");

  const b = setup();
  b.s.begin({ mode: "slides", presenterView: true, opened: null });
  assert.equal(b.audience.opened, 0);
  assert.equal(b.s.get().audience, "blocked");

  // La persona la cerró antes de que la sesión cargara: el servicio avisa al suscribirse.
  const c = setup();
  c.s.begin({ mode: "slides", presenterView: true, opened: { onClosed: (fn) => (fn(), () => {}) } });
  assert.equal(c.s.get().audience, "closed");
});

test("ventana cerrada por la persona → «closed»; reintentar la reabre; presentHere pasa a esta ventana", () => {
  const t = setup();
  t.s.begin({ mode: "slides", presenterView: true });
  t.audience.gone?.();
  assert.equal(t.s.get().audience, "closed");
  t.s.retryAudience();
  assert.equal(t.s.get().audience, "open");
  assert.equal(t.audience.opened, 2);
  t.s.presentHere();
  assert.equal(t.s.get().audience, "none");
  assert.equal(t.s.get().view, "audience");
  assert.equal(t.audience.closed, 1);
});

test("navegar: acotado sin dar la vuelta, anuncia y reinicia la cámara", () => {
  const t = setup();
  t.s.begin({ mode: "slides", presenterView: false });
  t.s.run({ kind: "nav", action: "next" });
  assert.equal(index(t), 1);
  assert.equal(t.s.get().announce, "Diapositiva 2 de 3: Slide 1");
  t.s.run({ kind: "nav", action: "last" });
  t.s.run({ kind: "nav", action: "next" });
  assert.equal(index(t), 2);
  t.s.run({ kind: "nav", action: "first" });
  assert.equal(index(t), 0);
  t.s.run({ kind: "nav", action: "prev" });
  assert.equal(index(t), 0);
});

test("ir a: dígitos caducan a los 2 s, máximo 3 dígitos, fuera de rango avisa", () => {
  const t = setup({ slides: 12 });
  t.s.begin({ mode: "slides", presenterView: false });
  t.s.run({ kind: "digit", digit: "1" });
  t.s.run({ kind: "digit", digit: "2" });
  assert.equal(t.s.get().goto, "12");
  t.advance(1900);
  assert.equal(t.s.get().goto, "12");
  t.s.run({ kind: "digit", digit: "0" }); // reinicia el plazo
  t.advance(1900);
  assert.equal(t.s.get().goto, "120");
  t.s.run({ kind: "digit", digit: "5" }); // tope de 3
  assert.equal(t.s.get().goto, "120");
  t.advance(200);
  assert.equal(t.s.get().goto, "");
  t.s.run({ kind: "digit", digit: "4" });
  t.s.run({ kind: "digit", digit: "0" });
  t.s.run({ kind: "goto" });
  assert.equal(t.s.get().announce, "No hay diapositiva 40");
  assert.equal(t.s.get().goto, "");
  assert.equal(index(t), 0);
  t.s.run({ kind: "digit", digit: "7" });
  t.s.run({ kind: "goto" });
  assert.equal(index(t), 6);
});

test("Esc sube un nivel: ayuda › número › herramienta › zoom › terminar", () => {
  const t = setup({ reduced: true });
  t.s.begin({ mode: "slides", presenterView: false });
  t.s.run({ kind: "help" });
  t.s.run({ kind: "digit", digit: "3" });
  t.s.run({ kind: "tool", tool: "draw" });
  t.s.run({ kind: "zoom", dir: "in" });
  assert.notEqual(t.s.get().camera, null);
  t.s.run({ kind: "escape" });
  assert.equal(t.s.get().help, false);
  assert.equal(t.s.get().goto, "3");
  t.s.run({ kind: "escape" });
  assert.equal(t.s.get().goto, "");
  assert.equal(t.s.get().tool, "draw");
  t.s.run({ kind: "escape" });
  assert.equal(t.s.get().tool, "none");
  assert.notEqual(t.s.get().camera, null);
  t.s.run({ kind: "escape" });
  assert.equal(t.s.get().camera, null);
  assert.notEqual(t.host().presenting, null);
  t.s.run({ kind: "escape" });
  assert.equal(t.host().presenting, null);
  assert.equal(t.audience.closed, 1);
  assert.equal(t.s.get().ink.length, 0);
});

test("herramientas: excluyentes, se apagan al repetir y anuncian", () => {
  const t = setup();
  t.s.begin({ mode: "slides", presenterView: false });
  t.s.run({ kind: "tool", tool: "laser" });
  assert.equal(t.s.get().announce, "Láser activado");
  t.s.run({ kind: "tool", tool: "draw" });
  assert.equal(t.s.get().tool, "draw");
  assert.equal(t.s.get().announce, "Dibujar activado. E borra los dibujos de esta diapositiva.");
  t.s.run({ kind: "tool", tool: "draw" });
  assert.equal(t.s.get().tool, "none");
  assert.equal(t.s.get().announce, "Herramienta desactivada");
  t.s.run({ kind: "tool", tool: "spotlight" });
  assert.equal(t.s.get().announce, "Foco activado");
});

test("tinta: por diapositiva, vuelve al regresar, E solo borra la actual, nada sin Dibujar", () => {
  const t = setup();
  t.s.begin({ mode: "slides", presenterView: false });
  t.s.beginStroke({ x: 1, y: 1 }, 4);
  assert.equal(t.s.get().ink.length, 0);
  t.s.run({ kind: "tool", tool: "draw" });
  t.s.beginStroke({ x: 1, y: 1 }, 4);
  t.s.extendStroke({ x: 10, y: 10 }, 2);
  t.s.extendStroke({ x: 10.5, y: 10 }, 2); // demasiado cerca
  t.s.endStroke();
  t.s.extendStroke({ x: 50, y: 50 }, 2); // sin trazo en curso
  assert.deepEqual(t.s.get().ink[0]!.points, [1, 1, 10, 10]);
  assert.equal(t.s.get().ink[0]!.slideId, "s0");
  t.s.run({ kind: "nav", action: "next" });
  t.s.beginStroke({ x: 5, y: 5 }, 4);
  t.s.endStroke();
  assert.equal(t.s.get().ink.length, 2);
  t.s.run({ kind: "clearInk" });
  assert.deepEqual(t.s.get().ink.map((s) => s.slideId), ["s0"]);
  assert.equal(t.s.get().announce, "Dibujos borrados");
});

test("tinta: tope de trazos por diapositiva y de puntos por trazo avisan", () => {
  const t = setup();
  t.s.begin({ mode: "slides", presenterView: false });
  t.s.run({ kind: "tool", tool: "draw" });
  for (let i = 0; i < INK_LIMITS.strokesPerSlide; i++) {
    t.s.beginStroke({ x: i, y: 0 }, 4);
    t.s.endStroke();
  }
  t.s.beginStroke({ x: 0, y: 0 }, 4);
  assert.equal(t.s.get().ink.length, INK_LIMITS.strokesPerSlide);
  assert.equal(t.s.get().announce, "Límite de dibujo en esta diapositiva: borra con E para seguir");
  t.s.run({ kind: "clearInk" });
  t.s.beginStroke({ x: 0, y: 0 }, 4);
  for (let i = 1; i < INK_LIMITS.pointsPerStroke + 10; i++) t.s.extendStroke({ x: i, y: i }, 0.5);
  assert.equal(t.s.get().ink[0]!.points.length / 2, INK_LIMITS.pointsPerStroke);
  assert.equal(t.s.get().announce, "Límite de dibujo en esta diapositiva: borra con E para seguir");
});

test("tinta de diapositivas borradas del documento se descarta", () => {
  const t = setup();
  t.s.begin({ mode: "slides", presenterView: false });
  t.s.run({ kind: "tool", tool: "draw" });
  t.s.run({ kind: "nav", action: "next" });
  t.s.beginStroke({ x: 1, y: 1 }, 4);
  t.s.endStroke();
  t.setHost({ doc: makeDoc(1), presenting: { pageId: "p", index: 1 } }); // s1 ya no existe: índice acotado
  assert.equal(index(t), 0);
  assert.equal(t.s.get().ink.length, 0);
});

test("láser: estela con movimiento normal, sin estela reducido; se apaga a los 2 s quieto y al salir", () => {
  const t = setup();
  t.s.begin({ mode: "slides", presenterView: false });
  t.s.run({ kind: "tool", tool: "laser" });
  t.s.setPointer({ x: 1, y: 1 });
  t.advance(50);
  t.s.setPointer({ x: 2, y: 2 });
  assert.equal(t.s.get().laser.length, 2);
  t.advance(400);
  assert.equal(t.s.get().laser.length, 1);
  t.advance(1700);
  assert.equal(t.s.get().laser.length, 0);
  t.s.setPointer({ x: 3, y: 3 });
  assert.equal(t.s.get().laser.length, 1);
  t.s.setPointer(null);
  assert.equal(t.s.get().laser.length, 0);
  assert.equal(t.s.get().pointer, null);
  assert.equal(t.timers.size > 0, true); // solo queda el temporizador
  const r = setup({ reduced: true });
  r.s.begin({ mode: "slides", presenterView: false });
  r.s.run({ kind: "tool", tool: "laser" });
  r.s.setPointer({ x: 1, y: 1 });
  r.s.setPointer({ x: 2, y: 2 });
  assert.equal(r.s.get().laser.length, 1);
});

test("zoom: teclado anima, rueda no; encajar vuelve a null; paneo solo con zoom", () => {
  const t = setup();
  t.s.begin({ mode: "slides", presenterView: false });
  t.s.panBy({ x: 10, y: 0 });
  assert.equal(t.s.get().camera, null);
  t.s.run({ kind: "zoom", dir: "in" });
  assert.equal(t.s.get().announce, "Zoom 125 %");
  assert.equal(t.frames.size, 1);
  for (let i = 0; i < 20; i++) t.tick();
  const cam = t.s.get().camera!;
  assert.ok(Math.abs(cam.w - 800) < 1e-6);
  const before = cam.x;
  t.s.panBy({ x: 50, y: 0 });
  assert.equal(t.s.get().camera!.x, before + 50);
  t.s.zoomAtPointer({ x: 500, y: 250 }, 2);
  assert.ok(Math.abs(t.s.get().camera!.w - 400) < 1e-6);
  assert.equal(t.frames.size, 0);
  t.s.run({ kind: "fit" });
  for (let i = 0; i < 30; i++) t.tick();
  assert.equal(t.s.get().camera, null);
  assert.equal(t.s.get().announce, "Vista completa");
  // no baja de 1×
  t.s.run({ kind: "zoom", dir: "out" });
  for (let i = 0; i < 20; i++) t.tick();
  assert.equal(t.s.get().camera, null);
});

test("zoom con movimiento reducido salta sin fotogramas", () => {
  const t = setup({ reduced: true });
  t.s.begin({ mode: "slides", presenterView: false });
  t.s.run({ kind: "zoom", dir: "in" });
  assert.equal(t.frames.size, 0);
  assert.notEqual(t.s.get().camera, null);
});

test("tour: avanzar viaja 450 ms y acaba encajado; reducido salta; navegar a mitad parte del punto actual", () => {
  const t = setup();
  t.s.begin({ mode: "tour", presenterView: false });
  t.s.run({ kind: "nav", action: "next" });
  assert.equal(t.frames.size, 1);
  const start = t.s.get().camera!;
  assert.ok(Math.abs(start.x - (-60)) < 1e-6); // tourRect de s0: 6 % de 1000
  t.tick(225);
  const mid = t.s.get().camera!;
  assert.ok(mid.x > start.x && mid.x < 1200 - 60);
  t.s.run({ kind: "nav", action: "next" }); // interrumpe: parte del punto actual
  t.tick(16);
  assert.ok(t.s.get().camera!.x >= mid.x - 1);
  for (let i = 0; i < 60; i++) t.tick(16);
  assert.equal(t.s.get().camera, null);
  const r = setup({ reduced: true });
  r.s.begin({ mode: "tour", presenterView: false });
  r.s.run({ kind: "nav", action: "next" });
  assert.equal(r.s.get().camera, null);
  assert.equal(r.frames.size, 0);
});

test("modo: T alterna, anuncia y vuelve a encajar", () => {
  const t = setup({ reduced: true });
  t.s.begin({ mode: "slides", presenterView: false });
  t.s.run({ kind: "toggleMode" });
  assert.equal(t.s.get().mode, "tour");
  assert.equal(t.s.get().announce, "Tour por el lienzo");
  t.s.run({ kind: "toggleMode" });
  assert.equal(t.s.get().mode, "slides");
  assert.equal(t.s.get().announce, "Diapositivas");
});

test("vista: V alterna presentador / esta ventana; al pasar a esta ventana cierra la del público", () => {
  const t = setup();
  t.s.begin({ mode: "slides", presenterView: true });
  t.s.run({ kind: "toggleView" });
  assert.equal(t.s.get().view, "audience");
  assert.equal(t.s.get().audience, "none");
  assert.equal(t.audience.closed, 1);
  assert.equal(t.s.get().announce, "Diapositiva en esta ventana");
  t.s.run({ kind: "toggleView" });
  assert.equal(t.s.get().view, "presenter");
  assert.equal(t.s.get().announce, "Vista del presentador");
});

test("temporizador: cuenta, P pausa y reanuda, reinicia; ticks por segundo sin setInterval", () => {
  const t = setup();
  t.s.begin({ mode: "slides", presenterView: false });
  const at = () => timerElapsed(t.s.get().timer, t.s.get().now);
  t.advance(3000);
  assert.equal(at(), 3000);
  t.s.run({ kind: "toggleTimer" });
  assert.equal(t.s.get().announce, "Temporizador en pausa");
  t.advance(5000);
  assert.equal(at(), 3000);
  t.s.run({ kind: "toggleTimer" });
  assert.equal(t.s.get().announce, "Temporizador en marcha");
  t.advance(2000);
  assert.equal(at(), 5000);
  t.s.resetTimer();
  assert.equal(at(), 0);
  t.advance(1000);
  assert.equal(at(), 1000);
  assert.equal([...t.timers.values()].length, 1); // un único temporizador vivo
});

test("pantalla completa no termina; F delega; ? alterna la ayuda", () => {
  const t = setup();
  t.s.begin({ mode: "slides", presenterView: false });
  t.s.run({ kind: "fullscreen" });
  assert.equal(t.fullscreen(), 1);
  assert.notEqual(t.host().presenting, null);
  t.s.run({ kind: "help" });
  assert.equal(t.s.get().help, true);
  t.s.run({ kind: "help" });
  assert.equal(t.s.get().help, false);
});

test("limpieza: terminar, quitar la presentación, cambiar de documento o quedarse sin diapositivas", () => {
  for (const cause of ["escape", "external", "doc", "empty"] as const) {
    const t = setup({ reduced: true });
    t.s.begin({ mode: "slides", presenterView: true });
    t.s.run({ kind: "tool", tool: "laser" });
    t.s.setPointer({ x: 1, y: 1 });
    t.s.run({ kind: "digit", digit: "2" });
    if (cause === "escape") {
      t.s.run({ kind: "escape" });
      t.s.run({ kind: "escape" });
      t.s.run({ kind: "escape" });
    } else if (cause === "external") t.setHost({ presenting: null });
    else if (cause === "doc") t.setHost({ docId: "d2" });
    else t.setHost({ doc: makeDoc(0) });
    assert.equal(t.host().presenting, null, cause);
    assert.equal(t.timers.size, 0, `${cause}: sin temporizadores`);
    assert.equal(t.frames.size, 0, `${cause}: sin fotogramas`);
    assert.equal(t.audience.closed, 1, `${cause}: ventana cerrada`);
    assert.equal(t.audience.gone, null, `${cause}: sin escucha`);
    assert.equal(t.s.get().tool, "none");
    assert.equal(t.s.get().timer.startedAt, null);
    t.s.run({ kind: "nav", action: "next" });
    assert.equal(t.s.get().announce, "");
  }
});

test("suscripciones: notifica a los suscriptores y se da de baja", () => {
  const t = setup();
  let n = 0;
  const off = t.s.subscribe(() => n++);
  t.s.begin({ mode: "slides", presenterView: false });
  const after = n;
  assert.ok(after > 0);
  off();
  t.s.run({ kind: "help" });
  assert.equal(n, after);
});

test("un begin nuevo termina el anterior sin dejar temporizadores", () => {
  const t = setup();
  t.s.begin({ mode: "slides", presenterView: true });
  t.s.begin({ mode: "tour", presenterView: false });
  assert.equal(t.s.get().mode, "tour");
  assert.equal(t.timers.size, 1);
  assert.equal(t.audience.closed, 1);
});

test("transiciones: reloj común, interrupción desde el destino anterior y limpieza sin mutaciones", () => {
  const t = setup();
  const doc = t.host().doc!;
  for (const n of doc.pages[0]!.children) n.slideTransition = { kind: "smart", durationMs: 400 };
  const before = JSON.stringify(doc);
  t.s.begin({ mode: "slides", presenterView: true });
  t.s.run({ kind: "nav", action: "next" });
  assert.equal(t.s.get().transition?.from.id, "s0");
  t.tick(200);
  assert.equal(t.s.get().transition?.progress, .5);
  t.s.run({ kind: "nav", action: "next" });
  assert.equal(t.s.get().transition?.from.id, "s1");
  assert.equal(t.s.get().transition?.to.id, "s2");
  assert.equal(t.frames.size, 1);
  t.tick(400);
  assert.equal(t.s.get().transition, null);
  t.s.run({ kind: "nav", action: "prev" });
  t.setHost({ docId: "otro" });
  assert.equal(t.s.get().transition, null);
  assert.equal(t.frames.size, 0);
  assert.equal(JSON.stringify(doc), before);
});

test("transiciones: un aviso del store sin cambio de diapositiva conserva el reloj", () => {
  const t = setup();
  t.host().doc!.pages[0]!.children[1]!.slideTransition = { kind: "smart", durationMs: 400 };
  t.s.begin({ mode: "slides", presenterView: false });
  t.s.run({ kind: "nav", action: "next" });
  t.tick(100);
  t.setHost({});
  assert.equal(t.s.get().transition?.progress, .25);
  t.tick(100);
  assert.equal(t.s.get().transition?.progress, .5);
  const doc = structuredClone(t.host().doc!);
  doc.pages[0]!.children[1]!.fill = "#ffffff";
  t.setHost({ doc });
  assert.equal(t.s.get().transition, null);
  assert.equal(t.frames.size, 0);
});

test("transiciones: reduced motion, tour, none y fin cancelan el trabajo pendiente", () => {
  const reduced = setup({ reduced: true });
  reduced.s.begin({ mode: "slides", presenterView: false });
  reduced.s.run({ kind: "nav", action: "next" });
  assert.equal(reduced.s.get().transition, null);
  assert.equal(reduced.frames.size, 0);
  const t = setup();
  t.host().doc!.pages[0]!.children[1]!.slideTransition = { kind: "none", durationMs: 400 };
  t.s.begin({ mode: "slides", presenterView: false });
  t.s.run({ kind: "nav", action: "next" });
  assert.equal(t.s.get().transition, null);
  t.s.run({ kind: "nav", action: "next" });
  assert.equal(t.s.get().transition?.legacy, true);
  t.s.run({ kind: "toggleMode" });
  assert.equal(t.s.get().transition, null);
  t.s.run({ kind: "nav", action: "prev" });
  assert.equal(t.s.get().transition, null);
  assert.ok(t.s.get().camera);
  t.s.end();
  assert.equal(t.frames.size, 0);
});

test("pantalla completa de un frame alto: ↓ y espacio desplazan hasta el final y luego cambian; A alterna 100 % y cada frame empieza arriba", () => {
  const t = setup();
  t.s.begin({ mode: "slides", presenterView: false });
  // Sin métricas (el frame cabe), ↓ cambia de diapositiva como siempre.
  t.s.run({ kind: "nav", action: "next", step: "line" });
  assert.equal(index(t), 1);
  t.s.run({ kind: "nav", action: "prev", step: "line" });
  assert.equal(index(t), 0);
  // Una ventana mide 1000 px de mundo de alto visible y puede desplazar 2000.
  t.s.reportScroll("a", { max: { x: 0, y: 2000 }, pageH: 1000, scale: 1 });
  t.s.run({ kind: "nav", action: "next", step: "line" });
  assert.equal(index(t), 0, "↓ desplaza, no cambia");
  assert.equal(t.s.get().scroll.y, 80);
  t.s.run({ kind: "nav", action: "next", step: "page" });
  assert.equal(t.s.get().scroll.y, 80 + 850);
  t.s.run({ kind: "nav", action: "next", step: "page" });
  t.s.run({ kind: "nav", action: "next", step: "page" });
  assert.equal(t.s.get().scroll.y, 2000, "acotado al final");
  t.s.run({ kind: "nav", action: "prev", step: "line" });
  assert.equal(t.s.get().scroll.y, 1920);
  t.s.setScroll({ x: 0, y: 2000 });
  t.s.run({ kind: "nav", action: "next", step: "page" });
  assert.equal(index(t), 1, "en el final, la tecla pasa al siguiente frame");
  assert.deepEqual(t.s.get().scroll, { x: 0, y: 0 }, "el frame nuevo empieza arriba");
  // → no desplaza nunca.
  t.s.run({ kind: "nav", action: "next" });
  assert.equal(index(t), 2);
  assert.equal(t.s.get().frameFit, "fit");
  t.s.run({ kind: "frameFit" });
  assert.equal(t.s.get().frameFit, "actual");
  assert.equal(t.s.get().announce, "Tamaño real, 100 %");
  t.s.run({ kind: "frameFit" });
  assert.equal(t.s.get().frameFit, "fit");
  t.s.reportScroll("a", null);
  t.s.run({ kind: "nav", action: "prev", step: "line" });
  assert.equal(index(t), 1, "sin métricas vuelve a navegar");
});

test("con zoom de la presentación, las flechas navegan aunque el frame desplace; zoomAtPointer parte de lo visible", () => {
  const t = setup();
  t.s.begin({ mode: "slides", presenterView: false });
  t.s.reportScroll("a", { max: { x: 0, y: 2000 }, pageH: 1000, scale: 1 });
  t.s.zoomAtPointer({ x: 500, y: 300 }, 2, { x: 0, y: 200, w: 1000, h: 300 });
  const cam = t.s.get().camera;
  assert.ok(cam && cam.w === 500, "acerca desde lo que se veía");
  assert.ok(cam!.y >= 0 && cam!.y < 300);
  t.s.run({ kind: "nav", action: "next", step: "line" });
  assert.equal(index(t), 1);
});
