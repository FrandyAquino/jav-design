import {
  chromeAttributes,
  createPreferenceStore,
  effectiveReducedMotion,
  PREFERENCES_KEY,
  type EditorPreferences,
  type PreferenceState,
  type PreferenceStorage,
} from "../lib/editorPreferences.ts";

/**
 * Ajustes generales en el editor: un único almacén sobre `localStorage` (si el navegador lo deja) que aplica el tema y
 * el movimiento a `<body>` al momento, sigue a `prefers-reduced-motion` del sistema y a lo que guarde otra pestaña.
 * También guarda si el diálogo de Ajustes generales está abierto (externo, como `assets.ts`, para no tocar el store).
 */

function browserStorage(): PreferenceStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    // Acceder a `localStorage` ya lanza con el almacenamiento bloqueado.
    return null;
  }
}

const store = createPreferenceStore(browserStorage());

const motionQuery = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

export const getPreferences = (): PreferenceState => store.get();
export const subscribePreferences = store.subscribe;
export const setPreferences = (patch: Partial<EditorPreferences>): void => store.set(patch);
export const resetPreferences = (): void => store.reset();

/** Preferencias de ahora (para quien lee al vuelo: atajos, rueda). */
export const currentPreferences = (): EditorPreferences => store.get().prefs;

export const systemReducesMotion = (): boolean => motionQuery?.matches ?? false;

/** ¿El chrome debe reducir el movimiento ahora? Para animaciones en JS (scroll suave, seguir al agente…). */
export const prefersReducedMotion = (): boolean => effectiveReducedMotion(store.get().prefs.motion, systemReducesMotion());

function applyToDom() {
  if (typeof document === "undefined" || !document.body) return;
  const a = chromeAttributes(store.get().prefs, systemReducesMotion());
  document.body.dataset.javTheme = a.javTheme;
  document.body.dataset.javMotion = a.javMotion;
  document.body.dataset.accent = "jav";
  document.documentElement.dataset.theme = a.javTheme;
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute("content", a.themeColor);
}

let installed = false;

/** Engancha DOM, sistema y otras pestañas. Idempotente: se llama al importar este módulo, antes del primer render. */
export function installPreferences(): () => void {
  if (installed || typeof window === "undefined") return () => {};
  installed = true;
  applyToDom();
  const off = store.subscribe(applyToDom);
  const onMotion = () => applyToDom();
  motionQuery?.addEventListener("change", onMotion);
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === PREFERENCES_KEY) store.reload();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    installed = false;
    off();
    motionQuery?.removeEventListener("change", onMotion);
    window.removeEventListener("storage", onStorage);
  };
}

// Antes del primer render: sin parpadeo del tema oscuro al recargar con el claro.
installPreferences();

let open = false;
let opener: HTMLElement | null = null;
const dialogListeners = new Set<() => void>();

export const isGeneralSettingsOpen = (): boolean => open;
export const generalSettingsOpener = (): HTMLElement | null => opener;

export function subscribeGeneralSettings(fn: () => void): () => void {
  dialogListeners.add(fn);
  return () => void dialogListeners.delete(fn);
}

/** Abre el diálogo; el foco vuelve a `from` (o a lo enfocado ahora) al cerrar. */
export function openGeneralSettings(from?: HTMLElement | null): void {
  if (open) return;
  opener = from ?? (typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null);
  open = true;
  dialogListeners.forEach((fn) => fn());
}

export function closeGeneralSettings(): void {
  if (!open) return;
  open = false;
  dialogListeners.forEach((fn) => fn());
  const back = opener;
  opener = null;
  if (back?.isConnected) back.focus();
}
