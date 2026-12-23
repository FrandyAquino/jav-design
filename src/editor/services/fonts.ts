// Carga de fuentes del editor (spec 011 · T10): Google Fonts vía el servidor local y fuentes propias del documento.
// Contrato para el Inspector (T11) y el selector (T12): `useFontStatus`, `ensureGoogleFont`, `ensurePreview`,
// `syncDocumentFonts`, `waitForFonts`. El catálogo de Google se importa con `import()` y solo si hace falta.
import { useEffect, useSyncExternalStore } from "react";
import type { JavDocument } from "../../core/model/types.ts";
import { resolveValue } from "../../core/render/resolve.ts";
import { DEFAULT_FONT } from "../../core/render/style.ts";
import { documentFamilies, documentFontFaceCss, familyOfCss, googleSlugsToLoad, needsGoogleCatalog, scopePreviewCss } from "../lib/fontFaces.ts";
import { useEditor } from "../state/store.ts";
import { readFontUsage } from "../lib/fontUsage.ts";
import type { UsedFont } from "../../core/render/typography.ts";

export type FontStatus = "ready" | "loading" | "offline" | "missing" | "unknown" | "default";

type LoadState = "loading" | "ready" | "offline" | "not-found";

const SLUG = /^[a-z0-9-]{1,64}$/;
const RETRY_MS = 60_000;
const DOC_STYLE_ID = "jav-doc-fonts";
/** Inter va empaquetada (`@fontsource-variable/inter`): nunca se pide a Google. */
const BUNDLED = new Set(["inter"]);

// ── Estado (fuera de React; los componentes se suscriben con `useFontStatus`) ─────────

