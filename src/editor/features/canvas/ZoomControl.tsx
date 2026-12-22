import { Minus, Plus } from "lucide-react";
import { memo, type RefObject } from "react";
import { MAX_ZOOM, MIN_ZOOM, zoomAt } from "../../lib/camera.ts";
import { useEditor } from "../../state/store.ts";
import { RULER_SIZE } from "./rulerModel.ts";
import styles from "./ZoomControl.module.css";

/** Mismo paso que ⌘+ / ⌘− (`zoomStep`). */
const STEP = 1.25;

/**
 * Zoom del lienzo (Pen · «Zoom Control»). Se suscribe solo al porcentaje redondeado: desplazar la vista o hacer un
 * zoom que no cambia el número no lo vuelve a pintar. Las acciones leen la cámara al hacer clic.
 */
export const ZoomControl = memo(function ZoomControl({ viewportRef }: { viewportRef: RefObject<HTMLDivElement | null> }) {
  const percent = useEditor(s => Math.round(s.camera.zoom * 100));
  const atMin = useEditor(s => s.camera.zoom <= MIN_ZOOM);
  const atMax = useEditor(s => s.camera.zoom >= MAX_ZOOM);
  const rulers = useEditor(s => s.showRulers);
  const zoomBy = (factor: number | "reset") => {
    const s = useEditor.getState(), vp = viewportRef.current;
    const center = vp ? { x: vp.clientWidth / 2, y: vp.clientHeight / 2 } : { x: 0, y: 0 };
    s.setCamera(zoomAt(s.camera, center, factor === "reset" ? 1 / s.camera.zoom : factor));
  };
  return <div data-jav-ignore="" role="group" aria-label="Zoom" className={`jav-glass ${styles.zoom}`} style={rulers ? { marginLeft: RULER_SIZE } : undefined}
    onPointerDown={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
    <button type="button" className={styles.step} aria-label="Alejar" data-tip="Alejar" aria-keyshortcuts="Meta+-" aria-disabled={atMin || undefined}
      onClick={() => { if (!atMin) zoomBy(1 / STEP); }}><Minus size={13} aria-hidden /></button>
    <button type="button" className={styles.value} aria-label={`Zoom ${percent} %. Restablecer al 100 %`} data-tip="Restablecer al 100 %"
      onClick={() => zoomBy("reset")}>{percent} %</button>
    <button type="button" className={styles.step} aria-label="Acercar" data-tip="Acercar" aria-keyshortcuts="Meta+=" aria-disabled={atMax || undefined}
      onClick={() => { if (!atMax) zoomBy(STEP); }}><Plus size={13} aria-hidden /></button>
  </div>;
});
