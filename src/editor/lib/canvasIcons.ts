import { useEffect, useSyncExternalStore } from "react";
import { ICON_SET_INFO, loadIconGlyph, preloadIconGlyphs, type IconGlyph, type IconResolver, type IconSetId } from "../../core/render/iconSets.ts";
import { iconRefsIn } from "../../core/render/iconRefs.ts";
import type { JavDocument, JavNode } from "../../core/model/types.ts";

/**
 * Glifos de los nodos `icon` del canvas (spec 033 · D8), de las tres familias, desde los fragmentos de datos de
 * `core/render/iconSets.ts` (chunks diferidos, en caché). Los iconos del chrome del editor siguen con imports
 * nombrados de lucide-react; esto es solo para el lienzo, el selector y la exportación.
 */

/** Glifo de respaldo si la carga falla tras los reintentos: `circle-question-mark` de Lucide, siempre en el bundle. */
export const FALLBACK_GLYPH: IconGlyph = {
  viewBox: "0 0 24 24",
  mode: "stroke",
  paths: ["M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0z", "M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3", "M12 17h.01"],
};

/** Atributo que lleva el contenedor de un icono mientras su fragmento carga. */
export const ICON_PENDING_ATTR = "data-jav-icon-pending";

/** Clave de caché: la familia forma parte de ella (`house` de Lucide ≠ `house` de Phosphor). */
export const canvasIconKey = (set: IconSetId, name: string | undefined): string => `${set}\n${name?.trim() ?? ""}`;

const loaded = new Map<string, IconGlyph>();
const pending = new Map<string, Promise<IconGlyph>>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** Reintentos por icono tras una carga fallida (chunk no disponible…): luego queda `FALLBACK_GLYPH`. */
const MAX_RETRIES = 2;
const failures = new Map<string, number>();
/** Fallaron en su último intento: se pinta el de respaldo (sin cachearlo) hasta que un montaje reintente. */
const failed = new Set<string>();

/** Glifo del nombre en su familia; inexistente o vacío → la reserva de la familia. Rechaza si falla la carga. */
async function resolveGlyph(set: IconSetId, name: string): Promise<IconGlyph> {
  const glyph = name ? await loadIconGlyph(set, name) : null;
  return glyph ?? (await loadIconGlyph(set, ICON_SET_INFO[set].fallback)) ?? FALLBACK_GLYPH;
}

/** Carga (una sola vez) el glifo; nunca rechaza. Un fallo da `FALLBACK_GLYPH` sin cachearlo hasta `MAX_RETRIES`. */
export function loadCanvasIcon(set: IconSetId, name: string | undefined): Promise<IconGlyph> {
  const key = canvasIconKey(set, name);
  const done = loaded.get(key);
  if (done) return Promise.resolve(done);
  let p = pending.get(key);
  if (!p) {
    p = Promise.resolve()
      .then(() => resolveGlyph(set, name?.trim() ?? ""))
      .then((glyph) => {
        loaded.set(key, glyph);
        failures.delete(key);
        failed.delete(key);
        return glyph;
      })
      .catch(() => {
        const n = (failures.get(key) ?? 0) + 1;
        failures.set(key, n);
        if (n > MAX_RETRIES) loaded.set(key, FALLBACK_GLYPH);
        else failed.add(key);
        return FALLBACK_GLYPH;
      })
      .then((glyph) => {
        pending.delete(key);
        notify();
        return glyph;
      });
    pending.set(key, p);
  }
  return p;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Síncrono: el glifo ya cargado (o el de respaldo tras un fallo); null mientras carga. */
export function canvasIconIfLoaded(set: IconSetId, name: string | undefined): IconGlyph | null {
  const key = canvasIconKey(set, name);
  return loaded.get(key) ?? (failed.has(key) ? FALLBACK_GLYPH : null);
}

/**
 * Glifo de un icono del documento. `null` mientras carga (el contenedor reserva el tamaño); un nombre inexistente
 * da la reserva de su familia y una carga fallida, `FALLBACK_GLYPH`.
 */
export function useCanvasIcon(set: IconSetId, name: string | undefined): IconGlyph | null {
  const key = canvasIconKey(set, name);
  const glyph = useSyncExternalStore(subscribe, () => canvasIconIfLoaded(set, name));
  useEffect(() => {
    if (loaded.has(key) || pending.has(key)) return;
    // Un fallo anterior se reintenta en este montaje (hasta MAX_RETRIES): mientras, vuelve a "cargando".
    if (failed.delete(key)) notify();
    void loadCanvasIcon(set, name);
    // `key` ya incluye familia y nombre.
  }, [key]);
  return glyph;
}

/**
 * Resolutor para exportar (spec 033 · D9): precarga los glifos de Material y Phosphor que pinta `roots`. Sin
 * ninguno devuelve `undefined` (la exportación de solo Lucide no lo necesita y sale igual que siempre).
 */
export async function exportIconResolver(doc: JavDocument, roots: readonly JavNode[]): Promise<IconResolver | undefined> {
  const refs = iconRefsIn(doc, roots).filter((r) => r.set !== "lucide");
  return refs.length ? preloadIconGlyphs(refs) : undefined;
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
