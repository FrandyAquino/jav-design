import { Moon, Sun } from "lucide-react";
import { useEffect, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from "react";
import { flushSync } from "react-dom";
import type { EditorTheme } from "../lib/editorPreferences.ts";
import { getPreferences, prefersReducedMotion, setPreferences, subscribePreferences } from "../state/editorPreferences.ts";

const ICON = "absolute transition-[opacity,transform] duration-[var(--duration-considered)] ease-[var(--ease-standard)]";
/** Duración del cambio de tema: rápido, pero visible al recorrer toda la ventana. */
const REVEAL_MS = 420;
/** Entrada y salida suaves: el frente de humo se ve avanzar (una salida rápida cubría casi todo en el primer tercio). */
const REVEAL_EASE = "cubic-bezier(0.45, 0, 0.25, 1)";

type ViewTransitionDocument = Document & { startViewTransition?: (update: () => void) => { ready: Promise<void>; finished: Promise<void> } };

/** Radio que cubre toda la ventana desde (x, y): la distancia a la esquina más lejana. */
function revealRadius(x: number, y: number, width: number, height: number): number {
  return Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
}

/*
 * Humo del cambio de tema, en tres capas de máscara sobre la capa oscura de la transición:
 *  1. núcleo: `radial-gradient` con radio animado (`--jav-reveal-r`, registrada con @property en styles.css). Es
 *     procedural: nítido a cualquier tamaño de ventana y sin texturas gigantes.
 *  2. banda: anillo difuso justo por delante del núcleo,
 *  3. ruido: textura de humo en mosaico a escala fija (no se estira con la ventana) que deriva mientras dura.
 * La banda ∩ ruido son los jirones; núcleo ∪ jirones es lo que se ve. Antes una sola imagen de 256 px se escalaba
 * ×50: el borde salía de pantalla en el primer tercio (golpe, no avance) y el ruido gigante parecía un círculo.
 * El origen va en % de la ventana: nace en el botón aunque el visor escale las coordenadas.
 */
const SMOKE_TILE = 220;
/** Caída del borde del núcleo (px CSS; la misma que el `- 60px` de styles.css). */
const FEATHER = 60;
const NOISE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="${SMOKE_TILE}" height="${SMOKE_TILE}"><filter id="n" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.022" numOctaves="4" seed="11" stitchTiles="stitch"/><feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  2.6 0 0 0 -1.05"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>`;
let smokeReady = false;
let smokeLoading = false;

/**
 * Prepara la textura de ruido cuando el navegador está libre (no compite con el arranque) y la instala como una regla
 * propia de los pseudoelementos de la transición (nunca como variable heredada en `<html>`: recalcularía toda la
 * página). Sin ella, el cambio usa solo el núcleo difuso.
 */
function prepareSmoke(): () => void {
  if (smokeReady || smokeLoading || typeof Image === "undefined") return () => {};
  const idle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 200));
  const cancelIdle = window.cancelIdleCallback ?? window.clearTimeout;
  const handle = idle(() => {
    smokeLoading = true;
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = SMOKE_TILE;
        canvas.getContext("2d")?.drawImage(img, 0, 0);
        const style = document.createElement("style");
        style.dataset.javThemeSmoke = "";
        style.textContent = `html[data-jav-theme-smoke]::view-transition-new(root),html[data-jav-theme-smoke]::view-transition-old(root){--jav-smoke-noise:url("${canvas.toDataURL("image/png")}")}`;
        document.head.append(style);
        smokeReady = true;
      } catch {
        smokeLoading = false;
      }
    };
    img.onerror = () => { smokeLoading = false; };
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(NOISE_SVG)}`;
  }, { timeout: 2000 });
  return () => { if (!smokeLoading) cancelIdle(handle); };
}

/** Cambio en curso: uno nuevo salta el anterior, y el anterior al terminar no debe borrar las marcas del nuevo. */
let revealToken = 0;
/** Tema pedido por el último cambio animado mientras dura: el siguiente alterna desde él, no desde el aplicado. */
let requestedTheme: EditorTheme | null = null;

/**
 * Cambia el tema con humo desde el botón (View Transitions): el oscuro se expande desde él y, al volver a claro, se
 * recoge hacia él. Sin la API o con Reducir animaciones, el cambio es inmediato.
 */
