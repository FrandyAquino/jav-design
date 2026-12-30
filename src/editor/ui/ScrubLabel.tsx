import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { newUndoGesture } from "../state/undoGesture.ts";
import { scrubField } from "./scrub.ts";

/** Píxeles antes de considerar que se arrastra: un clic en la etiqueta sigue enfocando el campo. */
const SLOP = 3;

interface Scrub {
  pointer: number;
  x: number;
  done: number;
  moved: boolean;
  gesture: string;
  frame: number;
  to: number;
  shift: boolean;
  input: HTMLInputElement;
}

/**
 * Etiqueta de un campo numérico que cambia el valor al arrastrarla en horizontal: 1 px, un paso de ↑/↓ (Mayús, de 10 en
 * 10). Confirma como mucho una vez por fotograma y todo el arrastre es un solo Deshacer. Es un atajo de ratón: con
 * teclado, el campo ya tiene ↑/↓.
 */
export function ScrubLabel({ className, children, hidden }: { className: string; children: ReactNode; hidden?: boolean }) {
  const drag = useRef<Scrub | null>(null);
  const dragged = useRef(false);
  const inputOf = (el: Element) => el.closest("label")?.querySelector<HTMLInputElement>("input:not([disabled]):not([readonly])") ?? null;
  const apply = (d: Scrub) => {
    d.frame = 0;
    const steps = d.to - d.done;
    d.done = d.to;
    if (steps) scrubField(d.input, steps, d.shift, d.gesture);
  };
  /** Al soltar se confirma lo pendiente; al cancelar (Escape, puntero perdido, desmontaje) se descarta. */
  const end = (cancelled: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (d.frame) { cancelAnimationFrame(d.frame); if (!cancelled) apply(d); }
    if (!d.moved) return;
    document.body.style.removeProperty("cursor");
    d.input.blur();
  };
  const endRef = useRef(end);
  endRef.current = end;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !drag.current) return;
      // Tampoco el clic que llegue al soltar debe enfocar el campo.
      dragged.current = true;
      e.preventDefault();
      e.stopPropagation();
      endRef.current(true);
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); endRef.current(true); };
  }, []);
  const move = (e: ReactPointerEvent<HTMLSpanElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    const { input } = d;
    const dx = e.clientX - d.x;
    if (!d.moved) {
      if (Math.abs(dx) < SLOP) return;
      d.moved = dragged.current = true;
      // El valor empieza a cambiar en el umbral, sin perder lo que un movimiento rápido pase de él.
      d.done = Math.sign(dx) * SLOP;
      document.body.style.cursor = "ew-resize";
      // Con el foco, el eco de un paso anterior no pisa lo que ya se ve.
      input.focus({ preventScroll: true });
    }
    d.to = Math.round(dx);
    d.shift = e.shiftKey;
    d.frame ||= requestAnimationFrame(() => apply(d));
  };
  return (
    <span
      aria-hidden={hidden}
      className={`cursor-ew-resize touch-none select-none ${className}`}
      onPointerDown={(e) => {
        const input = inputOf(e.currentTarget);
        if (e.button !== 0 || !input || drag.current) return;
        dragged.current = false;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { pointer: e.pointerId, x: e.clientX, done: 0, moved: false, gesture: newUndoGesture(), frame: 0, to: 0, shift: false, input };
      }}
      onPointerMove={move}
      onPointerUp={(e) => { if (e.pointerId === drag.current?.pointer) end(false); }}
      onPointerCancel={(e) => { if (e.pointerId === drag.current?.pointer) end(true); }}
      onLostPointerCapture={(e) => { if (e.pointerId === drag.current?.pointer) end(true); }}
      // Tras arrastrar, el clic no debe enfocar el campo.
      onClick={(e) => { if (dragged.current) e.preventDefault(); dragged.current = false; }}
    >
      {children}
    </span>
  );
}
