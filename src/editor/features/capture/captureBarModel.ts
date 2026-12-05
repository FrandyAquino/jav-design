import type { CaptureBlockKind, CaptureDelay, CaptureErrorCode, CaptureRegionKind, CaptureStep } from "../../../core/editorProtocol.ts";
import { CAPTURE_BLOCK_MESSAGES, CAPTURE_CLOSED_MESSAGE, CAPTURE_CRASHED_MESSAGE, CAPTURE_ERROR_MESSAGES } from "../../../core/web/captureCopy.ts";
import type { CaptureState } from "../../state/capture.ts";

/**
 * Barra del navegador de captura (spec 066 · fase 2, F2-T11): textos, motivos y modo estrecho, puros. La barra
 * (`CaptureBar.tsx`) solo pinta lo que sale de aquí; los textos son los de § Experiencia y `captureCopy.ts`.
 */

/** Por debajo de este ancho de lienzo, región y retardo pasan a iconos (§ Estados · Ancho mínimo). */
export const NARROW_CANVAS_PX = 520;
/** Por debajo de este ancho, región y retardo se recogen en el menú «Opciones de captura» (el estado no cabría). */
export const COMPACT_CANVAS_PX = 400;
/** Caracteres visibles de la URL en la barra; la completa va en `data-tip`. */
export const URL_VISIBLE_CHARS = 56;

export const CAPTURE_BAR_LABEL = "Navegador de captura";
export const CAPTURE_LABEL = "Capturar";
export const CAPTURING_LABEL = "Capturando…";
export const CANCEL_LABEL = "Cancelar";
export const CLOSE_LABEL = "Cerrar navegador de captura";
export const REOPEN_LABEL = "Abrir de nuevo";
export const REGION_LABEL = "Región";
export const DELAY_LABEL = "Retardo";
export const OPTIONS_LABEL = "Opciones de captura";
/** Menú «Más opciones» (F3-T7): ajustes de la conversión que no hace falta ver en la fila. */
export const MORE_LABEL = "Más opciones";
export const COMPONENTIZE_LABEL = "Agrupar repeticiones en componentes";
/** (se fija aquí) Qué hace, en la segunda línea de la opción y sin texto de la página. */
export const COMPONENTIZE_HINT = "8 o más elementos iguales seguidos pasan a un componente con instancias";
export const OPENING_TEXT = "Abriendo el navegador…";
export const NO_PAGE_TEXT = "Sin página abierta";
export const OFFLINE_TEXT = "Sin conexión con el servidor Jav";
/** En la barra basta esto: la banda de arriba del lienzo ya explica la conexión perdida (completo en `data-tip`). */
export const OFFLINE_SHORT_TEXT = "Sin conexión";
export const GHOST_LABEL = "Capturando…";

export const NO_PAGE_REASON = "Abre una página en el navegador de captura";
// (se fija aquí) La spec no da texto para estos motivos: el control sigue visible para que la fila no salte.
export const CLOSED_REASON = "Abre de nuevo el navegador de captura";
export const OPENING_REASON = OPENING_TEXT;
export const NO_DOC_REASON = "Abre un documento para capturar";
export const BUSY_REASON = CAPTURE_ERROR_MESSAGES.busy;

export const REGION_OPTIONS: readonly { value: CaptureRegionKind; label: string }[] = [
  { value: "viewport", label: "Lo visible" },
  { value: "page", label: "Página entera" },
];

export const DELAY_OPTIONS: readonly { value: CaptureDelay; label: string }[] = [
  { value: 0, label: "Al instante" },
  { value: 3000, label: "En 3 s" },
  { value: 5000, label: "En 5 s" },
];

export const STEP_TEXT: Readonly<Record<CaptureStep, string>> = Object.freeze({
  snapshot: "Capturando…",
  convert: "Convirtiendo…",
  images: "Guardando imágenes…",
  insert: "Creando capas…",
});

export const isNarrow = (canvasWidth: number): boolean => canvasWidth > 0 && canvasWidth < NARROW_CANVAS_PX;

/** Cómo se pintan región y retardo: con texto, como iconos (< 520) o dentro del menú de opciones (< 400). */
export type BarLayout = "full" | "icons" | "menu";
export function barLayout(canvasWidth: number): BarLayout {
  if (canvasWidth > 0 && canvasWidth < COMPACT_CANVAS_PX) return "menu";
  return isNarrow(canvasWidth) ? "icons" : "full";
}

export const regionLabel = (region: CaptureRegionKind): string => REGION_OPTIONS.find((o) => o.value === region)?.label ?? REGION_OPTIONS[0]!.label;
export const delayLabel = (delayMs: CaptureDelay): string => DELAY_OPTIONS.find((o) => o.value === delayMs)?.label ?? DELAY_OPTIONS[0]!.label;

