import { cloneElement, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { createLayerStack } from "./layerStack.ts";
import { hideTooltip } from "./Tooltip.tsx";

type Side = "top" | "bottom";
type Align = "left" | "right";

// Clases literales completas para que Tailwind las genere.
const ORIGIN: Record<`${Side}-${Align}`, string> = {
  "top-left": "origin-bottom-left",
  "top-right": "origin-bottom-right",
  "bottom-left": "origin-top-left",
  "bottom-right": "origin-top-right",
};

/** Popovers abiertos, del más antiguo al más interno: con anidados (Peso dentro de «Nueva fuente»…) Esc cierra solo el último. */
const layers = createLayerStack<object>();

const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled), textarea, select, [tabindex="0"]';

/**
 * Menú desplegable accesible: el disparador recibe aria-haspopup/aria-expanded,
 * el foco entra al abrir, las flechas recorren las opciones y Esc lo cierra devolviendo el foco.
 *
 * `anchored`: el menú se posiciona contra el ancestro posicionado más cercano
 * (p. ej. el compositor del chat) en vez de contra el propio disparador.
 */
export function Popover({
  trigger,
  children,
  align = "right",
  side = "bottom",
  anchored = false,
  className = "min-w-[260px]",
  label,
  role = "menu",
  onEscape,
}: {
  trigger: (open: boolean) => ReactElement<Record<string, unknown>>;
  children: (close: () => void) => ReactNode;
  align?: Align;
  side?: Side;
  anchored?: boolean;
  className?: string;
  label?: string;
  /** "menu" para listas de opciones; "dialog" para formularios (las flechas no se interceptan). */
  role?: "menu" | "dialog";
  /** Un formulario puede cancelar primero su borrador; true conserva abierto el diálogo. */
  onEscape?: () => boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLElement>(null);
  // El foco vuelve al disparador solo si se usaba el teclado; con ratón sería un anillo sin motivo.
  const keyboard = useRef(false);
  const layer = useRef({}).current;
  const id = useId();
  const escapeHandler = useRef(onEscape);
  escapeHandler.current = onEscape;

  const close = () => {
    setOpen(false);
    // Al volver el foco al disparador, su tooltip no reaparece: el usuario acaba de usarlo.
    if (keyboard.current) {
      hideTooltip(button.current);
      button.current?.focus();
    }
  };

  useEffect(() => {
    if (!open) return;
    hideTooltip();
    const onDown = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    // Esc en captura: cierra aunque el foco no esté en el menú y no llega a los atajos del canvas.
    // Solo el popover más interno lo consume; un modal abierto fuera de él (galería…) es una capa más reciente.
    const onEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || !layers.isTop(layer)) return;
      const modal = document.querySelector('[aria-modal="true"]');
      if (modal && !modal.contains(root.current)) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      if (escapeHandler.current?.()) return;
      close();
    };
    const leave = layers.push(layer);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onEsc, true);
    if (keyboard.current) {
      // Con teclado, el foco entra al menú (a la opción activa si la hay).
      const items = menu.current?.querySelectorAll<HTMLElement>(FOCUSABLE);
      const disabled = (n: HTMLElement) => n.getAttribute("aria-disabled") === "true";
      const checked = menu.current?.querySelector<HTMLElement>('[aria-checked="true"]:not(:disabled):not([aria-disabled="true"])');
      // Opción marcada, si no la primera habilitada, si no la primera.
      const list = items ? [...items] : [];
      (checked ?? list.find((n) => !disabled(n)) ?? list[0])?.focus();
    }
    return () => {
      leave();
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onEsc, true);
    };
  }, [open]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    keyboard.current = true;
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    if (role === "dialog" || typing || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    // Las flechas recorren las opciones del menú; los botones secundarios (borrar…) quedan para Tab.
    const options = [...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
    const items = options.length ? options : [...(menu.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    if (items.length === 0) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next =
      e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[next]!.focus();
  };

  const el = trigger(open);
  const triggerEl = cloneElement(el, {
    ref: button,
    "aria-haspopup": role,
    "aria-expanded": open,
    "aria-controls": open ? id : undefined,
    onClick: (e: React.MouseEvent) => {
      // detail 0 = activado con teclado (Enter/Espacio).
      keyboard.current = e.detail === 0;
      setOpen(!open);
    },
  });

  return (
    <div ref={root} className={anchored ? "min-w-0" : "relative min-w-0"}>
      {triggerEl}
      {open && (
        <div
          ref={menu}
          id={id}
          role={role}
          aria-label={label}
          onKeyDown={onKeyDown}
          onBlur={(e) => e.relatedTarget && !root.current?.contains(e.relatedTarget as Node) && setOpen(false)}
          className={`absolute z-50 max-h-[min(440px,70vh)] animate-pop-in motion-reduce:animate-none overflow-y-auto rounded-xl border border-line bg-panel p-1.5 shadow-2xl shadow-black/50 ${ORIGIN[`${side}-${align}`]} ${side === "top" ? "bottom-full mb-2" : "top-full mt-1.5"} ${align === "right" ? "right-0" : "left-0"} ${className}`}
        >
          {children(() => close())}
        </div>
      )}
    </div>
  );
}