const full = new Map<string, LoadState>();
const pending = new Map<string, Promise<void>>();
const previews = new Map<string, Promise<boolean>>();
/** Slugs de Google que usa el documento ahora mismo: su vista previa no debe mezclarse con la hoja completa. */
let inUse = new Set<string>();
/** Familias propias vistas en esta sesión: si desaparecen del documento, su estado es «missing». */
const seenOwn = new Set<string>();
const listeners = new Set<() => void>();
function emit() {
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

type Catalog = {
  googleFont: (family: string) => { slug: string } | undefined;
  usedFonts: (doc: JavDocument) => ReadonlyMap<string, UsedFont>;
};
let catalog: Catalog | null = null;
let catalogLoading: Promise<Catalog> | null = null;

/** Catálogo de Google + `usedFonts` (que lo importa): un chunk aparte, cargado una sola vez. */
function loadCatalog(): Promise<Catalog> {
  catalogLoading ??= Promise.all([import("../../core/render/googleFonts.ts"), import("../../core/render/typography.ts")]).then(([g, t]) => {
    catalog = { googleFont: g.googleFont, usedFonts: t.usedFonts };
    emit();
    return catalog;
  });
  return catalogLoading;
}

let retryTimer: ReturnType<typeof setTimeout> | null = null;
let onlineBound = false;

function retryOffline() {
  retryTimer = null;
  for (const [slug, state] of full) if (state === "offline") loadFull(slug, true);
}

function scheduleRetry() {
  if (typeof window === "undefined") return;
  if (!onlineBound) {
    onlineBound = true;
    window.addEventListener("online", retryOffline);
  }
  if (retryTimer === null) retryTimer = setTimeout(retryOffline, RETRY_MS);
}

function styleFor(attr: string, slug: string): HTMLStyleElement | null {
  return document.head.querySelector<HTMLStyleElement>(`style[${attr}="${slug}"]`);
}

function insertStyle(attr: string, slug: string, css: string) {
  const el = styleFor(attr, slug) ?? document.createElement("style");
  el.setAttribute(attr, slug);
  el.textContent = css;
  if (!el.isConnected) document.head.appendChild(el);
}

function dropPreview(slug: string) {
  styleFor("data-jav-font-preview", slug)?.remove();
  previews.delete(slug);
}

type Fetched = { css: string } | { reason: "offline" | "not-found" };

async function fetchCss(slug: string, preview: boolean): Promise<Fetched> {
  try {
    const res = await fetch(`/api/fonts/google/${slug}.css${preview ? "?preview=1" : ""}`, { credentials: "same-origin" });
    if (res.ok) return { css: await res.text() };
    return { reason: res.status === 404 ? "not-found" : "offline" };
  } catch {
    // Servidor caído o sin red: se reintenta igual que un 503.
    return { reason: "offline" };
  }
}

/** Espera (sin lanzar) a que el navegador baje la familia; con `unicode-range`, al menos el subconjunto latino. */
async function loadFace(font: string, text?: string) {
  try {
    await document.fonts.load(font, text);
    return true;
  } catch {
    /* una cara rota no impide pintar con la reserva */
    return false;
  }
}

/**
 * Pide al servidor la hoja de una familia de Google (`/api/fonts/google/<slug>.css`) y la inserta como
 * `<style data-jav-font="slug">` (html-to-image lee sus reglas en las capturas). Idempotente; sin red
 * queda «offline» y se reintenta al volver `online` y cada 60 s.
 */
export function ensureGoogleFont(slug: string): void {
  loadFull(slug, false);
}

function loadFull(slug: string, retry: boolean): void {
  if (!SLUG.test(slug) || BUNDLED.has(slug)) return;
  const state = full.get(slug);
  if (state === "ready" || state === "loading" || state === "not-found" || (state === "offline" && !retry)) return;
  full.set(slug, "loading");
  emit();
  const p = (async () => {
    const got = await fetchCss(slug, false);
    if ("reason" in got) {
      full.set(slug, got.reason);
      if (got.reason === "offline") scheduleRetry();
      return;
    }
    insertStyle("data-jav-font", slug, got.css);
    // La hoja completa cubre también los glifos de la vista previa.
    dropPreview(slug);
    const family = familyOfCss(got.css);
    if (family) await loadFace(`16px "${family}"`);
    full.set(slug, "ready");
  })().finally(() => {
    pending.delete(slug);
    emit();
  });
  pending.set(slug, p);
}

/**
 * Vista previa para el selector (`?preview=1`: solo los glifos del nombre de la familia, pocos KB).
 * `true` si la familia ya se puede pintar con su fuente (vista previa u hoja completa cargada).
 * La vista previa queda acotada con `unicode-range` a esos caracteres, así que el selector puede pintar
 * el nombre con `fontFamily: "<familia>"` sin estropear los textos del canvas.
 */
export function ensurePreview(slug: string): Promise<boolean> {
  if (!SLUG.test(slug)) return Promise.resolve(false);
  if (BUNDLED.has(slug) || full.get(slug) === "ready") return Promise.resolve(true);
  // Una familia que usa el documento se pinta solo con su hoja completa (si no, mezclaría glifos).
  if (inUse.has(slug)) return pending.get(slug)?.then(() => full.get(slug) === "ready") ?? Promise.resolve(false);
  const known = previews.get(slug);
  if (known) return known;
  const p = (async () => {
    const got = await fetchCss(slug, true);
    if ("reason" in got) {
      // Sin red: se puede volver a pedir más tarde (al desplazar la lista otra vez).
      previews.delete(slug);
      return false;
    }
    const family = familyOfCss(got.css);
    if (!family || full.get(slug) === "ready" || inUse.has(slug)) return full.get(slug) === "ready";
    insertStyle("data-jav-font-preview", slug, scopePreviewCss(got.css, family));
    await loadFace(`16px "${family}"`, family);
    return true;
  })();
  previews.set(slug, p);
  return p;
}

let lastFonts: JavDocument["fonts"] | null = null;
let lastDoc: JavDocument | null = null;

function syncOwnFonts(doc: JavDocument) {
  // Identidad del registro: los deltas que no tocan `fonts` lo conservan y no se regenera la hoja.
  if (doc.fonts === lastFonts) return;
  lastFonts = doc.fonts;
  for (const f of documentFamilies(doc)) seenOwn.add(f.toLowerCase());
  const css = documentFontFaceCss(doc.fonts);
  let el = document.getElementById(DOC_STYLE_ID) as HTMLStyleElement | null;
  if (!css) {
    el?.remove();
  } else {
    if (!el) {
      el = document.createElement("style");
      el.id = DOC_STYLE_ID;
      document.head.appendChild(el);
    }
    if (el.textContent !== css) el.textContent = css;
  }
  emit();
}

function syncGoogle(doc: JavDocument, cat: Catalog) {
  if (doc !== lastDoc) return; // llegó otro documento mientras cargaba el catálogo
  const slugs = googleSlugsToLoad(doc, (family) => cat.googleFont(family)?.slug, readFontUsage(doc, cat.usedFonts));
  inUse = new Set(slugs);
  for (const slug of slugs) {
    if (full.get(slug) !== "ready") dropPreview(slug);
    ensureGoogleFont(slug);
  }
}

/**
 * Pone al día las fuentes del documento: `<style id="jav-doc-fonts">` con un `@font-face` en `data:` por
 * archivo propio (solo si cambia `doc.fonts`) y las hojas de Google de las familias usadas.
 */
export function syncDocumentFonts(doc: JavDocument): void {
  if (typeof document === "undefined") return;
  lastDoc = doc;
  syncOwnFonts(doc);
  if (catalog) return syncGoogle(doc, catalog);
  if (!needsGoogleCatalog(doc)) {
    inUse = new Set();
    return;
  }
  loadCatalog().then(
    (cat) => syncGoogle(doc, cat),
    (err) => console.warn("[jav] no se pudo cargar el catálogo de fuentes", err),
  );
}

const sameFamily = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function statusOf(doc: JavDocument | null, family: string | undefined): FontStatus {
  if (family === undefined || family === "") return "default";
  const resolved = doc ? resolveValue(doc, family) : family;
  if (typeof resolved !== "string" || resolved === "" || resolved.startsWith("$")) return "unknown";
  if (doc && documentFamilies(doc).some((f) => sameFamily(f, resolved))) return "ready";
  if (sameFamily(resolved, DEFAULT_FONT)) return "default";
  if (seenOwn.has(resolved.toLowerCase())) return "missing";
  if (!catalog) return "loading";
  const slug = catalog.googleFont(resolved)?.slug;
  if (!slug) return "unknown";
  const state = full.get(slug);
  if (state === undefined) return "loading";
  if (state === "not-found") return "unknown";
  return state;
}

/**
 * Estado de carga de una familia (`$variable` incluida, con los modos predeterminados):
 * `default` Inter o sin familia · `ready` cargada o propia · `loading` pidiéndose · `offline` sin red ni
 * caché (se ve la reserva) · `missing` propia que se quitó del documento · `unknown` ni Google ni propia.
 */
export function useFontStatus(family: string | undefined): FontStatus {
  const doc = useEditor((s) => s.doc);
  // Pedir catálogo y hoja va en un efecto: `getSnapshot` (statusOf) debe ser puro.
  useEffect(() => {
    if (!family) return;
    const resolved = doc ? resolveValue(doc, family) : family;
    if (typeof resolved !== "string" || resolved === "" || resolved.startsWith("$") || sameFamily(resolved, DEFAULT_FONT)) return;
    if (doc && documentFamilies(doc).some((f) => sameFamily(f, resolved))) return;
    // El texto la usa pero aún no se ha pedido (p. ej. justo al elegirla): se pide ya.
    loadCatalog().then(
      (cat) => {
        const slug = cat.googleFont(resolved)?.slug;
        if (slug && !full.has(slug)) ensureGoogleFont(slug);
      },
      () => {},
    );
  }, [doc, family]);
  return useSyncExternalStore(
    subscribe,
    () => statusOf(doc, family),
    (): FontStatus => "default",
  );
}

const delay = (ms: number) => new Promise<"timeout">((r) => setTimeout(() => r("timeout"), Math.max(0, ms)));

/**
 * Espera (como mucho `timeoutMs`) a que estén cargadas las fuentes de los textos de `root`: primero las
 * hojas de Google en curso y luego `document.fonts.load` de cada familia/peso/estilo con sus caracteres.
 * Nunca lanza: pasado el plazo se captura con la reserva.
 */
export async function waitForFonts(root: HTMLElement, timeoutMs = 3000): Promise<boolean> {
  if (typeof document === "undefined" || !document.fonts) return false;
  const deadline = performance.now() + timeoutMs;
  const left = () => deadline - performance.now();
  // La primera captura desde Inicio puede llegar antes de que syncDocumentFonts
  // haya resuelto el catálogo y registrado sus hojas en pending.
  if (!catalog && catalogLoading && lastDoc && needsGoogleCatalog(lastDoc)) {
    const ready = await Promise.race([catalogLoading.then(() => true, () => false), delay(left())]);
    if (ready !== true) return false;
  }
  const sheets = [...pending.values()];
  if (sheets.length && await Promise.race([Promise.allSettled(sheets), delay(left())]) === "timeout") return false;

  const faces = new Map<string, Set<string>>();
  const texts = [root, ...root.querySelectorAll<HTMLElement>('[data-jav-type="text"]')];
  for (const el of texts) {
    if (el !== root && !el.isConnected) continue;
    const cs = getComputedStyle(el);
    const first = cs.fontFamily.split(",")[0]?.trim();
    if (!first) continue;
    const key = `${cs.fontStyle} ${cs.fontWeight} 16px ${first}`;
    const chars = faces.get(key) ?? new Set<string>();
    // Con `unicode-range` solo se bajan los subconjuntos de los caracteres pedidos.
    for (const c of (el.textContent ?? "").slice(0, 400)) if (chars.size < 200) chars.add(c);
    faces.set(key, chars);
  }
  const loads = [...faces].map(([font, chars]) => loadFace(font, chars.size ? [...chars].join("") : undefined));
  const result = await Promise.race([Promise.all([...loads, document.fonts.ready]), delay(left())]);
  return result !== "timeout" && !result.includes(false);
}
