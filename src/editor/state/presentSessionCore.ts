import { createSlideTransition } from "./presentSessionTransition.ts";
import type { JavNode } from "../../core/model/types.ts";
// Núcleo de la sesión de presentación (spec 036 · D5, D6, D7, D8, D9, D10): factoría con dependencias explícitas para
// probarla con relojes y fotogramas falsos. Tinta y láser en `presentSessionInk.ts`; tipos en `presentSessionTypes.ts`.
import { slidesOf } from "../../core/model/slides.ts";
import {
  FIT_MS,
  TOUR_MS,
  ZOOM_KEY_MS,
  ZOOM_STEP,
  easeInOutCubic,
  lerpRect,
  pageRect,
  panRect,
  slideLimits,
  slideRect,
  tourLimits,
  tourRect,
  zoomPercent,
  zoomRect,
  type WorldRect,
  type ZoomLimits,
} from "../lib/presentCamera.ts";
import { keepSlides } from "../lib/presentInk.ts";
import { NO_SCROLL, scrollNav, type Scroll, type ScrollMetrics } from "../lib/presentScroll.ts";
import {
  GOTO_IDLE_MS,
  GOTO_MAX_DIGITS,
  announcementFor,
  escapeTarget,
  gotoIndex,
  slideAnnouncement,
  type AnnounceCtx,
} from "../lib/presentKeys.ts";
import { msToNextSecond, startTimer, toggleTimer } from "../lib/presentTimer.ts";
import { stepSlide } from "../lib/slides.ts";
import { createInk } from "./presentSessionInk.ts";
import { IDLE, type AudienceOpen, type BeginOptions, type PresentMode, type PresentSession, type PresentTool, type PresenterCommand, type SessionDeps } from "./presentSessionTypes.ts";

const sameRect = (a: WorldRect, b: WorldRect): boolean =>
  Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6 && Math.abs(a.w - b.w) < 1e-6 && Math.abs(a.h - b.h) < 1e-6;

