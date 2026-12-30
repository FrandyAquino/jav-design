import { useEffect, type RefObject } from "react";
import { previewTransform, type CanvasCtl } from "./canvasController.ts";
import { isTransformDrag, modsOf } from "./canvasDrag.ts";
import { updateHover, updateMeasure } from "./canvasPointerMove.ts";
import { isDeepPick } from "./deepSelect.ts";
import { cancelGesture } from "./canvasPointerUp.ts";
import { hasForegroundLayer, isTypingTarget } from "../../lib/keyboardScope.ts";
import { isCanvasGestureCurrent } from "../../state/canvasGesture.ts";
import { keyTarget, useKeyHold, useKeyRelease, useModeHotkeys } from "../../state/modeHotkeys.ts";
import { useEditor } from "../../state/store.ts";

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

/** Pulsar o soltar ⌘/Ctrl con el puntero quieto sobre el lienzo alterna el hover entre profundo y por niveles. */
export function updateDeepHover(ctl: CanvasCtl, e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey">): void {
  if (e.key !== "Meta" && e.key !== "Control") return;
  const at = ctl.lastClient.current;
  const state = useEditor.getState();
  if (!at || ctl.drag.current || (state.tool !== "select" && state.tool !== "scale")) return;
  const target = document.elementFromPoint(at.x, at.y);
  if (!target || !ctl.viewportRef.current?.contains(target)) return;
  updateHover(target, at.x, at.y, isDeepPick(e));
}

/**
 * Teclas del lienzo que no son atajos de una pulsación: Espacio mantenido (mano temporal, `canvas.panHold`), ⌥
 * mantenida (medidas y cursor de Zoom), Esc durante una transformación o un recuadro de Zoom (`gesture.cancel`),
 * Mayús/⌥/⌘ en un arrastre de tirador (recalcula sin mover el puntero, D3) y ⌘/Ctrl para previsualizar la
 * selección profunda. Espacio y ⌥ se sueltan con su keyup, al perder el foco, al ocultar la pestaña, al cambiar de
 * documento o al desmontar, aunque ya no sean elegibles (`useKeyHold`).
 */
export function useCanvasKeys(ctlRef: RefObject<CanvasCtl | null>): { space: boolean; alt: boolean } {
  const space = useKeyHold({
    key: "canvas.panHold",
    // Fuera de campos, de los controles que Espacio activa y de las capas de interfaz.
    accept: (e) => !hasForegroundLayer() && !isTypingTarget(keyTarget(e)) && !activatable(keyTarget(e)),
    preventDefault: true,
  });
  // ⌥ es un modificador, no un comando: su estado lo leen las medidas, el cursor de Zoom y los gestos.
  const alt = useKeyHold({
    key: (e) => e.key === "Alt",
    accept: () => !hasForegroundLayer(),
    releaseOnSystemKey: false,
    onChange: (held, e) => {
      const ctl = ctlRef.current;
      if (!ctl) return;
      // En un campo, ⌥ es del campo (caracteres especiales): no se mide.
      if (!held) updateMeasure(ctl, false);
      else if (!e || !isTypingTarget(keyTarget(e))) updateMeasure(ctl, true);
    },
  });

  // Cancela la transformación o el recuadro antes que los atajos que cambiarían a Seleccionar.
  useModeHotkeys("gesture", {
    "gesture.cancel": () => {
      const ctl = ctlRef.current;
      const d = ctl?.drag.current;
      if (!ctl || !d || (d.kind !== "zoom" && d.previewToken === undefined)) return false;
      cancelGesture(ctl);
      if (d.kind === "create") useEditor.getState().setTool("select");
    },
  });

  // Sin keyup de ⌘ al cambiar de ventana: la ruta de la selección profunda no se queda pintada.
  useKeyRelease(null, (cause) => {
    const state = useEditor.getState();
    if (cause !== "unmount" && state.hoverDeep) state.setHover(null);
  });

  // `ctlRef` apunta siempre al controlador del último render (lo asigna el Canvas). Modificadores con el puntero
  // quieto: no son comandos sino el estado de un gesto, así que siguen en un oyente propio.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.type === "keydown" && hasForegroundLayer()) return;
      if (e.target instanceof Element && e.target.closest("[data-jav-code-runtime]")) return;
      const ctl = ctlRef.current;
      if (!ctl) return;
      updateTransformModifiers(ctl, e);
      if (!isTypingTarget(e.target)) updateDeepHover(ctl, e);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
    };
  }, [ctlRef]);

  return { space, alt };
}
