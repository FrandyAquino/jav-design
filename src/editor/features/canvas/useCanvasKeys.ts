import { useEffect, useState, type RefObject } from "react";
import { previewTransform, type CanvasCtl } from "./canvasController.ts";
import { isTransformDrag, modsOf } from "./canvasDrag.ts";
import { updateMeasure } from "./canvasPointerMove.ts";
import { cancelGesture } from "./canvasPointerUp.ts";
import { hasForegroundLayer } from "../../lib/keyboardScope.ts";

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || !!t.closest("[data-jav-code-runtime]"));
// Controles que Espacio debe poder activar: el lienzo no intercepta la tecla sobre ellos.
const activatable = (t: EventTarget | null) =>
  t instanceof Element && !!t.closest("button, [role=switch], [role^=menuitem], [role=radio], [role=tab], [role=option], a[href], summary");

/**
 * Teclas del lienzo que no son atajos: Espacio (mano temporal), Alt (medidas y cursor de Zoom), Esc durante un
 * recuadro de Zoom y Mayús/Alt/⌘ en un arrastre de tirador (recalcula sin mover el puntero, D3).
 */
export function useCanvasKeys(ctlRef: RefObject<CanvasCtl | null>): { space: boolean; alt: boolean } {
  const [space, setSpace] = useState(false);
  const [alt, setAlt] = useState(false);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (hasForegroundLayer()) return;
      if (e.code === "Space" && !isTyping(e.target) && !activatable(e.target)) {
        e.preventDefault();
        setSpace(true);
      }
    };
    const up = (e: KeyboardEvent) => e.code === "Space" && setSpace(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  // `ctlRef` apunta siempre al controlador del último render (lo asigna el Canvas).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.type === "keydown" && hasForegroundLayer()) return;
      if (e.target instanceof Element && e.target.closest("[data-jav-code-runtime]")) return;
      const ctl = ctlRef.current;
      if (!ctl) return;
      const d = ctl.drag.current;
      // Esc cancela el recuadro de Zoom antes que los atajos (que cambiarían a Seleccionar): fase de captura.
      if (e.type === "keydown" && e.key === "Escape" && d?.kind === "zoom") {
        e.preventDefault();
        e.stopPropagation();
        cancelGesture(ctl);
        return;
      }
      if (e.key === "Alt") {
        const pressed = e.type === "keydown";
        setAlt(pressed);
        // En un campo, Alt es del campo (caracteres especiales): no se mide.
        if (!isTyping(e.target)) updateMeasure(ctl, pressed);
      }
      if (!isTransformDrag(d) || !["Shift", "Alt", "Meta", "Control"].includes(e.key)) return;
      if (e.key === "Alt") e.preventDefault();
      previewTransform(ctl, d, ctl.lastWorld.current, modsOf(e));
    };
    // Al perder el foco la ventana no llega el keyup de Alt: las medidas no se quedan colgadas.
    const blur = () => {
      setAlt(false);
      setSpace(false);
      if (ctlRef.current) updateMeasure(ctlRef.current, false);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
      window.removeEventListener("blur", blur);
    };
  }, [ctlRef]);

  return { space, alt };
}