/**
 * URL para la barra: el servidor ya manda solo host + ruta. Si no cabe, se corta por el medio (el host y el final
 * de la ruta son lo que distingue una página de otra) y la completa va en `tip`.
 */
export function urlLabel(url: string, max = URL_VISIBLE_CHARS): { text: string; tip: string } {
  const clean = url.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return { text: clean, tip: clean };
  const slash = clean.indexOf("/");
  const host = slash > 0 ? clean.slice(0, slash) : "";
  const room = max - 1;
  if (host && host.length < room - 8) {
    const tail = room - host.length;
    return { text: `${host}…${clean.slice(clean.length - tail)}`, tip: clean };
  }
  const head = Math.ceil(room / 2);
  return { text: `${clean.slice(0, head)}…${clean.slice(clean.length - (room - head))}`, tip: clean };
}

export type CaptureStatusTone = "ok" | "idle" | "busy" | "warn" | "off";

export interface CaptureStatus {
  text: string;
  /** Texto completo para `data-tip` (la URL entera). */
  tip: string;
  tone: CaptureStatusTone;
  /** `Loader2` girando (también con movimiento reducido: es estado). */
  spinner: boolean;
  /** Botón «Abrir de nuevo». */
  reopen: boolean;
  /** El error ya es el texto de estado: el bloque `role="alert"` no lo repite. */
  errorInStatus: boolean;
  /** Cuenta atrás («Capturando en 2…»), aparte del texto: nunca se trunca; lo que se corta es el host. */
  counter: string | null;
}

/** Errores al abrir que dicen por qué no hay navegador: son el estado, no una alerta aparte. */
const OPEN_BLOCKERS: ReadonlySet<CaptureErrorCode> = new Set(["profileLocked", "otherOwner"]);

type StatusInput = Pick<CaptureState, "browser" | "url" | "phase" | "seconds" | "errorCode" | "error">;

/** Punto + texto de estado de la barra (el estado nunca depende solo del color). */
export function captureStatus(s: StatusInput, connected: boolean): CaptureStatus {
  const base = { spinner: false, reopen: false, errorInStatus: false, counter: null };
  if (!connected) return { ...base, text: OFFLINE_SHORT_TEXT, tip: OFFLINE_TEXT, tone: "off" };
  if (s.phase === "countdown" && s.seconds !== null) {
    const counter = countdownText(s.seconds);
    // La página que se va a capturar sigue a la vista (truncable); sin URL, solo el contador.
    const page = s.url ? urlLabel(s.url) : null;
    return { ...base, text: page?.text ?? "", tip: page ? `${page.tip} · ${counter}` : counter, tone: "busy", counter };
  }
  switch (s.browser) {
    case "opening":
      return { ...base, text: OPENING_TEXT, tip: OPENING_TEXT, tone: "busy", spinner: true };
    case "crashed":
      return { ...base, text: CAPTURE_CRASHED_MESSAGE, tip: CAPTURE_CRASHED_MESSAGE, tone: "warn", reopen: true };
    case "closed": {
      if (s.errorCode && OPEN_BLOCKERS.has(s.errorCode)) {
        const text = CAPTURE_ERROR_MESSAGES[s.errorCode as "profileLocked" | "otherOwner"];
        return { ...base, text, tip: text, tone: "warn", reopen: true, errorInStatus: true };
      }
      return { ...base, text: CAPTURE_CLOSED_MESSAGE, tip: CAPTURE_CLOSED_MESSAGE, tone: "off", reopen: true };
    }
    case "open": {
      if (!s.url) return { ...base, text: NO_PAGE_TEXT, tip: NO_PAGE_TEXT, tone: "idle" };
      const { text, tip } = urlLabel(s.url);
      return { ...base, text, tip, tone: "ok" };
    }
  }
}

export const countdownText = (seconds: number): string => `Capturando en ${Math.max(0, Math.ceil(seconds))}…`;

/** Se anuncia una sola vez, al empezar la cuenta atrás (el número cambia sin animación ni anuncio). */
export const countdownAnnouncement = (delayMs: CaptureDelay): string => countdownText(delayMs / 1000);

/** Motivo por el que «Capturar» no hace nada, o `null` si se puede capturar. */
export function captureBlocker(s: Pick<CaptureState, "browser" | "url" | "phase">, ctx: { connected: boolean; hasDoc: boolean }): string | null {
  if (!ctx.connected) return OFFLINE_TEXT;
  if (s.phase !== "idle") return BUSY_REASON;
  if (s.browser === "opening") return OPENING_REASON;
  if (s.browser !== "open") return CLOSED_REASON;
  if (!s.url) return NO_PAGE_REASON;
  if (!ctx.hasDoc) return NO_DOC_REASON;
  return null;
}

