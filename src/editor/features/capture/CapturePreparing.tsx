import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { X } from "lucide-react";
import { Button } from "../../ui/arc/button/button.tsx";
import { closeCapture } from "../../state/capture.ts";
import { CAPTURE_BAR_LABEL, CLOSE_LABEL, VIEW_OPENING_TEXT } from "./captureBarModel.ts";

/**
 * Cabecera del lateral mientras el escritorio abre la vista integrada y el servidor aún no confirmó la fuente. Ocupa
 * la misma fila (y altura) que la dirección de `CaptureDockedBar`, así que al llegar el estado solo se rellena: no
 * hay un cuadro con barra flotante ni un salto de ancho. Se puede cancelar (X o Esc) como cualquier apertura.
 * `onRelease(hadFocus)` avisa al desmontarse de si tenía el foco, para devolverlo al campo de dirección.
 */
export function CapturePreparingBar({ onRelease }: { onRelease: (hadFocus: boolean) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const release = useRef(onRelease);
  release.current = onRelease;

  // El foco entra al lateral con la apertura (la persona la pidió desde un menú ya cerrado).
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (!active || active === document.body) close.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useLayoutEffect(() => {
    const node = root.current;
    return () => release.current(!!node && node.contains(document.activeElement));
  }, []);

  // Región viva que nace vacía: el texto llega en el cuadro siguiente para que se anuncie una vez.
  const [announce, setAnnounce] = useState("");
  useEffect(() => {
    const frame = requestAnimationFrame(() => setAnnounce(VIEW_OPENING_TEXT));
    return () => cancelAnimationFrame(frame);
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    closeCapture();
  };

  return (
    <div ref={root} className="shrink-0 border-b border-line">
      <div data-jav-ignore="" role="group" aria-label={CAPTURE_BAR_LABEL} data-capture-embedded="preparing" aria-busy="true" onKeyDown={onKeyDown} className="flex min-w-0 items-center gap-1 bg-panel p-1.5">
        {/* Esqueleto de la dirección: mismo alto y radio que el campo real. */}
        <div aria-hidden className="h-[var(--control-height-md)] min-w-0 flex-1 animate-pulse rounded-[var(--radius-control)] bg-field motion-reduce:animate-none" />
        <Button
          ref={close}
          type="button"
          size="md"
          variant="ghost"
          className="w-[var(--control-height-md)] shrink-0 px-0! @max-[300px]:w-7!"
          aria-label={CLOSE_LABEL}
          data-tip={CLOSE_LABEL}
          aria-keyshortcuts="Escape"
          onClick={() => closeCapture()}
        >
          <X size={14} aria-hidden />
        </Button>
        <span role="status" aria-live="polite" className="sr-only">{announce}</span>
      </div>
    </div>
  );
}
