import { Moon, Sun } from "lucide-react";
import { useEffect, useSyncExternalStore, type MouseEvent } from "react";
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
 * Máscara de humo: un círculo deformado con ruido (feTurbulence + desplazamiento) y difuminado, rasterizado una vez a
 * PNG. Animar el tamaño de una imagen es barato; un filtro SVG como máscara se recalcularía en cada cuadro. Lo opaco
 * llega hasta ~0,15 del lado (SMOKE_CORE): con lado = radio / 0,15 la ventana queda cubierta al final. Se escala
 * ~25×, así que 256 px bastan (el borde ya es difuso) y el PNG decodifica rápido.
 */
const SMOKE_PX = 256;
const SMOKE_CORE = 0.15;
const SMOKE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="${SMOKE_PX}" height="${SMOKE_PX}" viewBox="0 0 256 256"><filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency="0.11" numOctaves="4" seed="7"/><feDisplacementMap in="SourceGraphic" scale="64" xChannelSelector="R" yChannelSelector="G"/><feGaussianBlur stdDeviation="2.5"/></filter><circle cx="128" cy="128" r="80" fill="#fff" filter="url(#s)"/></svg>`;
let smokeReady = false;
let smokeLoading = false;

/**
 * Prepara la máscara cuando el navegador está libre (no compite con el arranque) y la instala como una regla propia de
 * los pseudoelementos de la transición. Como variable en `<html>` la heredaban todos los elementos: ponerla y quitarla
 * recalculaba el estilo de la página entera dos veces por cambio. Sin máscara, el cambio usa un círculo nítido.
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
        canvas.width = canvas.height = SMOKE_PX;
        canvas.getContext("2d")?.drawImage(img, 0, 0);
        const url = `url("${canvas.toDataURL("image/png")}")`;
        const style = document.createElement("style");
        style.dataset.javThemeSmoke = "";
        // Solo la capa oscura, la que se anima: la de debajo se ve entera.
        style.textContent = `html[data-jav-theme-smoke][data-jav-theme-reveal="grow"]::view-transition-new(root),html[data-jav-theme-smoke][data-jav-theme-reveal="shrink"]::view-transition-old(root){-webkit-mask-image:${url};mask-image:${url};-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat}`;
        document.head.append(style);
        smokeReady = true;
      } catch {
        smokeLoading = false;
      }
    };
    img.onerror = () => { smokeLoading = false; };
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SMOKE_SVG)}`;
  });
  return () => { if (!smokeLoading) cancelIdle(handle); };
}

/** Cambio en curso: uno nuevo salta el anterior, y el anterior al terminar no debe borrar las marcas del nuevo. */
let revealToken = 0;

/**
 * Cambia el tema con humo desde el botón (View Transitions): el oscuro se expande desde él y, al volver a claro, se
 * recoge hacia él. Sin la API o con Reducir animaciones, el cambio es inmediato.
 */
function switchTheme(next: EditorTheme, origin: { x: number; y: number }): void {
  const doc = document as ViewTransitionDocument;
  if (!doc.startViewTransition || prefersReducedMotion()) {
    setPreferences({ theme: next });
    return;
  }
  const root = document.documentElement;
  const token = ++revealToken;
  // Gana la capa oscura: la nueva al ir a oscuro (crece) y la vieja al ir a claro (se encoge).
  const growing = next === "dark";
  const smoky = smokeReady;
  root.dataset.javThemeReveal = growing ? "grow" : "shrink";
  if (smoky) root.dataset.javThemeSmoke = "";
  else delete root.dataset.javThemeSmoke;
  const transition = doc.startViewTransition(() => flushSync(() => setPreferences({ theme: next })));
  const radius = revealRadius(origin.x, origin.y, innerWidth, innerHeight);
  const { x, y } = origin;
  let keyframes: Keyframe[];
  if (smoky) {
    const side = radius / SMOKE_CORE;
    const none = { maskSize: "0px 0px", maskPosition: `${x}px ${y}px` };
    const all = { maskSize: `${side}px ${side}px`, maskPosition: `${x - side / 2}px ${y - side / 2}px` };
    keyframes = growing ? [none, all] : [all, none];
  } else {
    const none = { clipPath: `circle(0px at ${x}px ${y}px)` };
    const all = { clipPath: `circle(${radius}px at ${x}px ${y}px)` };
    keyframes = growing ? [none, all] : [all, none];
  }
  transition.ready
    .then(() => {
      root.animate(keyframes, {
        duration: REVEAL_MS,
        easing: REVEAL_EASE,
        fill: "forwards",
        pseudoElement: growing ? "::view-transition-new(root)" : "::view-transition-old(root)",
      });
    })
    .catch(() => {});
  void transition.finished.catch(() => {}).finally(() => {
    if (token !== revealToken) return;
    delete root.dataset.javThemeReveal;
    delete root.dataset.javThemeSmoke;
  });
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
  useEffect(prepareSmoke, []);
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