function switchTheme(next: EditorTheme, button: DOMRect): void {
  const origin = { x: button.left + button.width / 2, y: button.top + button.height / 2 };
  const doc = document as ViewTransitionDocument;
  if (!doc.startViewTransition || prefersReducedMotion()) {
    setPreferences({ theme: next });
    return;
  }
  const root = document.documentElement;
  const token = ++revealToken;
  requestedTheme = next;
  // Gana la capa oscura: la nueva al ir a oscuro (crece) y la vieja al ir a claro (se encoge).
  const growing = next === "dark";
  root.dataset.javThemeReveal = growing ? "grow" : "shrink";
  if (smokeReady) root.dataset.javThemeSmoke = "";
  else delete root.dataset.javThemeSmoke;
  const transition = doc.startViewTransition(() => flushSync(() => setPreferences({ theme: next })));
  // Al final el núcleo (menos su caída) cubre la esquina más lejana: la capa queda entera.
  const full = revealRadius(origin.x, origin.y, innerWidth, innerHeight) + FEATHER + 8;
  const at = { "--jav-reveal-x": `${(origin.x / innerWidth) * 100}%`, "--jav-reveal-y": `${(origin.y / innerHeight) * 100}%` };
  const none = { ...at, "--jav-reveal-r": "0px", "--jav-reveal-drift": "0px 0px" };
  const all = { ...at, "--jav-reveal-r": `${full}px`, "--jav-reveal-drift": `${SMOKE_TILE * 0.6}px ${-SMOKE_TILE * 0.4}px` };
  // Mientras dura, la página es una captura y los clics van a la raíz, no al botón: uno sobre su sitio alterna otra vez
  // (salta esta animación y arranca la siguiente desde el botón). Sin esto, el segundo clic rápido se perdía.
  const onClick = (e: MouseEvent) => {
    if (e.button !== 0 || e.clientX < button.left || e.clientX > button.right || e.clientY < button.top || e.clientY > button.bottom) return;
    e.preventDefault();
    e.stopPropagation();
    window.removeEventListener("click", onClick, true);
    switchTheme(next === "dark" ? "light" : "dark", button);
  };
  window.addEventListener("click", onClick, true);
  transition.ready
    .then(() => {
      root.animate(growing ? [none, all] : [all, none], {
        duration: REVEAL_MS,
        easing: REVEAL_EASE,
        fill: "forwards",
        pseudoElement: growing ? "::view-transition-new(root)" : "::view-transition-old(root)",
      });
    })
    .catch(() => {});
  void transition.finished.catch(() => {}).finally(() => {
    window.removeEventListener("click", onClick, true);
    if (token !== revealToken) return;
    requestedTheme = null;
    delete root.dataset.javThemeReveal;
    delete root.dataset.javThemeSmoke;
  });
}

/**
 * Alterna Claro y Oscuro desde cualquier entrada (cabecera, Inicio, paleta ⌘K). `from` es el rectángulo del control que
 * lo pide: el humo nace en su centro y un segundo clic sobre él durante la animación vuelve a alternar. Sin él (la
 * paleta), nace en el centro de la ventana. Conserva `requestedTheme` y el cambio inmediato con Reducir animaciones.
 */
export function toggleTheme(from?: DOMRect): void {
  const current = requestedTheme ?? getPreferences().prefs.theme;
  const origin = from ?? (typeof DOMRect === "function" && typeof innerWidth === "number"
    ? new DOMRect(innerWidth / 2, innerHeight / 2, 0, 0) : undefined);
  const next: EditorTheme = current === "dark" ? "light" : "dark";
  if (!origin) setPreferences({ theme: next });
  else switchTheme(next, origin);
}

/** Etiqueta según el tema de destino: la comparten el botón y la paleta. */
export const themeToggleLabel = (theme: EditorTheme): string => theme === "dark" ? "Cambiar a tema claro" : "Cambiar a tema oscuro";

/**
 * Tema del editor en la cabecera y en Inicio: un clic alterna Claro y Oscuro. Es la misma preferencia que Ajustes generales ›
 * Tema del editor (se guarda y se sincroniza entre pestañas); solo cambia el chrome, no los diseños ni las exportaciones.
 * Muestra el tema activo: sol en Claro y luna en Oscuro.
 */
export function ThemeToggle({ className = "jav-raised relative grid size-[34px] flex-none place-items-center overflow-hidden rounded-[10px]" }: { className?: string }) {
  const theme = useSyncExternalStore(subscribePreferences, () => getPreferences().prefs.theme);
  const dark = theme === "dark";
  const label = themeToggleLabel(theme);
  useEffect(prepareSmoke, []);
  const onClick = (e: ReactMouseEvent<HTMLButtonElement>) => toggleTheme(e.currentTarget.getBoundingClientRect());
  return (
    <button
      type="button"
      aria-label={label}
      data-tip={label}
      data-jav-theme-toggle=""
      onClick={onClick}
      className={className}
    >
      <Sun size={15} aria-hidden className={`${ICON} ${dark ? "scale-50 -rotate-90 opacity-0" : "scale-100 rotate-0 opacity-100"}`} />
      <Moon size={15} aria-hidden className={`${ICON} ${dark ? "scale-100 rotate-0 opacity-100" : "scale-50 rotate-90 opacity-0"}`} />
    </button>
  );
}
