/**
 * Ajustes generales del editor: preferencias locales de quien usa este navegador (tema del chrome, movimiento, zoom
 * con la rueda, paso de las flechas). Puro: sin DOM ni React. No viajan al servidor, no entran en documentos ni en
 * exportaciones y no hay claves: solo un JSON pequeño en `localStorage`, validado campo a campo al leer y al escribir.
 *
 * Añadir una preferencia (p. ej. el zoom con Z o las guías): tipo en `EditorPreferences`, valor en
 * `PREFERENCE_DEFAULTS` y validador en `FIELDS`. Un dato guardado sin el campo nuevo toma el predeterminado, así que
 * no hace falta subir `PREFERENCES_VERSION` salvo que cambie el significado de un campo existente.
 */

export type EditorTheme = "dark" | "light";
/** `system`: sigue a `prefers-reduced-motion` del sistema; `reduce`: siempre reducido. */
export type MotionPreference = "system" | "reduce";

export interface EditorPreferences {
  theme: EditorTheme;
  motion: MotionPreference;
  /** Invierte solo el zoom con ⌘/Ctrl + rueda (y el pellizco, que llega igual); nunca el pan ni el scroll. */
  invertZoom: boolean;
  /** Px de diseño que mueve cada flecha sobre la selección. */
  nudge: number;
  /** Px con Mayús + flecha. */
  nudgeShift: number;
}

export const PREFERENCES_KEY = "jav.editorPrefs";
export const PREFERENCES_VERSION = 1;
export const NUDGE_MIN = 0.1;
export const NUDGE_MAX = 1000;

export const PREFERENCE_DEFAULTS: Readonly<EditorPreferences> = Object.freeze({
  theme: "dark",
  motion: "system",
  invertZoom: false,
  nudge: 1,
  nudgeShift: 10,
});

export type PreferenceStorage = Pick<Storage, "getItem" | "setItem">;

const clampNudge = (n: number) => Math.round(Math.min(Math.max(n, NUDGE_MIN), NUDGE_MAX) * 100) / 100;

const nudgeField = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? clampNudge(v) : undefined);

/** Validador por campo: `undefined` = valor no admitido (se usa el predeterminado). */
const FIELDS: { [K in keyof EditorPreferences]: (v: unknown) => EditorPreferences[K] | undefined } = {
  theme: (v) => (v === "dark" || v === "light" ? v : undefined),
  motion: (v) => (v === "system" || v === "reduce" ? v : undefined),
  invertZoom: (v) => (typeof v === "boolean" ? v : undefined),
  nudge: nudgeField,
  nudgeShift: nudgeField,
};

const KEYS = Object.keys(FIELDS) as (keyof EditorPreferences)[];

/** Normaliza un objeto cualquiera: solo los campos conocidos, cada uno validado o con su predeterminado. */
export function normalizePreferences(input: unknown): EditorPreferences {
  const src = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const out = { ...PREFERENCE_DEFAULTS } as Record<keyof EditorPreferences, unknown>;
  for (const key of KEYS) {
    // Solo propiedades propias: `__proto__` de un JSON hostil no cuenta.
    if (!Object.prototype.hasOwnProperty.call(src, key)) continue;
    const value = FIELDS[key](src[key]);
    if (value !== undefined) out[key] = value;
  }
  return out as EditorPreferences;
}

/**
 * Lee el texto guardado. Sin datos, JSON roto o forma rara → predeterminados. Versiones sin `v`, anteriores o
 * futuras se migran campo a campo (lo que se entiende se conserva).
 */
export function parsePreferences(raw: string | null | undefined): EditorPreferences {
  if (!raw) return { ...PREFERENCE_DEFAULTS };
  try {
    return normalizePreferences(JSON.parse(raw));
  } catch {
    return { ...PREFERENCE_DEFAULTS };
  }
}

/** `available: false` = no hay almacenamiento o lanza (modo privado, política del navegador): se usan los predeterminados. */
export function readPreferences(storage: PreferenceStorage | null): { prefs: EditorPreferences; available: boolean } {
  if (!storage) return { prefs: { ...PREFERENCE_DEFAULTS }, available: false };
  try {
    return { prefs: parsePreferences(storage.getItem(PREFERENCES_KEY)), available: true };
  } catch {
    return { prefs: { ...PREFERENCE_DEFAULTS }, available: false };
  }
}

