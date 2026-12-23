// Modelo puro de las entradas y los ajustes del navegador de captura (spec 066 · fase 2, F2-T12). Sin React ni red:
// textos fijos, motivos de bloqueo y la confirmación en dos clics de «Cerrar sesión y borrar datos». Lo prueba
// tests/editor/features/capture/captureSettingsModel.test.ts.
import type { CaptureBrowserState } from "../../../core/editorProtocol.ts";
import { CaptureRequestError } from "../../services/captureClient.ts";
import { CAPTURE_SEARCH_ENGINES, searchEngineLabel, type CaptureSearchEngine } from "../../../core/web/captureSearch.ts";

export const CAPTURE_MENU_LABEL = "Capturar web…";
export const CAPTURE_MENU_TIP = "Abre un navegador para capturar lo que ves como capas";
export const CAPTURE_BUSY_REASON = "Ya hay una captura en curso";
const OFFLINE = "Sin conexión con el servidor Jav";

/** Motivo por el que «Capturar web…» no se puede lanzar ahora (menú Documentos y paleta ⌘K), o null. */
export function captureBlockedReason(connected: boolean, phase: "idle" | "countdown" | "running"): string | null {
  if (!connected) return OFFLINE;
  return phase === "idle" ? null : CAPTURE_BUSY_REASON;
}

// ── Sección «Navegador de captura» de Ajustes › General ───────────────────────────────────────

export const CAPTURE_SECTION_TITLE = "Navegador de captura";
export const CAPTURE_SECTION_DESCRIPTION = "Controla si el navegador de captura recuerda tus inicios de sesión y su historial.";
export const CAPTURE_SECTION_TERMS = "captura navegador sesiones cookies historial búsquedas visitas";
export const REMEMBER_TITLE = "Recordar sesiones";
export const REMEMBER_TIP = "Guarda en este equipo cookies, inicios de sesión y, en el escritorio, las búsquedas y visitas elegibles del navegador de captura, separados de tu Chrome.";
export const REMEMBER_HELP = "Al apagarlo no se borra lo guardado. Para eliminarlo, usa «Cerrar sesión y borrar datos».";
export const REMEMBER_PENDING = "Se aplicará la próxima vez que abras el navegador de captura.";
export const CLEAR_TITLE = "Datos del navegador";
export const CLEAR_LABEL = "Cerrar sesión y borrar datos";
export const CLEAR_CONFIRM_LABEL = "Confirmar borrado";
export const CLEAR_BUSY_LABEL = "Borrando…";
export const CLEAR_DONE_TEXT = "Datos borrados";
export const CLEAR_HELP = "Borra cookies, sesiones, búsquedas y visitas guardadas del navegador de captura.";
export const CLEAR_CONFIRM_HINT = "Pulsa otra vez para borrar. No se puede deshacer.";
export const CLEAR_HELP_OPEN = "Se cerrará el navegador de captura.";
export const SETTINGS_LOADING = "Leyendo los ajustes…";
export const SETTINGS_LOAD_FAILED = "No se pudieron leer los ajustes del navegador de captura.";
export const SETTINGS_SAVE_FAILED = "No se pudo guardar el ajuste; vuelve a intentarlo.";
export const CLEAR_FAILED = "No se pudieron borrar los datos; vuelve a intentarlo.";
export const RETRY_LABEL = "Reintentar";

/** Plazo de la confirmación y del texto de estado (ambos, en el mismo sitio). */
export const CLEAR_WINDOW_MS = 4000;

/** Navegador abierto o abriéndose: lo que cambia las ayudas. */
export const isBrowserOpen = (browser: CaptureBrowserState): boolean => browser === "open" || browser === "opening";

/** Ayuda bajo «Recordar sesiones»: la fija, más el aviso de «próxima apertura» si se cambió con el navegador abierto. */
export function rememberHelp(pendingRemember: boolean | null): string {
  return pendingRemember === null ? REMEMBER_HELP : `${REMEMBER_HELP} ${REMEMBER_PENDING}`;
}

export function clearHelp(browserOpen: boolean): string {
  return browserOpen ? `${CLEAR_HELP} ${CLEAR_HELP_OPEN}` : CLEAR_HELP;
}

/** Texto fijo de un rechazo: el del servidor si es de la captura (p. ej. `otherOwner`), si no el genérico. */
export function settingsErrorText(err: unknown, fallback: string): string {
  return err instanceof CaptureRequestError && err.message ? err.message : fallback;
}

export type ClearPhase = "idle" | "confirm" | "clearing" | "done";
export type ClearEvent = "click" | "expire" | "ok" | "fail";

/**
 * Confirmación en dos clics en el mismo sitio (no hay deshacer): `click` en reposo pide confirmar; `expire` (4 s)
 * vuelve a reposo o quita el «Datos borrados»; `click` en confirmar empieza a borrar; `ok` muestra el estado y
 * `fail` vuelve a reposo (el texto del error lo pone la vista). Clics durante el borrado no hacen nada.
 */
export function reduceClear(phase: ClearPhase, event: ClearEvent): ClearPhase {
  switch (event) {
    case "click":
      return phase === "idle" || phase === "done" ? "confirm" : phase === "confirm" ? "clearing" : phase;
    case "expire":
      return phase === "confirm" || phase === "done" ? "idle" : phase;
    case "ok":
      return phase === "clearing" ? "done" : phase;
    case "fail":
      return phase === "clearing" ? "idle" : phase;
  }
}

/** Etiqueta del botón por fase: «Datos borrados» es texto de estado, no del botón (vuelve a su etiqueta). */
export function clearLabel(phase: ClearPhase): string {
  return phase === "confirm" ? CLEAR_CONFIRM_LABEL : phase === "clearing" ? CLEAR_BUSY_LABEL : CLEAR_LABEL;
}

/** ¿Hay un plazo de 4 s corriendo en esta fase? (la vista arma un único temporizador por fase). */
export const clearHasTimer = (phase: ClearPhase): boolean => phase === "confirm" || phase === "done";

// ── Navegador integrado: buscador de la barra ──
export const ENGINE_TITLE = "Buscador";
export const ENGINE_HELP = "Lo que escribas en la barra del navegador de captura y no sea una dirección se busca aquí.";
/** Opciones del selector (lista cerrada de `core/web/captureSearch.ts`). */
export const ENGINE_OPTIONS: readonly { value: CaptureSearchEngine; label: string }[] = CAPTURE_SEARCH_ENGINES.map((value) => ({ value, label: searchEngineLabel(value) }));
