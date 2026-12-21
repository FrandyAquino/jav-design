import { Moon, Sun } from "lucide-react";
import { useSyncExternalStore, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import type { EditorTheme } from "../lib/editorPreferences.ts";
import { getPreferences, prefersReducedMotion, setPreferences, subscribePreferences } from "../state/editorPreferences.ts";

const ICON = "absolute transition-[opacity,transform] duration-[var(--duration-considered)] ease-[var(--ease-standard)]";
/** Duración del círculo del cambio de tema: recorre toda la ventana, más que una transición de control. */
const REVEAL_MS = 560;

type ViewTransitionDocument = Document & { startViewTransition?: (update: () => void) => { ready: Promise<void>; finished: Promise<void> } };

/** Radio que cubre toda la ventana desde (x, y): la distancia a la esquina más lejana. */
function revealRadius(x: number, y: number, width: number, height: number): number {
  return Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
}

/**
 * Cambia el tema con un círculo desde el botón (View Transitions): el oscuro se expande desde él y, al volver a
 * claro, el oscuro se recoge hacia él. Sin la API o con Reducir animaciones, el cambio es inmediato.
 */
function switchTheme(next: EditorTheme, origin: { x: number; y: number }): void {
  const doc = document as ViewTransitionDocument;
  if (!doc.startViewTransition || prefersReducedMotion()) {
    setPreferences({ theme: next });
    return;
  }
  const root = document.documentElement;
  // Gana la capa oscura: la nueva al ir a oscuro (crece) y la vieja al ir a claro (se encoge).
  const growing = next === "dark";
  root.dataset.javThemeReveal = growing ? "grow" : "shrink";
  const transition = doc.startViewTransition(() => flushSync(() => setPreferences({ theme: next })));
  const radius = revealRadius(origin.x, origin.y, innerWidth, innerHeight);
  const small = `circle(0px at ${origin.x}px ${origin.y}px)`;
  const full = `circle(${radius}px at ${origin.x}px ${origin.y}px)`;
  transition.ready
    .then(() => {
      root.animate(
        { clipPath: growing ? [small, full] : [full, small] },
        {
          duration: REVEAL_MS,
          easing: getComputedStyle(root).getPropertyValue("--ease-standard").trim() || "ease-out",
          fill: "forwards",
          pseudoElement: growing ? "::view-transition-new(root)" : "::view-transition-old(root)",
        },
      );
    })
    .catch(() => {});
  void transition.finished.catch(() => {}).finally(() => delete root.dataset.javThemeReveal);
}

/**
 * Tema del editor en la cabecera: un clic alterna Claro y Oscuro. Es la misma preferencia que Ajustes generales ›
 * Tema del editor (se guarda y se sincroniza entre pestañas); solo cambia el chrome, no los diseños ni las exportaciones.
 * Muestra el tema activo: sol en Claro y luna en Oscuro.
 */
export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribePreferences, () => getPreferences().prefs.theme);
  const dark = theme === "dark";
  const label = dark ? "Cambiar a tema claro" : "Cambiar a tema oscuro";
  const onClick = (e: MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    switchTheme(dark ? "light" : "dark", { x: r.left + r.width / 2, y: r.top + r.height / 2 });
  };
  return (
    <button
      type="button"
      aria-label={label}
      data-tip={label}
      data-jav-theme-toggle=""
      onClick={onClick}
      className="jav-raised relative grid size-[34px] flex-none place-items-center overflow-hidden rounded-[10px]"
    >
      <Sun size={15} aria-hidden className={`${ICON} ${dark ? "scale-50 -rotate-90 opacity-0" : "scale-100 rotate-0 opacity-100"}`} />
      <Moon size={15} aria-hidden className={`${ICON} ${dark ? "scale-100 rotate-0 opacity-100" : "scale-50 rotate-90 opacity-0"}`} />
    </button>
  );
}
