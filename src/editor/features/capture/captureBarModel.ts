import type { CaptureBlockKind, CaptureDelay, CaptureErrorCode, CaptureOutput, CaptureRegionKind, CaptureReadiness, CaptureStep } from "../../../core/editorProtocol.ts";
import { CAPTURE_BLOCK_MESSAGES, CAPTURE_CLOSED_MESSAGE, CAPTURE_CRASHED_MESSAGE, CAPTURE_ERROR_MESSAGES } from "../../../core/web/captureCopy.ts";
import { WEB_DEVICE_IDS, WEB_DEVICES, type WebDevice } from "../../../core/web/devices.ts";
import { historyVisitLabel } from "../../../core/web/captureSearch.ts";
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
  prepare: "Preparando contenido fuera de pantalla…",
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

export const regionLabel = (region: CaptureRegionKind): string => region === "element" ? ELEMENT_LABEL : REGION_OPTIONS.find((o) => o.value === region)?.label ?? REGION_OPTIONS[0]!.label;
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

const LOAD_FAILURE = {
  policy: "La política de red bloqueó la página",
  jav: "Esa dirección es la del propio Jav Design",
  offline: "No hay conexión o no se encontró el servidor",
  tls: "No se pudo verificar la conexión segura",
  timeout: "Se agotó el tiempo de carga",
  http: "El servidor devolvió un error HTTP",
  renderer: "El proceso de la página se cerró",
  network: "No se pudo cargar la página",
  resources: "Falló la carga de recursos",
};

export function readinessText(r: CaptureReadiness): string {
  const counts = `${r.pending} pendiente${r.pending === 1 ? "" : "s"} · ${r.failed} fallido${r.failed === 1 ? "" : "s"}`;
  switch (r.phase) {
    case "loading": return "Cargando la página…";
    case "settling": return `Esperando a que se estabilice la vista · ${counts}`;
    case "ready": return "Vista actual disponible";
    case "partial": return `Vista parcial disponible · ${counts}`;
    case "failed": return r.reason === "http" && r.status ? `Error HTTP ${r.status}` : LOAD_FAILURE[r.reason ?? "network"];
    case "empty": return "Esperando contenido. La página sigue vacía.";
    case "stopped": return r.usable ? `Carga detenida. Vista parcial disponible · ${counts}` : "Carga detenida sin contenido disponible";
  }
}

export const isWaitingForLoad = (s: Pick<CaptureState, "navigating" | "loading" | "readiness">) =>
  s.navigating || (s.readiness ? s.readiness.phase === "loading" || s.readiness.phase === "settling" : s.loading);

