import type { SlideTransitionState } from "./presentSessionTransition.ts";
// Tipos y contratos de la sesión de presentación (spec 036). Los consume `presentSessionCore.ts`; el resto del editor
// los importa de `presentationSession.ts`.
import type { JavDocument } from "../../core/model/types.ts";
import type { WorldRect } from "../lib/presentCamera.ts";
import { NO_SCROLL, type FrameFit, type Scroll } from "../lib/presentScroll.ts";
import type { InkStroke, LaserPoint } from "../lib/presentInk.ts";
import type { TimerState } from "../lib/presentTimer.ts";
import type { PresentTool } from "../lib/presentKeys.ts";

export type { PresentTool, PresenterCommand } from "../lib/presentKeys.ts";

export type PresentMode = "slides" | "tour";
export type PresentView = "audience" | "presenter";
export type AudienceStatus = "none" | "open" | "blocked" | "closed";

export interface PresentSession {
  mode: PresentMode;
  view: PresentView;
  tool: PresentTool;
  /** null = encajada en la diapositiva (o en su `tourRect`). Durante un viaje o un zoom es el rectángulo vivo. */
  camera: WorldRect | null;
  /** «Ajustar» (un frame alto va al ancho y se desplaza) o «100 %». Efímero, como todo lo de la sesión. */
  frameFit: FrameFit;
  /** Desplazamiento del frame actual en unidades del mundo (`lib/presentScroll.ts`); vuelve a 0 al cambiar de frame. */
  scroll: Scroll;
  transition: SlideTransitionState | null;
  ink: InkStroke[];
  laser: LaserPoint[];
  /** Puntero en coordenadas del mundo; lo usa el foco. */
  pointer: { x: number; y: number } | null;
  timer: TimerState;
  /** Reloj de la sesión, actualizado en cada cambio de segundo: con `timerElapsed(timer, now)` los componentes no necesitan su propio temporizador. */
  now: number;
  audience: AudienceStatus;
  /** Dígitos tecleados para «ir a» (máx. 3). */
  goto: string;
  help: boolean;
  /** Último texto para la región `status`. */
  announce: string;
}

export const IDLE: PresentSession = {
  mode: "slides",
  view: "audience",
  tool: "none",
  camera: null,
  frameFit: "fit",
  scroll: NO_SCROLL,
  transition: null,
  ink: [],
  laser: [],
  pointer: null,
  timer: { startedAt: null, elapsed: 0 },
  now: 0,
  audience: "none",
  goto: "",
  help: false,
  announce: "",
};

export interface SessionHostState {
  doc: JavDocument | null;
  docId: string;
  presenting: { pageId: string; index: number } | null;
}

export interface SessionHost {
  snapshot(): SessionHostState;
  setPresenting(p: { pageId: string; index: number } | null): void;
  subscribe(fn: () => void): () => void;
}

export interface SessionDeps {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  requestFrame(fn: () => void): unknown;
  cancelFrame(handle: unknown): void;
  reducedMotion(): boolean;
  host: SessionHost;
  audience: {
    open(): AudienceOpen | null;
    close(): void;
  };
  toggleFullscreen(): void;
}

/** Ventana del público ya abierta: basta con saber cuándo la cierra la persona. */
export interface AudienceOpen {
  onClosed(fn: () => void): () => void;
}

export interface BeginOptions {
  mode: PresentMode;
  presenterView: boolean;
  /**
   * Ventana del público abierta ya dentro del gesto (null = bloqueada). La sesión se carga diferida y llega tarde para
   * `window.open`; sin este campo la abre ella misma, como antes.
   */
  opened?: AudienceOpen | null;
}

/** Lo que los módulos de la sesión necesitan del núcleo sin conocer su cierre. */
export interface SessionCtx {
  deps: SessionDeps;
  get(): PresentSession;
  set(patch: Partial<PresentSession>): void;
  say(announce: string): void;
  isActive(): boolean;
  /** Id de la diapositiva que se está mostrando, o null. */
  slideId(): string | null;
}
