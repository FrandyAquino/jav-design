import { CircleQuestionMark, type LucideIcon } from "lucide-react";
import dynamicIconImports from "lucide-react/dynamicIconImports";
import { useEffect, useSyncExternalStore } from "react";

/**
 * Iconos de los nodos `icon` del canvas, cargados bajo demanda (un chunk por icono).
 * Los iconos del chrome del editor siguen con imports nombrados; esto es solo para el lienzo.
 */

type Loader = () => Promise<{ default: LucideIcon }>;
const LOADERS = dynamicIconImports as unknown as Record<string, Loader>;

/** Icono de respaldo para nombres vacíos, inexistentes o cargas fallidas (siempre en el bundle). */
export const FallbackIcon: LucideIcon = CircleQuestionMark;

/** Atributo que lleva el contenedor de un icono mientras su chunk carga. */
export const ICON_PENDING_ATTR = "data-jav-icon-pending";

// "circle-help", "CircleHelp", "circle_help" y "circle help" → "circlehelp".
const squash = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

let index: Map<string, string> | null = null;
function lookup(): Map<string, string> {
  if (!index) {
    index = new Map();
    for (const key of Object.keys(LOADERS)) {
      const k = squash(key);
      if (!index.has(k)) index.set(k, key);
    }
  }
  return index;
}

/** Clave kebab de lucide (incluye alias) o `null` si el nombre no existe. */
export function iconLoaderKey(name: string | undefined): string | null {
  if (!name) return null;
  return lookup().get(squash(name)) ?? null;
}

const loaded = new Map<string, LucideIcon>();
const pending = new Map<string, Promise<LucideIcon>>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** Reintentos por icono tras una carga fallida (chunk no disponible, red…): luego queda el de respaldo. */
const MAX_RETRIES = 2;
const failures = new Map<string, number>();
/** Fallaron en su último intento: se pinta el de respaldo (sin cachearlo) hasta que un montaje reintente. */
const failed = new Set<string>();

/**
 * Carga (una sola vez) el icono de la clave; nunca rechaza. Si falla, devuelve el de respaldo sin
 * cachearlo: el siguiente montaje lo reintenta, hasta `MAX_RETRIES` veces (luego sí queda el de respaldo).
 */
export function loadIcon(key: string): Promise<LucideIcon> {
  const done = loaded.get(key);
  if (done) return Promise.resolve(done);
  let p = pending.get(key);
  if (!p) {
    // Promise.resolve().then(…) también recoge un fallo síncrono del loader.
    p = Promise.resolve()
      .then(() => LOADERS[key]())
      .then((m) => {
        const Icon = m?.default;
        if (typeof Icon !== "function" && typeof Icon !== "object") throw new Error("módulo de icono sin default");
        loaded.set(key, Icon);
        failures.delete(key);
        failed.delete(key);
        return Icon;
      })
      .catch(() => {
        const n = (failures.get(key) ?? 0) + 1;
        failures.set(key, n);
        if (n > MAX_RETRIES) loaded.set(key, FallbackIcon);
        else failed.add(key);
        return FallbackIcon;
      })
      .then((Icon) => {
        pending.delete(key);
        notify();
        return Icon;
      });
    pending.set(key, p);
  }
  return p;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/**
 * Componente del icono para un nombre del documento. Devuelve `null` mientras carga
 * (el contenedor reserva el tamaño); nombres inexistentes dan el icono de respaldo al momento.
 */
export function useCanvasIcon(name: string | undefined): LucideIcon | null {
  const key = iconLoaderKey(name);
  const Icon = useSyncExternalStore(subscribe, () => (key ? loaded.get(key) ?? (failed.has(key) ? FallbackIcon : null) : FallbackIcon));
  useEffect(() => {
    if (!key || loaded.has(key) || pending.has(key)) return;
    // Un fallo anterior se reintenta en este montaje (hasta MAX_RETRIES): mientras, vuelve a "cargando".
    if (failed.delete(key)) notify();
    void loadIcon(key);
  }, [key]);
  return Icon;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
// rAF no corre en pestañas ocultas: el temporizador evita quedarse colgado.
const nextFrame = () => Promise.race([new Promise<void>((r) => requestAnimationFrame(() => r())), sleep(50)]);

/**
 * Espera a que ningún icono dentro de `root` esté cargando (incluido el propio `root`).
 * Tope de `timeoutMs`: al vencer devuelve `false` y la captura sigue con lo que haya.
 */
export async function waitForIcons(root: Element, timeoutMs = 4000): Promise<boolean> {
  const sel = `[${ICON_PENDING_ATTR}]`;
  const busy = () => root.matches(sel) || root.querySelector(sel) !== null;
  const deadline = performance.now() + timeoutMs;
  while (busy()) {
    if (performance.now() > deadline) return false;
    await Promise.race([Promise.all(pending.values()), sleep(50)]);
    // La carga ya resolvió; un frame para que React pinte el SVG.
    await nextFrame();
  }
  return true;
}