/** Texto del botón primario: «Capturando…» mientras se captura; «Capturar» en el resto (también en la cuenta atrás). */
export const captureButtonLabel = (phase: CaptureState["phase"]): string => (phase === "running" ? CAPTURING_LABEL : CAPTURE_LABEL);

/** «Cancelar» solo en la cuenta atrás y durante la captura. */
export const showCancel = (phase: CaptureState["phase"]): boolean => phase !== "idle";

/** Segundos enteros transcurridos desde `startedAt` (nunca negativos). */
export const elapsedSeconds = (startedAt: number | null, now: number): number => (startedAt === null ? 0 : Math.max(0, Math.floor((now - startedAt) / 1000)));

/** Pie de la barra durante la captura: «Convirtiendo… · 3 s». En el primer segundo, solo el paso. */
export function stepText(step: CaptureStep | null, seconds: number): string {
  const label = STEP_TEXT[step ?? "snapshot"];
  return seconds >= 1 ? `${label} · ${seconds} s` : label;
}

/**
 * Bloque de error de la barra: el texto fijo del estado, salvo si ya está en el texto de estado o es una cancelación.
 * La conexión perdida ya la dice el estado («Sin conexión…»): el error solo sale si cortó una captura en curso
 * (`hadCapture`).
 */
export function errorBlock(s: Pick<CaptureState, "error" | "errorCode">, status: Pick<CaptureStatus, "errorInStatus">, hadCapture = true): string | null {
  if (!s.error || status.errorInStatus || s.errorCode === "canceled") return null;
  if (s.errorCode === "disconnected" && !hadCapture) return null;
  return s.error;
}

export const blockedText = (blocked: CaptureBlockKind | null): string | null => (blocked ? CAPTURE_BLOCK_MESSAGES[blocked] : null);

/** Nombre accesible del disparador del retardo: «Retardo: En 3 s». */
export const delayTriggerName = (delayMs: CaptureDelay): string => `${DELAY_LABEL}: ${delayLabel(delayMs)}`;

/** Tooltip del menú «Opciones de captura»: el nombre y, tras un punto, lo elegido (el estado se lee sin abrirlo). */
export const optionsTip = (region: CaptureRegionKind, delayMs: CaptureDelay): string => `${OPTIONS_LABEL}. ${regionLabel(region)} · ${delayLabel(delayMs)}`;

/** Tooltip de «Más opciones»: el nombre y, tras un punto, si agrupa (el estado se lee sin abrir el menú). */
export const moreTip = (componentize: boolean): string => `${MORE_LABEL}. ${componentize ? "Agrupa repeticiones" : "Sin agrupar repeticiones"}`;

/**
 * Aspecto de «Capturar»: `hidden` con el navegador cerrado (el primario es «Abrir de nuevo»), `busy` en la cuenta
 * atrás y la captura (superficie de campo + spinner, texto legible), `blocked` con un motivo (atenuado al 60 %,
 * contraste ≥ 4,5:1 en ambos temas) y `ready`.
 */
export type CaptureButtonLook = "ready" | "busy" | "blocked" | "hidden";
export function captureButtonLook(phase: CaptureState["phase"], status: Pick<CaptureStatus, "reopen">, blocker: string | null): CaptureButtonLook {
  if (phase !== "idle") return "busy";
  if (status.reopen) return "hidden";
  return blocker ? "blocked" : "ready";
}

/**
 * Rectángulo en pantalla del fantasma: `x, y, w, h` son del mundo (el sitio donde caerá el lote); `origin` es la
 * esquina del mundo dentro del viewport y `zoom` la escala de la cámara.
 */
export function ghostScreenRect(g: { x: number; y: number; w: number; h: number }, origin: { x: number; y: number }, zoom: number) {
  const z = zoom > 0 ? zoom : 1;
  return { x: origin.x + g.x * z, y: origin.y + g.y * z, w: Math.max(1, g.w * z), h: Math.max(1, g.h * z) };
}

/** El fantasma solo se pinta en el documento y la página fijados al pulsar «Capturar». */
export const ghostVisibleHere = (g: { docId: string; pageId: string } | null, here: { docId: string; pageId: string }): boolean =>
  !!g && g.docId === here.docId && g.pageId === here.pageId;

/** Teclas de la barra: Enter captura (salvo en botones y menús, que ya tienen su Enter); Escape cierra. */
export function barKeyAction(key: string, target: { role: string | null; tag: string }): "capture" | "close" | null {
  if (key === "Escape") return "close";
  if (key !== "Enter") return null;
  if (target.tag === "BUTTON" && target.role !== "radio") return null;
  if (target.role?.startsWith("menuitem")) return null;
  return "capture";
}