/** Motivo por el que «Capturar» no hace nada, o `null` si se puede capturar. */
export function captureBlocker(s: Pick<CaptureState, "browser" | "url" | "phase"> & Partial<Pick<CaptureState, "readiness" | "loading" | "loadError" | "navigating" | "uncertain">>, ctx: { connected: boolean; hasDoc: boolean }): string | null {
  if (!ctx.connected) return OFFLINE_TEXT;
  if (s.phase !== "idle") return BUSY_REASON;
  if (s.browser === "opening") return OPENING_REASON;
  if (s.browser !== "open") return CLOSED_REASON;
  if (s.uncertain) return "Comprueba el resultado de la importación anterior";
  if (s.navigating) return NAVIGATING_REASON;
  const r = s.readiness;
  if (r && !(r.usable && ["ready", "partial", "stopped"].includes(r.phase))) return readinessText(r);
  if (!r && s.loading) return "Cargando la página…";
  if (!r && s.loadError) return loadErrorText(s.loadError);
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

/**
 * Teclas de la barra: Enter captura (salvo en botones y menús, que ya tienen su Enter; en «Dirección» navega) y
 * Escape sube un nivel (`escapeCapture`: elección → borrador de la dirección → cerrar).
 */
export function barKeyAction(key: string, target: { role: string | null; tag: string; address?: boolean; checkbox?: boolean; proposal?: boolean }): "capture" | "close" | "navigate" | null {
  if (key === "Escape") return "close";
  if (key !== "Enter") return null;
  if (target.address) return "navigate";
  // Enter en una casilla o dentro de la propuesta de página parcial no captura: la decisión es explícita.
  if (target.checkbox || target.proposal) return null;
  if (target.tag === "BUTTON" && target.role !== "radio") return null;
  if (target.role?.startsWith("menuitem")) return null;
  return "capture";
}

// ── Vista integrada del escritorio (spec 066 · fase 4, F4-T7) ─────────────────────────────────────────────

export const BACK_LABEL = "Atrás";
export const FORWARD_LABEL = "Adelante";
export const RELOAD_LABEL = "Recargar";
export const ADDRESS_LABEL = "Dirección";
// (se fija aquí) Placeholder y motivos de los controles de la vista integrada.
export const ADDRESS_PLACEHOLDER = "Escribe una dirección";
export const NO_BACK_REASON = "No hay página anterior";
export const NO_FORWARD_REASON = "No hay página siguiente";
export const NAVIGATING_REASON = "Cargando la página…";
export const PICK_LABEL = "Elegir elemento";
export const PICKING_TIP = "Pulsa un elemento en la vista. Esc cancela";
export const PICKING_REASON = "Termina de elegir el elemento o pulsa Esc";
export const OPEN_FOLDER_LABEL = "Abrir carpeta…";
export const DEVICE_LABEL = "Dispositivo";
export const ELEMENT_LABEL = "Elemento";
/** Con DevTools abiertas el depurador está desconectado: no se captura hasta cerrarlas (se fija aquí, F4-T7). */
export const DEVTOOLS_TEXT = "Cierra las herramientas de desarrollo para capturar.";
export const VIEW_SLOT_LABEL = "Vista del navegador de captura";
export const VIEW_RESIZE_LABEL = "Ancho de la vista de captura";
export const VIEW_HIDDEN_TEXT = "La vista vuelve al cerrar el menú o el diálogo.";
export const VIEW_LOADING_TEXT = "Cargando la página…";
/** Estado de la apertura nativa mientras el lateral espera la fuente del servidor (la barra flotante no se pinta). */
export const VIEW_OPENING_TEXT = OPENING_TEXT;

/** Lo que se pinta del navegador de captura: nada, el lateral (ya con vista o reservado), o la barra flotante. */
export type CapturePresentation = "none" | "preparing" | "docked" | "floating";

/**
 * Pista de presentación: la ventana es Electron. No otorga nada ni sustituye al servidor, que confirma la fuente
 * (`capture:state`/aviso). Solo evita pintar una barra flotante que un cuadro después se volvería lateral.
 */
export const isNativeShell = (userAgent: string | undefined): boolean => !!userAgent && /Electron\//.test(userAgent);

/**
 * Decisión única de presentación (barra flotante y lateral la leen de aquí, nunca cada una por su cuenta):
 * - lateral con vista: navegador abierto y vista integrada;
 * - lateral reservado (`preparing`): ventana nativa abriendo, o abierta pero sin la fuente confirmada todavía;
 * - flotante: Chrome externo confirmado, navegadores sin pista nativa, y navegador cerrado/caído/con error (Reabrir).
 */
export function capturePresentation(s: Pick<CaptureState, "bar" | "browser" | "embedded" | "sourceKnown"> & { host?: CaptureState["host"] }, native: boolean): CapturePresentation {
  if (s.bar !== "shown" || s.host === "canvas") return "none";
  if (s.browser === "open" && s.embedded) return "docked";
  if (native && !s.sourceKnown && (s.browser === "opening" || s.browser === "open")) return "preparing";
  return "floating";
}

/** «Escritorio · 1440», «Tablet · 768», «Móvil · 390» (los dispositivos de 025). */
export const DEVICE_OPTIONS: readonly { value: WebDevice; label: string }[] = WEB_DEVICE_IDS.map((id) => ({ value: id, label: `${WEB_DEVICES[id].label} · ${WEB_DEVICES[id].width}` }));
export const deviceLabel = (device: WebDevice): string => DEVICE_OPTIONS.find((o) => o.value === device)?.label ?? DEVICE_OPTIONS[0]!.label;
/** Nombre accesible del disparador: «Dispositivo: Tablet · 768». */
export const deviceTriggerName = (device: WebDevice): string => `${DEVICE_LABEL}: ${deviceLabel(device)}`;

/** Opciones de «Región»: «Elemento» solo con algo elegido en la vista integrada (el estado lo exige igual). */
export function regionOptions(s: Pick<CaptureState, "embedded" | "browser" | "picked">): readonly { value: CaptureRegionKind; label: string }[] {
  // Misma regla que `canUseElement` de `state/capture.ts` (sin importar el módulo con estado: el modelo es puro).
  return s.embedded && s.browser === "open" && s.picked !== null ? [...REGION_OPTIONS, { value: "element", label: ELEMENT_LABEL }] : REGION_OPTIONS;
}

/** Tooltip de «Elemento»: la etiqueta elegida («div · 320×200»), nunca texto de la página. */
export const elementTip = (picked: string | null): string => (picked ? `${ELEMENT_LABEL}: ${picked}` : ELEMENT_LABEL);

/**
 * Disposición de la barra integrada según el ancho del lienzo (prioridad al estrecharse). Lo último en ceder es lo
 * que se usa en cada captura: «Capturar», X, navegación y «Elegir elemento» nunca se esconden, y «Capturar» nunca
 * encoge.
 *  - `full` (≥ 1160): región, retardo, dispositivo y carpeta con texto.
 *  - `icons` (≥ 720): región, retardo y dispositivo como iconos; la carpeta, solo icono (nombre en `data-tip`).
 *  - `menu` (≥ 500): región, retardo, dispositivo, carpeta y agrupar dentro de «Opciones de captura».
 *  - `stacked` (< 500): como `menu`, en dos filas (navegación arriba, captura abajo) para que la dirección se lea.
 * Umbrales medidos con el peor caso (tres regiones, «Escritorio · 1440», carpeta con nombre) en `capture-embedded*`.
 */
export type EmbeddedLayout = "full" | "icons" | "menu" | "stacked";
export const EMBED_FULL_PX = 1160;
export const EMBED_ICONS_PX = 720;
export const EMBED_MENU_PX = 500;
export function embeddedBarLayout(canvasWidth: number): EmbeddedLayout {
  if (!(canvasWidth > 0) || canvasWidth >= EMBED_FULL_PX) return "full";
  if (canvasWidth >= EMBED_ICONS_PX) return "icons";
  return canvasWidth >= EMBED_MENU_PX ? "menu" : "stacked";
}

/** Controles que nunca salen de la fila de la barra integrada, en todos los anchos. */
export const EMBED_FIXED = Object.freeze(["back", "forward", "reload", "address", "pick", "capture", "close"] as const);
export type EmbeddedControl = (typeof EMBED_FIXED)[number] | "folder" | "region" | "delay" | "device" | "more" | "options";

/** Qué pinta la barra integrada en cada disposición (la barra no decide nada por su cuenta). */
export interface EmbeddedControls {
  /** Dos filas: navegación arriba, captura abajo. */
  rows: 1 | 2;
  /** Controles visibles en la fila, en orden. «Capturar» siempre está y nunca encoge (`shrink-0`). */
  row: readonly EmbeddedControl[];
  /** Región, retardo y dispositivo como iconos (nombre en `aria-label`/`data-tip`). */
  icons: boolean;
  /** Nombre de la carpeta abierta visible junto al icono (si no, solo en `data-tip`). */
  folderName: boolean;
}
export function embeddedControls(layout: EmbeddedLayout): EmbeddedControls {
  const nav = ["back", "forward", "reload", "address"] as const;
  if (layout === "full" || layout === "icons") {
    return { rows: 1, row: [...nav, "pick", "folder", "region", "delay", "device", "more", "capture", "close"], icons: layout === "icons", folderName: layout === "full" };
  }
  return { rows: layout === "stacked" ? 2 : 1, row: [...nav, "pick", "options", "capture", "close"], icons: true, folderName: false };
}

type NavInput = Pick<CaptureState, "canBack" | "canForward" | "navigating" | "phase">;

/** Motivo por el que Atrás, Adelante o Recargar no hacen nada, o null. */
export function navBlocker(op: "back" | "forward" | "reload", s: NavInput): string | null {
  if (s.navigating) return NAVIGATING_REASON;
  if (op === "back" && !s.canBack) return NO_BACK_REASON;
  if (op === "forward" && !s.canForward) return NO_FORWARD_REASON;
  return null;
}

/** «Atrás» o «Atrás. No hay página anterior»: el nombre y, tras un punto, el motivo. */
export const navTip = (label: string, blocker: string | null): string => (blocker ? `${label}. ${blocker}` : label);

/** Tooltip de «Elegir elemento»: qué hacer mientras se elige; lo elegido si ya hay algo. */
export function pickTip(s: Pick<CaptureState, "picking" | "picked" | "phase">): string {
  if (s.picking) return `${PICK_LABEL}. ${PICKING_TIP}`;
  if (s.phase !== "idle") return `${PICK_LABEL}. ${BUSY_REASON}`;
  return s.picked ? `${PICK_LABEL}. Elegido: ${s.picked}` : PICK_LABEL;
}

/** Tooltip de «Abrir carpeta…»: con carpeta abierta, su nombre completo (el visible se trunca). */
export const folderTip = (label: string | null): string => (label ? `${OPEN_FOLDER_LABEL} Abierta: ${label}` : OPEN_FOLDER_LABEL);

/** Tooltip de «Opciones de captura» en la barra integrada: también el dispositivo. */
export const embeddedOptionsTip = (region: CaptureRegionKind, delayMs: CaptureDelay, device: WebDevice): string =>
  `${OPTIONS_LABEL}. ${regionLabel(region)} · ${delayLabel(delayMs)} · ${deviceLabel(device)}`;

/** Lo que bloquea «Capturar» además de `captureBlocker`: DevTools abiertas o una elección en curso. */
export function embeddedBlocker(s: Pick<CaptureState, "embedded" | "devtools" | "picking"> & { parenting?: boolean }): string | null {
  if (!s.embedded) return null;
  if (s.devtools) return DEVTOOLS_TEXT;
  if (s.parenting) return NAVIGATING_REASON_PARENT;
  return s.picking ? PICKING_REASON : null;
}

// ── Zona de la vista: rectángulo publicado y ancho ──

export interface SlotRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export const HIDDEN_VIEW_RECT: Readonly<SlotRect> = Object.freeze({ x: 0, y: 0, w: 0, h: 0 });

/**
 * Capas que tapan la vista nativa (que se pinta encima de todo el DOM): diálogos, menús y popovers abiertos (el
 * `Popover` solo pone `role` mientras está abierto), la paleta ⌘K y cada aviso.
 */
export const VIEW_OVERLAY_SELECTOR = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  // Sugerencias de «Dirección» (navegador integrado): se pintan bajo la barra y pueden caer sobre la vista. Solo esa
  // lista: otras `listbox` del editor (Páginas) están siempre montadas.
  "[data-capture-suggestions]",
  '[aria-modal="true"]',
  "[data-jav-commands]",
  '[role="region"][aria-label="Avisos"] > :not([role="status"])',
].join(", ");