export function createPresentSession(deps: SessionDeps) {
  let state: PresentSession = IDLE;
  let active = false;
  const listeners = new Set<() => void>();

  let startDocId = "";
  let lastSlideId: string | null = null;
  let lastNode: JavNode | null = null;
  /** Base (cámara «encajada») conocida antes de un cambio: desde dónde viaja el tour. */
  let lastBase: WorldRect | null = null;
  let unsubHost: (() => void) | null = null;
  let unsubAudience: (() => void) | null = null;
  let tickTimer: unknown = null;
  let gotoTimer: unknown = null;
  let frame: unknown = null;
  /** Métricas de desplazamiento por ventana (`reportScroll`); el teclado usa la de la vista más grande. */
  const metrics = new Map<string, ScrollMetrics>();

  function set(patch: Partial<PresentSession>): void {
    state = { ...state, ...patch };
    for (const fn of [...listeners]) fn();
  }

  const transition = createSlideTransition(deps, (value) => set({ transition: value }));
  const currentNode = (): JavNode | null => {
    const cur = current();
    return cur?.doc.pages.find((p) => p.id === cur.pageId)?.children.find((n) => n.id === cur.slide.id) ?? null;
  };

  const say = (announce: string): void => set({ announce });

  /** Texto de la región `status` tras un comando, siempre con el estado ya aplicado (copy en `announcementFor`). */
  function announceCmd(cmd: PresenterCommand, zoomPct?: number): void {
    const ctx: AnnounceCtx = {
      tool: state.tool,
      tour: state.mode === "tour",
      presenterView: state.view === "presenter",
      timerRunning: state.timer.startedAt !== null,
      zoomPct: zoomPct ?? 100,
      frameFit: state.frameFit,
    };
    const text = announcementFor(cmd, ctx);
    if (text !== null) say(text);
  }

  /** La vista más alta manda (la del público suele ser la proyectada). */
  function scrollMetrics(): ScrollMetrics | null {
    let best: ScrollMetrics | null = null;
    for (const m of metrics.values()) if (!best || m.pageH * m.scale > best.pageH * best.scale) best = m;
    return best;
  }

  const ink = createInk({
    deps,
    get: () => state,
    set,
    say,
    isActive: () => active,
    slideId: () => current()?.slide.id ?? null,
  });

  // --- Lectura del documento -------------------------------------------------------------------------------------

  function current() {
    const snap = deps.host.snapshot();
    if (!snap.doc || !snap.presenting) return null;
    const slides = slidesOf(snap.doc, snap.presenting.pageId);
    const slide = slides[Math.min(slides.length - 1, Math.max(0, snap.presenting.index))];
    return slide ? { snap, doc: snap.doc, pageId: snap.presenting.pageId, slides, slide } : null;
  }

  function boxes(mode: PresentMode = state.mode) {
    const cur = current();
    if (!cur) return null;
    const slide = slideRect(cur.doc, cur.pageId, cur.slide.id);
    if (!slide) return null;
    const base = mode === "tour" ? tourRect(slide) : slide;
    const limits: ZoomLimits = mode === "tour" ? tourLimits(pageRect(cur.doc, cur.pageId) ?? slide, slide) : slideLimits(slide);
    return { cur, slide, base, limits };
  }

  const baseRect = (mode: PresentMode = state.mode): WorldRect | null => boxes(mode)?.base ?? null;

  // --- Cámara ----------------------------------------------------------------------------------------------------

  function stopAnimation(): void {
    if (frame !== null) deps.cancelFrame(frame);
    frame = null;
  }

  /** Lleva la cámara de `from` a `to`. `final` es lo que queda al llegar (null = encajada). Movimiento reducido: salto. */
  function animate(from: WorldRect, to: WorldRect, ms: number, final: WorldRect | null): void {
    transition.cancel();
    stopAnimation();
    if (deps.reducedMotion() || ms <= 0) {
      set({ camera: final });
      return;
    }
    const start = deps.now();
    set({ camera: from });
    const step = () => {
      frame = null;
      if (!active) return;
      const t = (deps.now() - start) / ms;
      if (t >= 1) {
        set({ camera: final });
        return;
      }
      set({ camera: lerpRect(from, to, easeInOutCubic(t)) });
      frame = deps.requestFrame(step);
    };
    frame = deps.requestFrame(step);
  }

  /** Un rectángulo igual a la base vuelve a «encajada», para que `zoomed` sea fiable. */
  const settle = (rect: WorldRect, base: WorldRect): WorldRect | null => (sameRect(rect, base) ? null : rect);

  function zoomBy(factor: number): void {
    const b = boxes();
    if (!b) return;
    const from = state.camera ?? b.base;
    const center = { x: from.x + from.w / 2, y: from.y + from.h / 2 };
    const to = zoomRect(from, center, factor, b.limits);
    animate(from, to, ZOOM_KEY_MS, settle(to, b.base));
    announceCmd({ kind: "zoom", dir: factor > 1 ? "in" : "out" }, zoomPercent(to, b.base));
  }

  // --- Temporizador y número tecleado --------------------------------------------------------------------

  function scheduleTick(): void {
    if (tickTimer !== null) deps.clearTimeout(tickTimer);
    const now = deps.now();
    tickTimer = deps.setTimeout(() => {
      tickTimer = null;
      if (!active) return;
      set({ now: deps.now() });
      scheduleTick();
    }, Math.max(1, msToNextSecond(state.timer, now)));
  }

  function clearGoto(): void {
    if (gotoTimer !== null) deps.clearTimeout(gotoTimer);
    gotoTimer = null;
    if (state.goto !== "") set({ goto: "" });
  }

  // --- Ventana del público ---------------------------------------------------------------------------------------

  function releaseAudience(): void {
    unsubAudience?.();
    unsubAudience = null;
  }

  function openAudience(opened?: AudienceOpen | null): void {
    releaseAudience();
    const handle = opened !== undefined ? opened : deps.audience.open();
    if (!handle) {
      set({ audience: "blocked" });
      return;
    }
    set({ audience: "open" });
    // Solo avisa cuando la cierra la persona; nuestro `close()` no llega aquí.
    unsubAudience = handle.onClosed(() => {
      unsubAudience = null;
      if (active) set({ audience: "closed" });
    });
  }

  // --- Cambios del documento y de la diapositiva -----------------------------------------------------------------

  function finish(): void {
    if (deps.host.snapshot().presenting) deps.host.setPresenting(null);
    end();
  }

  function onHost(): void {
    if (!active) return;
    const snap = deps.host.snapshot();
    if (!snap.presenting || snap.docId !== startDocId || !snap.doc) {
      finish();
      return;
    }
    const slides = slidesOf(snap.doc, snap.presenting.pageId);
    if (!slides.length) {
      finish();
      return;
    }
    const clamped = Math.min(slides.length - 1, Math.max(0, snap.presenting.index));
    if (clamped !== snap.presenting.index) {
      // Reentra por la suscripción con el índice ya acotado.
      deps.host.setPresenting({ pageId: snap.presenting.pageId, index: clamped });
      return;
    }
    const ids = new Set(slides.map((s) => s.id));
    const kept = keepSlides(state.ink, ids);
    if (kept.length !== state.ink.length) set({ ink: kept });

    const slide = slides[clamped]!;
    if (slide.id !== lastSlideId) {
      const prev = lastBase;
      const fromNode = lastNode;
      lastNode = currentNode();
      transition.cancel();
      lastSlideId = slide.id;
      ink.cancelStroke();
      // Cada frame empieza arriba, como una página nueva.
      if (state.scroll.x !== 0 || state.scroll.y !== 0) set({ scroll: NO_SCROLL });
      const base = baseRect();
      lastBase = base;
      if (state.mode === "tour" && base) {
        const from = state.camera ?? prev ?? base;
        animate(from, base, TOUR_MS, null);
      } else {
        stopAnimation();
        if (state.camera !== null) set({ camera: null });
        if (fromNode && lastNode) transition.start(fromNode, lastNode);
      }
      say(slideAnnouncement(clamped, slides.length, slide.name));
    } else {
      const node = currentNode();
      // El store también avisa por presencia y selección: solo el contenido nuevo invalida la copia animada.
      if (state.transition && node !== lastNode) transition.cancel();
      lastNode = node;
      if (state.camera === null) lastBase = baseRect();
    }
  }

  // --- Ciclo de vida ---------------------------------------------------------------------------------------------

  function begin(opts: BeginOptions): void {
    end();
    const snap = deps.host.snapshot();
    startDocId = snap.docId;
    const t = deps.now();
    active = true;
    state = { ...IDLE, mode: opts.mode, view: opts.presenterView ? "presenter" : "audience", timer: startTimer(t), now: t };
    for (const fn of [...listeners]) fn();
    unsubHost = deps.host.subscribe(onHost);
    const cur = current();
    lastSlideId = cur?.slide.id ?? null;
    lastNode = currentNode();
    lastBase = baseRect();
    if (opts.mode === "slides" && lastNode && !lastNode.slideTransition) transition.start(lastNode, lastNode);
    // Sin `opened`, dentro del gesto de la persona: `window.open` lo exige.
    if (opts.presenterView) openAudience(opts.opened);
    scheduleTick();
  }

  function end(): void {
    const wasActive = active;
    active = false;
    unsubHost?.();
    unsubHost = null;
    releaseAudience();
    stopAnimation();
    transition.cancel();
    lastNode = null;
    for (const h of [tickTimer, gotoTimer]) if (h !== null) deps.clearTimeout(h);
    tickTimer = gotoTimer = null;
    ink.dispose();
    lastSlideId = null;
    lastBase = null;
    if (wasActive) deps.audience.close();
    if (state !== IDLE) {
      state = IDLE;
      for (const fn of [...listeners]) fn();
    }
  }

  // --- Comandos --------------------------------------------------------------------------------------------------

  function navigate(action: "next" | "prev" | "first" | "last"): void {
    const cur = current();
    if (!cur) return;
    const n = cur.slides.length;
    const index = cur.snap.presenting!.index;
    const next = action === "first" ? 0 : action === "last" ? n - 1 : stepSlide(index, action === "next" ? 1 : -1, n);
    if (next !== index) deps.host.setPresenting({ pageId: cur.pageId, index: next });
  }

  function runGoto(): void {
    const typed = state.goto;
    clearGoto();
    const cur = current();
    if (!cur) return;
    const target = gotoIndex(typed, cur.slides.length);
    if (target === null) {
      say(`No hay diapositiva ${typed}`);
      return;
    }
    // Ya estaba ahí: sin cambio de diapositiva no hay anuncio propio, así que se dice aquí.
    if (target === cur.snap.presenting!.index) {
      say(slideAnnouncement(target, cur.slides.length, cur.slide.name));
      return;
    }
    deps.host.setPresenting({ pageId: cur.pageId, index: target });
  }

  function setTool(tool: "laser" | "draw" | "spotlight"): void {
    const next: PresentTool = state.tool === tool ? "none" : tool;
    ink.cancelStroke();
    ink.dropLaser();
    set({ tool: next });
    announceCmd({ kind: "tool", tool });
  }

  function toggleMode(): void {
    transition.cancel();
    const mode: PresentMode = state.mode === "slides" ? "tour" : "slides";
    const from = state.camera ?? baseRect();
    const to = baseRect(mode);
    state = { ...state, mode };
    if (from && to) animate(from, to, mode === "tour" ? TOUR_MS : FIT_MS, null);
    else set({ camera: null });
    lastBase = to;
    announceCmd({ kind: "toggleMode" });
  }

  function presentHere(): void {
    releaseAudience();
    deps.audience.close();
    set({ view: "audience", audience: "none" });
  }

  function toggleView(): void {
    if (state.view === "presenter") presentHere();
    else set({ view: "presenter" });
    announceCmd({ kind: "toggleView" });
  }

  function escape(): void {
    // D10: una sola cosa por pulsación (el orden vive en `escapeTarget`).
    switch (escapeTarget({ help: state.help, goto: state.goto, tool: state.tool, zoomed: state.camera !== null })) {
      case "help":
        set({ help: false });
        break;
      case "goto":
        clearGoto();
        break;
      case "tool":
        ink.cancelStroke();
        ink.dropLaser();
        set({ tool: "none" });
        say("Herramienta desactivada");
        break;
      case "zoom":
        run({ kind: "fit" });
        break;
      case "exit":
        finish();
        break;
    }
  }

  function run(cmd: PresenterCommand): void {
    if (!active) return;
    switch (cmd.kind) {
      case "nav": {
        // Un frame más alto que la pantalla se desplaza antes de pasar al siguiente (D: pantalla completa de un frame).
        const m = cmd.step && state.mode === "slides" && state.camera === null && (cmd.action === "next" || cmd.action === "prev") ? scrollMetrics() : null;
        const next = m ? scrollNav(state.scroll, m, cmd.action as "next" | "prev", cmd.step!) : null;
        if (next) set({ scroll: next });
        else navigate(cmd.action);
        break;
      }
      case "frameFit": {
        stopAnimation();
        transition.cancel();
        set({ frameFit: state.frameFit === "fit" ? "actual" : "fit", camera: null });
        announceCmd(cmd);
        break;
      }
      case "digit": {
        if (state.goto.length >= GOTO_MAX_DIGITS) break;
        if (gotoTimer !== null) deps.clearTimeout(gotoTimer);
        set({ goto: state.goto + cmd.digit });
        gotoTimer = deps.setTimeout(() => {
          gotoTimer = null;
          if (active && state.goto !== "") set({ goto: "" });
        }, GOTO_IDLE_MS);
        break;
      }
      case "goto":
        if (state.goto !== "") runGoto();
        break;
      case "tool":
        setTool(cmd.tool);
        break;
      case "clearInk":
        ink.clear();
        break;
      case "zoom":
        zoomBy(cmd.dir === "in" ? ZOOM_STEP : 1 / ZOOM_STEP);
        break;
      case "fit": {
        const b = boxes();
        if (b && state.camera) animate(state.camera, b.base, FIT_MS, null);
        else set({ camera: null });
        announceCmd({ kind: "fit" });
        break;
      }
      case "toggleMode":
        toggleMode();
        break;
      case "toggleView":
        toggleView();
        break;
      case "toggleTimer": {
        const t = deps.now();
        set({ timer: toggleTimer(state.timer, t), now: t });
        scheduleTick();
        announceCmd({ kind: "toggleTimer" });
        break;
      }
      case "fullscreen":
        deps.toggleFullscreen();
        break;
      case "help":
        set({ help: !state.help });
        break;
      case "escape":
        escape();
        break;
    }
  }

  return {
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    get: (): PresentSession => state,
    begin,
    end,
    run,

    setPointer(p: { x: number; y: number } | null): void {
      if (active) ink.pointer(p);
    },
    beginStroke: (p: { x: number; y: number }, width: number): void => ink.beginStroke(p, width),
    extendStroke: (p: { x: number; y: number }, minDist: number): void => ink.extendStroke(p, minDist),
    endStroke: (): void => ink.endStroke(),

    /** `from`: lo que se ve ahora si el frame se estaba desplazando (sin él, la caja encajada). */
    zoomAtPointer(at: { x: number; y: number }, factor: number, from0?: WorldRect): void {
      const b = boxes();
      if (!active || !b) return;
      transition.cancel();
      stopAnimation();
      const from = state.camera ?? from0 ?? b.base;
      set({ camera: settle(zoomRect(from, at, factor, b.limits), b.base) });
    },

    panBy(d: { x: number; y: number }): void {
      const b = boxes();
      // Sin zoom no hay a dónde panear (en diapositivas la cámara ya es la caja).
      if (!active || !b || !state.camera) return;
      stopAnimation();
      set({ camera: settle(panRect(state.camera, d, b.limits), b.base) });
    },

    /** Desplaza el frame (mundo, ya acotado por la ventana que lo pide). */
    setScroll(p: Scroll): void {
      if (!active) return;
      if (p.x !== state.scroll.x || p.y !== state.scroll.y) set({ scroll: p });
    },

    /** Cada escenario interactivo dice cuánto puede desplazar; null al desmontarse o si el frame cabe. */
    reportScroll(key: string, m: ScrollMetrics | null): void {
      if (m) metrics.set(key, m);
      else metrics.delete(key);
    },

    resetTimer(): void {
      if (!active) return;
      const t = deps.now();
      set({ timer: state.timer.startedAt === null ? { startedAt: null, elapsed: 0 } : startTimer(t), now: t });
      scheduleTick();
    },

    retryAudience(): void {
      if (!active) return;
      set({ view: "presenter" });
      openAudience();
    },

    presentHere(): void {
      if (active) presentHere();
    },
  };
}