/** Guarda; `false` si no se pudo (sin almacenamiento, cuota, bloqueado). Nunca lanza. */
export function writePreferences(prefs: EditorPreferences, storage: PreferenceStorage | null): boolean {
  if (!storage) return false;
  try {
    storage.setItem(PREFERENCES_KEY, JSON.stringify({ v: PREFERENCES_VERSION, ...normalizePreferences(prefs) }));
    return true;
  } catch {
    return false;
  }
}

export interface PreferenceState {
  prefs: EditorPreferences;
  /** El último cambio quedó guardado en el navegador (si no, vale hasta recargar). */
  saved: boolean;
}

export interface PreferenceStore {
  get(): PreferenceState;
  subscribe(fn: () => void): () => void;
  set(patch: Partial<EditorPreferences>): void;
  reset(): void;
  /** Vuelve a leer el almacenamiento (evento `storage` de otra pestaña). */
  reload(): void;
}

const samePrefs = (a: EditorPreferences, b: EditorPreferences) => KEYS.every((k) => a[k] === b[k]);

/** Estado observable sobre un almacenamiento inyectable (en pruebas, uno en memoria o uno que lanza). */
export function createPreferenceStore(storage: PreferenceStorage | null): PreferenceStore {
  const first = readPreferences(storage);
  let state: PreferenceState = { prefs: first.prefs, saved: first.available };
  const listeners = new Set<() => void>();
  const emit = (next: PreferenceState) => {
    state = next;
    listeners.forEach((fn) => fn());
  };
  const apply = (prefs: EditorPreferences) => {
    if (samePrefs(prefs, state.prefs)) return;
    emit({ prefs, saved: writePreferences(prefs, storage) });
  };
  return {
    get: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    set: (patch) => apply(normalizePreferences({ ...state.prefs, ...patch })),
    reset: () => apply({ ...PREFERENCE_DEFAULTS }),
    reload() {
      const r = readPreferences(storage);
      if (!samePrefs(r.prefs, state.prefs)) emit({ prefs: r.prefs, saved: r.available });
    },
  };
}

/** ¿Hay que reducir el movimiento del chrome? La opción explícita gana; «Según el sistema» sigue al SO. */
export function effectiveReducedMotion(motion: MotionPreference, systemReduces: boolean): boolean {
  return motion === "reduce" || systemReduces;
}

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** Desplazamiento de la selección con una flecha (con o sin Mayús) según las preferencias; `null` si no es flecha. */
export function nudgeDelta(key: string, shift: boolean, prefs: Pick<EditorPreferences, "nudge" | "nudgeShift">): { dx: number; dy: number } | null {
  const dir = ARROWS[key];
  if (!dir) return null;
  const step = shift ? prefs.nudgeShift : prefs.nudge;
  // `+ 0` evita el -0 de multiplicar 0 por un paso negativo… o por -1.
  return { dx: dir[0] * step + 0, dy: dir[1] * step + 0 };
}

/** Texto del campo de paso → número válido (coma o punto decimal, acotado), o `null` si no vale. */
export function parseNudgeInput(raw: string): number | null {
  const t = raw.trim().replace(",", ".");
  if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? clampNudge(n) : null;
}

/** Color de `<meta name="theme-color">` (barra del navegador / ventana) para cada tema: = `--color-canvas`. */
export const THEME_COLOR: Record<EditorTheme, string> = { dark: "#101014", light: "#f3f3f6" };

/**
 * Atributos que el chrome lee en `<body>`: `data-jav-theme` (tokens de styles.css) y `data-jav-motion` (reduce las
 * transiciones del chrome, nunca las del diseño). En `<body>` y no en `<html>`: la captura del documento toma su
 * fondo por defecto de `--color-canvas` de `<html>`, que así no cambia con el tema del editor.
 */
export function chromeAttributes(prefs: Pick<EditorPreferences, "theme" | "motion">, systemReduces: boolean): { javTheme: EditorTheme; javMotion: "reduce" | "full"; themeColor: string } {
  return {
    javTheme: prefs.theme,
    javMotion: effectiveReducedMotion(prefs.motion, systemReduces) ? "reduce" : "full",
    themeColor: THEME_COLOR[prefs.theme],
  };
}