/** ¿Se cruzan dos rectángulos con área (tocarse por el borde no cuenta)? */
export const rectsCross = (a: SlotRect, b: SlotRect): boolean =>
  a.w > 0 && a.h > 0 && b.w > 0 && b.h > 0 && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Rectángulo que se publica: el de la zona, o `w = h = 0` (vista oculta) si una capa abierta la cruza. */
export function viewRectFor(slot: SlotRect | null, layers: readonly SlotRect[]): SlotRect {
  if (!slot || !(slot.w > 0) || !(slot.h > 0)) return HIDDEN_VIEW_RECT;
  return layers.some((l) => rectsCross(slot, l)) ? HIDDEN_VIEW_RECT : slot;
}

/** Ancho mínimo que la zona deja al lienzo, y el mínimo de la propia zona cuando la ventana no da más. */
export const CANVAS_MIN_PX = 320;
export const SLOT_FLOOR_PX = 240;

/** Ancho efectivo de la zona: el recordado, sin dejar el lienzo por debajo de `CANVAS_MIN_PX`. */
export function slotWidthFor(preferred: number, available: number): number {
  if (!(available > 0)) return preferred;
  return Math.max(SLOT_FLOOR_PX, Math.min(preferred, Math.floor(available - CANVAS_MIN_PX)));
}

