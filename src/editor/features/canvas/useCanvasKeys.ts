import { useEffect, useState, type RefObject } from "react";
import { previewTransform, type CanvasCtl } from "./canvasController.ts";
import { isTransformDrag, modsOf } from "./canvasDrag.ts";
import { updateHover, updateMeasure } from "./canvasPointerMove.ts";
import { isDeepModifier } from "./deepSelect.ts";
import { cancelGesture } from "./canvasPointerUp.ts";
import { hasForegroundLayer } from "../../lib/keyboardScope.ts";
import { isCanvasGestureCurrent } from "../../state/canvasGesture.ts";
import { useEditor } from "../../state/store.ts";

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || !!t.closest("[data-jav-code-runtime]"));
// Controles que Espacio debe poder activar: el lienzo no intercepta la tecla sobre ellos.
const activatable = (t: EventTarget | null) =>
  t instanceof Element && !!t.closest("button, [role=switch], [role^=menuitem], [role=radio], [role=tab], [role=option], a[href], summary");

/** Un modificador no debe revivir una transformación invalidada mientras el puntero está quieto. */
export function updateTransformModifiers(ctl: CanvasCtl, e: Pick<KeyboardEvent, "key" | "shiftKey" | "altKey" | "metaKey" | "ctrlKey" | "preventDefault">): void {
  const drag = ctl.drag.current;
  if (!isTransformDrag(drag) || !["Shift", "Alt", "Meta", "Control"].includes(e.key)) return;
  const state = useEditor.getState();
  if (drag.previewToken !== undefined && !isCanvasGestureCurrent(drag.previewToken, state.docId, state.pageId)) {
    cancelGesture(ctl);
    return;
  }
  if (e.key === "Alt") e.preventDefault();
  previewTransform(ctl, drag, ctl.lastWorld.current, modsOf(e));
}

/** Pulsar o soltar ⌘/Ctrl con el puntero quieto sobre el lienzo actualiza el hover de la selección profunda. */
export function updateDeepHover(ctl: CanvasCtl, e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey">): void {
  if (e.key !== "Meta" && e.key !== "Control") return;
  const at = ctl.lastClient.current;
  const state = useEditor.getState();
  if (!at || ctl.drag.current || (state.tool !== "select" && state.tool !== "scale")) return;
  const target = document.elementFromPoint(at.x, at.y);
  if (!target || !ctl.viewportRef.current?.contains(target)) return;
  updateHover(target, at.x, at.y, isDeepModifier(e));
}

/**
 * Teclas del lienzo que no son atajos: Espacio (mano temporal), Alt (medidas y cursor de Zoom), Esc durante un
 * recuadro de Zoom, Mayús/Alt/⌘ en un arrastre de tirador (recalcula sin mover el puntero, D3) y ⌘/Ctrl para
 * previsualizar la selección profunda.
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
      // Cancela la transformación o el recuadro antes que los atajos que cambiarían a Seleccionar.
      if (e.type === "keydown" && e.key === "Escape" && d && (d.kind === "zoom" || d.previewToken !== undefined)) {
        e.preventDefault();
        e.stopPropagation();
        cancelGesture(ctl);
        if (d.kind === "create") useEditor.getState().setTool("select");
        return;
      }
      if (e.key === "Alt") {
        const pressed = e.type === "keydown";
        setAlt(pressed);
        // En un campo, Alt es del campo (caracteres especiales): no se mide.
        if (!isTyping(e.target)) updateMeasure(ctl, pressed);
      }
      updateTransformModifiers(ctl, e);
      if (!isTyping(e.target)) updateDeepHover(ctl, e);
    };
    // Al perder el foco la ventana no llega el keyup de Alt: las medidas no se quedan colgadas.
    const blur = () => {
      setAlt(false);
      setSpace(false);
      if (ctlRef.current) updateMeasure(ctlRef.current, false);
      // Sin keyup de ⌘ al cambiar de ventana: la ruta de la selección profunda no se queda pintada.
      const state = useEditor.getState();
      if (state.hoverDeep) state.setHover(null);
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
