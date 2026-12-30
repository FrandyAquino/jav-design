/** Teclas, comandos y textos del presentador (spec 029 · D3, spec 036 · D10). Puro; lo comparten `features/slides` y `state/presentationSession`. */

export type PresenterAction = "next" | "prev" | "first" | "last" | "exit";

/** Forma mínima de un KeyboardEvent: así el mapeo es puro y se prueba sin DOM. */
export interface PresenterKey {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * Acción de una tecla, o null si no es del presentador. Con ⌘/Ctrl/⌥ no hay acción (salvo Esc), así los atajos del
 * navegador y del sistema siguen siendo suyos. ⇧ + espacio retrocede, como en los visores de diapositivas.
 */
export function presenterAction(e: PresenterKey): PresenterAction | null {
  if (e.key === "Escape") return "exit";
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  switch (e.key) {
    case "ArrowRight":
    case "ArrowDown":
    case "PageDown":
      return "next";
    case " ":
    case "Spacebar":
      return e.shiftKey ? "prev" : "next";
    case "ArrowLeft":
    case "ArrowUp":
    case "PageUp":
      return "prev";
    case "Home":
      return "first";
    case "End":
      return "last";
    default:
      return null;
  }
}

/** Herramienta de la presentación.  */
export type PresentTool = "none" | "laser" | "draw" | "spotlight";

/** Milisegundos sin teclear hasta que caduca el número de «ir a». */
export const GOTO_IDLE_MS = 2000;
/** Dígitos que acepta el número de «ir a» (200 diapositivas caben). */
export const GOTO_MAX_DIGITS = 3;

export type PresenterCommand =
  /** `step`: la tecla también desplaza un frame más alto que la pantalla (flecha = línea, página/espacio = página). */
  | { kind: "nav"; action: "next" | "prev" | "first" | "last"; step?: "line" | "page" }
  /** «Ajustar» ↔ «100 %» del frame en pantalla. */
  | { kind: "frameFit" }
  | { kind: "digit"; digit: string }
  | { kind: "goto" }
  | { kind: "tool"; tool: "laser" | "draw" | "spotlight" }
  | { kind: "clearInk" }
  | { kind: "zoom"; dir: "in" | "out" }
  | { kind: "fit" }
  | { kind: "toggleMode" }
  | { kind: "toggleView" }
  | { kind: "toggleTimer" }
  | { kind: "fullscreen" }
  | { kind: "help" }
  | { kind: "escape" };

const LETTER_COMMANDS: Record<string, PresenterCommand> = {
  l: { kind: "tool", tool: "laser" },
  d: { kind: "tool", tool: "draw" },
  s: { kind: "tool", tool: "spotlight" },
  e: { kind: "clearInk" },
  z: { kind: "fit" },
  t: { kind: "toggleMode" },
  v: { kind: "toggleView" },
  p: { kind: "toggleTimer" },
  f: { kind: "fullscreen" },
  a: { kind: "frameFit" },
};

/** Qué desplaza una tecla de navegación en un frame alto: ↑/↓ una línea; Re Pág/Av Pág y espacio, una página. */
function navStep(key: string): "line" | "page" | undefined {
  if (key === "ArrowDown" || key === "ArrowUp") return "line";
  if (key === "PageDown" || key === "PageUp" || key === " " || key === "Spacebar") return "page";
  return undefined;
}

/**
 * Comando de una tecla dentro de la presentación, o null si no es suya. Con ⌘/Ctrl/⌥ no hay comando (salvo Esc): esas
 * combinaciones siguen siendo del navegador y de los atajos del editor (`app/EditorHotkeys.tsx`). Mayús sí vale (`?` y `+` lo necesitan y las letras
 * con Bloq Mayús no deben fallar). Enter solo es «ir a» si hay un número tecleado.
 */
export function presenterCommand(e: PresenterKey & { code?: string }, gotoPending: boolean): PresenterCommand | null {
  if (e.key === "Escape") return { kind: "escape" };
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  if (e.key === "Enter") return gotoPending ? { kind: "goto" } : null;
  if (/^[0-9]$/.test(e.key)) return { kind: "digit", digit: e.key };
  if (e.key === "?") return { kind: "help" };
  if (e.key === "+" || e.key === "=") return { kind: "zoom", dir: "in" };
  if (e.key === "-" || e.key === "_") return { kind: "zoom", dir: "out" };
  const nav = presenterAction(e);
  if (nav && nav !== "exit") {
    const step = nav === "next" || nav === "prev" ? navStep(e.key) : undefined;
    return step ? { kind: "nav", action: nav, step } : { kind: "nav", action: nav };
  }
  return LETTER_COMMANDS[e.key.toLowerCase()] ?? null;
}

export type EscapeTarget = "help" | "goto" | "tool" | "zoom" | "exit";

/** D10: qué sube Esc ahora. Una sola cosa por pulsación, en este orden. */
export function escapeTarget(s: { help: boolean; goto: string; tool: PresentTool; zoomed: boolean }): EscapeTarget {
  if (s.help) return "help";
  if (s.goto !== "") return "goto";
  if (s.tool !== "none") return "tool";
  if (s.zoomed) return "zoom";
  return "exit";
}

/** «3» → 2 (índice). Vacío, 0, no numérico o fuera de rango → null. Máx. 4 dígitos significativos. */
export function gotoIndex(typed: string, count: number): number | null {
  if (!/^[0-9]{1,4}$/.test(typed)) return null;
  const n = Number(typed);
  return n >= 1 && n <= count ? n - 1 : null;
}

/** Estado DESPUÉS de aplicar el comando; la navegación se anuncia con `slideAnnouncement`. */
export interface AnnounceCtx {
  tool: PresentTool;
  tour: boolean;
  presenterView: boolean;
  timerRunning: boolean;
  /** Zoom resultante en porcentaje (100 = encajado). */
  zoomPct: number;
  /** Encaje del frame tras el comando. */
  frameFit?: "fit" | "actual";
}

const TOOL_ON: Record<"laser" | "draw" | "spotlight", string> = {
  laser: "Láser activado",
  draw: "Dibujar activado. E borra los dibujos de esta diapositiva.",
  spotlight: "Foco activado",
};

/** Texto para la región `status` tras un comando, o null si no se anuncia (dígitos, ayuda, navegación, Esc…). */
export function announcementFor(cmd: PresenterCommand, ctx: AnnounceCtx): string | null {
  switch (cmd.kind) {
    case "tool":
      return ctx.tool === cmd.tool ? TOOL_ON[cmd.tool] : "Herramienta desactivada";
    case "clearInk":
      return "Dibujos borrados";
    case "toggleMode":
      return ctx.tour ? "Tour por el lienzo" : "Diapositivas";
    case "toggleView":
      return ctx.presenterView ? "Vista del presentador" : "Diapositiva en esta ventana";
    case "toggleTimer":
      return ctx.timerRunning ? "Temporizador en marcha" : "Temporizador en pausa";
    case "zoom":
      return `Zoom ${Math.round(ctx.zoomPct)} %`;
    case "fit":
      return "Vista completa";
    case "frameFit":
      return ctx.frameFit === "actual" ? "Tamaño real, 100 %" : "Ajustar a la pantalla";
    default:
      return null;
  }
}

/** Lo que anuncia la región aria-live al cambiar de diapositiva. */
export function slideAnnouncement(index: number, count: number, name: string): string {
  const label = name.trim();
  return `Diapositiva ${index + 1} de ${count}${label ? `: ${label}` : ""}`;
}