// ── Navegador integrado: búsqueda, historial, «Elemento padre» y estado de carga ─────────────────────────────

/** (se fija aquí) La barra acepta una dirección o un texto que se busca. */
export const SEARCH_PLACEHOLDER = "Busca o escribe una dirección";
export const SUGGESTIONS_LABEL = "Sugerencias del historial";
export const HISTORY_LABEL = "Historial";
export const HISTORY_EMPTY_TEXT = "Aún no hay búsquedas ni páginas visitadas.";
export const HISTORY_LOADING_TEXT = "Cargando el historial…";
export const HISTORY_FAILED_TEXT = "No se pudo leer el historial.";
export const HISTORY_REMOVE_LABEL = "Quitar del historial";
export const HISTORY_CLEAR_LABEL = "Borrar historial";
export const HISTORY_CLEAR_CONFIRM = "Confirmar borrado";
/**
 * Pie del panel de historial. Sin «Recordar sesiones» vive solo en memoria del servidor; con el ajuste, en el
 * escritorio se guardan en este equipo las búsquedas y las visitas elegibles (no las de autenticación ni con
 * tokens). Los ajustes pueden no estar cargados al abrir el panel: el texto cubre los dos casos.
 */
export const HISTORY_RETENTION_NOTE = "Desactivar «Recordar sesiones» pausa el guardado y conserva el historial anterior.";
export const PARENT_LABEL = "Elemento padre";
export const PARENT_TIP = "Sube al elemento que contiene al elegido";
export const LOAD_OFFLINE_TEXT = "Sin conexión a internet. Comprueba la red y recarga.";
export const LOAD_FAILED_TEXT = "No se pudo cargar la página. Comprueba la dirección y recarga.";

/** Aviso fijo de un fallo de carga de la vista integrada (nunca el texto de Chromium ni la URL). */
export const loadErrorText = (e: CaptureState["loadError"]): string | null => (e === "offline" ? LOAD_OFFLINE_TEXT : e === "failed" ? LOAD_FAILED_TEXT : null);

/** Texto de una entrada: la página sin `https://` o el texto buscado. Nombre accesible con el tipo delante. */
export function historyEntryText(e: { kind: "visit" | "search"; text: string }): { text: string; name: string } {
  const text = e.kind === "visit" ? historyVisitLabel(e.text) : e.text;
  return { text, name: e.kind === "visit" ? `Página: ${text}` : `Búsqueda: ${text}` };
}

/** Hora corta de una entrada: «hoy, 14:05», «ayer» o la fecha. */
export function historyWhen(at: number, now: number): string {
  const d = new Date(at);
  const today = new Date(now);
  const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (sameDay(d, today)) return `hoy, ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameDay(d, yesterday)) return `ayer, ${time}`;
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
}

/** Motivo por el que «Elemento padre» no hace nada, o null. */
export function parentBlocker(s: Pick<CaptureState, "picked" | "picking" | "parenting" | "phase" | "devtools">): string | null {
  if (s.phase !== "idle") return BUSY_REASON;
  if (s.devtools) return DEVTOOLS_TEXT;
  if (s.picking) return PICKING_REASON;
  if (s.parenting) return NAVIGATING_REASON_PARENT;
  return s.picked ? null : "Elige antes un elemento";
}
const NAVIGATING_REASON_PARENT = "Buscando el elemento padre…";

// ── Panel lateral del navegador (icono en la barra de herramientas, ruta de jerarquía y webs recientes) ──

export const BROWSER_TOOL_LABEL = "Navegador web";
export const BROWSER_TOOL_OPEN_TIP = "Abrir el navegador web para importar diseños";
export const BROWSER_TOOL_CLOSE_TIP = "Cerrar el navegador web";
export const BREADCRUMB_LABEL = "Jerarquía del elemento elegido";
export const BREADCRUMB_EMPTY_TEXT = "Elige un elemento para ver su jerarquía";
export const PICK_HINT_TEXT = "Pasa el ratón para ver qué es cada elemento · clic para elegir · Esc cancela";
export const RECENTS_LABEL = "Webs recientes";
export const RECENTS_EMPTY_TEXT = "Aún no has abierto ninguna web. Escribe una dirección o busca arriba.";
export const RECENTS_DELETE_FAILED_TEXT = "No se pudo quitar del historial. Inténtalo de nuevo.";
export const RECENTS_FOLDER_TIP = "Abre una carpeta de tu equipo con una web local (por ejemplo, un proyecto con index.html)";
export const RECENTS_HINT = "Escribe una dirección o busca arriba, o vuelve a una web reciente.";

/** Nombre legible de una etiqueta HTML (solo la etiqueta: nunca clase, id ni texto de la página). */
const ELEMENT_NAMES: Readonly<Record<string, string>> = Object.freeze({
  body: "Página",
  header: "Cabecera",
  nav: "Navegación",
  main: "Contenido principal",
  section: "Sección",
  article: "Artículo",
  aside: "Lateral",
  footer: "Pie",
  div: "Bloque",
  span: "Texto",
  p: "Párrafo",
  a: "Enlace",
  button: "Botón",
  img: "Imagen",
  picture: "Imagen",
  svg: "Icono",
  video: "Vídeo",
  canvas: "Lienzo",
  ul: "Lista",
  ol: "Lista",
  li: "Elemento de lista",
  form: "Formulario",
  input: "Campo",
  textarea: "Campo de texto",
  select: "Selector",
  label: "Etiqueta",
  table: "Tabla",
  thead: "Cabecera de tabla",
  tbody: "Cuerpo de tabla",
  tr: "Fila",
  td: "Celda",
  th: "Celda de cabecera",
  figure: "Figura",
  figcaption: "Pie de figura",
  blockquote: "Cita",
  dialog: "Diálogo",
  iframe: "Marco",
  hgroup: "Grupo de títulos",
  strong: "Texto",
  em: "Texto",
  small: "Texto",
  code: "Código",
  pre: "Código",
  hr: "Separador",
  details: "Desplegable",
  summary: "Resumen",
});

export function elementName(tag: string): string {
  const heading = /^h([1-6])$/.exec(tag);
  if (heading) return `Título ${heading[1]}`;
  if (Object.hasOwn(ELEMENT_NAMES, tag)) return ELEMENT_NAMES[tag]!;
  // Elementos personalizados (`<mi-boton>`): siempre llevan guion.
  return tag.includes("-") ? "Componente" : "Elemento";
}

/** Tamaño de la etiqueta de `capture:picked` («section · 640×480» → «640×480»), o null. */
export function pickedSize(label: string | null): string | null {
  const size = label?.split(" · ")[1];
  return size && /^\d+×\d+$/.test(size) ? size : null;
}

/** Paso de la ruta de jerarquía: nombre legible, etiqueta y cuántos niveles sube elegirlo (0 = el elegido). */
export interface CrumbItem {
  tag: string;
  name: string;
  levels: number;
}

export function crumbItems(path: readonly string[]): CrumbItem[] {
  return path.map((tag, i) => ({ tag, name: elementName(tag), levels: path.length - 1 - i }));
}

/** Tooltip de un paso: «Sección · <section>», y si se puede subir, cómo. */
export function crumbTip(item: CrumbItem, blocker: string | null): string {
  const base = `${item.name} · <${item.tag}>`;
  if (item.levels === 0) return `${base} · Elegido`;
  return blocker ? `${base}. ${blocker}` : `${base}. Clic para elegir este elemento`;
}

/** Entrada de «Webs recientes»: título (host o texto buscado) y detalle (ruta o «Búsqueda»). */
export function recentParts(e: { kind: "visit" | "search"; text: string }): { title: string; detail: string; name: string } {
  const { text, name } = historyEntryText(e);
  if (e.kind === "search") return { title: text, detail: "Búsqueda", name };
  const slash = text.indexOf("/");
  const host = slash === -1 ? text : text.slice(0, slash);
  const path = slash === -1 ? "" : text.slice(slash);
  return { title: host.replace(/^www\./, ""), detail: path && path !== "/" ? path : host, name };
}

/** Webs que caben en la portada del panel (el historial completo sigue en «Historial»). */
export const RECENTS_VISIBLE = 12;

/** Visitas más recientes primero, sin repetir la misma página; null mientras no ha llegado el historial. */
export function recentVisits<E extends { kind: "visit" | "search"; text: string }>(entries: readonly E[] | null, max = RECENTS_VISIBLE): E[] | null {
  if (entries === null) return null;
  const seen = new Set<string>();
  const out: E[] = [];
  for (const e of entries) {
    if (e.kind !== "visit" || seen.has(e.text)) continue;
    seen.add(e.text);
    out.push(e);
    if (out.length >= max) break;
  }
  return out;
}

// ── Resultado: capas editables o imagen ─────────────────────────────────────────────────────────────────────

export const OUTPUT_LABEL = "Importar como";
export const OUTPUT_OPTIONS: readonly { value: CaptureOutput; label: string; tip: string }[] = [
  { value: "layers", label: "Capas", tip: "Capas editables: textos, formas e imágenes que puedes modificar" },
  { value: "image", label: "Imagen", tip: "Imagen fija: una captura exacta de lo que ves" },
];

/** Texto del botón principal en reposo según la región y el resultado. */
export function importLabel(region: CaptureRegionKind, output: CaptureOutput): string {
  if (output === "image") return region === "page" ? "Capturar página entera" : region === "element" ? "Capturar elemento" : "Capturar lo visible";
  return region === "page" ? "Importar página entera" : region === "element" ? "Importar elemento" : "Importar lo visible";
}

/** La línea de disponibilidad solo se ve cuando dice algo útil (cargando, parcial, fallo); «disponible» va al lector. */
export const readinessVisible = (r: CaptureReadiness): boolean => r.phase !== "ready";

export const MAXIMIZE_LABEL = "Ampliar navegador";
export const RESTORE_LABEL = "Volver junto al lienzo";
export const PREPARE_LABEL = "Preparar contenido fuera de pantalla";
export const PREPARE_HINT = "Recorre la página para cargar contenido diferido antes de importarla entera.";
