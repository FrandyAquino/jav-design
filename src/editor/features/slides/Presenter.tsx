import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { slidesOf } from "../../lib/slides.ts";
import { pageRoots } from "../../lib/doc.ts";
import { stopPresentation } from "../../state/presentation.ts";
import { useEditor } from "../../state/store.ts";
import { NodeView } from "../canvas/NodeView.tsx";
import { COUNTER_IDLE_MS, applyAction, clampIndex, counterText, fitScale, presenterAction, slideAnnouncement } from "./presenterModel.ts";

/**
 * Modo presentar (spec 029 · D3): capa fija a pantalla completa, fondo negro y la diapositiva actual pintada con el
 * mismo `NodeView` que el canvas (x/y a 0, escala contain, centrada). Sin selección, overlays ni edición: el
 * contenido no recibe el puntero y la capa es modal (el manejador global de atajos se calla con `aria-modal`).
 * Lo monta `app/App.tsx` mientras `presenting` no es null; las fuentes las mantiene `DocumentFonts` del canvas.
 */
export function Presenter() {
  const presenting = useEditor((s) => s.presenting);
  const doc = useEditor((s) => s.doc);
  const ref = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [idle, setIdle] = useState(false);

  const pageId = presenting?.pageId ?? "";
  const slides = useMemo(() => (doc && pageId ? slidesOf(doc, pageId) : []), [doc, pageId]);
  const count = slides.length;
  const index = clampIndex(presenting?.index ?? 0, count);
  const slide = slides[index];
  const root = useMemo(() => (slide ? pageRoots(doc, pageId).find((n) => n.id === slide.id) : undefined), [doc, pageId, slide]);
  // La diapositiva en el origen: el frame raíz se coloca con left/top = x/y y aquí debe empezar en 0,0.
  const node = useMemo(() => (root ? { ...root, x: 0, y: 0 } : undefined), [root]);

  // El documento cambió: sin diapositivas se sale; si la actual desapareció, se acota el índice.
  useEffect(() => {
    if (!presenting) return;
    if (!count) stopPresentation();
    else if (presenting.index !== index) useEditor.setState({ presenting: { pageId: presenting.pageId, index } });
  }, [presenting, count, index]);

  // Pantalla completa sobre la capa; si el navegador la niega, la capa ya ocupa la ventana igual.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    let entered = false;
    const onChange = () => {
      if (document.fullscreenElement === el) entered = true;
      else if (entered) stopPresentation();
    };
    document.addEventListener("fullscreenchange", onChange);
    el.requestFullscreen?.().catch(() => {
      // Sin permiso (o sin gesto del usuario): seguimos a tamaño de ventana.
    });
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      if (document.fullscreenElement === el) void document.exitFullscreen().catch(() => {});
    };
  }, []);

  // Tamaño de la vista: cambia al entrar o salir de pantalla completa y al redimensionar la ventana.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setView({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Teclas en captura sobre la ventana: van antes que avisos, tooltips o cualquier otro oyente del editor.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab") {
        // Foco atrapado: la capa es lo único enfocable.
        e.preventDefault();
        ref.current?.focus({ preventScroll: true });
        return;
      }
      const action = presenterAction(e);
      if (!action) return;
      e.preventDefault();
      e.stopPropagation();
      if (action === "exit") {
        stopPresentation();
        return;
      }
      const s = useEditor.getState();
      const current = s.presenting;
      if (!current || !s.doc) return;
      const total = slidesOf(s.doc, current.pageId).length;
      const next = applyAction(action, current.index, total);
      if (next !== current.index) useEditor.setState({ presenting: { pageId: current.pageId, index: next } });
    };
    // Si el foco se escapa (clic en otra ventana que vuelve, un aviso que se enfoca…), vuelve a la capa.
    const onFocusIn = (e: FocusEvent) => {
      const el = ref.current;
      if (el && e.target instanceof Node && !el.contains(e.target)) el.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, []);

  // Contador visible al mover el ratón; se oculta tras 2 s quieto (un único setTimeout reprogramado).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wake = () => {
      setIdle(false);
      clearTimeout(timer);
      timer = setTimeout(() => setIdle(true), COUNTER_IDLE_MS);
    };
    wake();
    window.addEventListener("pointermove", wake);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", wake);
    };
  }, []);

  const width = slide?.width ?? 0;
  const height = slide?.height ?? 0;
  const scale = fitScale(width, height, view.w, view.h);
  const stage: CSSProperties = {
    position: "relative",
    width,
    height,
    transform: `scale(${scale})`,
    transformOrigin: "0 0",
    ["--jav-zoom" as string]: scale,
  };

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label="Presentación"
      tabIndex={-1}
      data-jav-presenter=""
      className={`fixed inset-0 z-[100] grid place-items-center overflow-hidden bg-black outline-none select-none ${idle ? "cursor-none" : ""}`}
      onClick={() => {
        const s = useEditor.getState();
        const current = s.presenting;
        if (!current || !s.doc) return;
        const next = applyAction("next", current.index, slidesOf(s.doc, current.pageId).length);
        if (next !== current.index) useEditor.setState({ presenting: { pageId: current.pageId, index: next } });
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {node && (
        // Cambiar de diapositiva remonta el contenedor: fundido corto (140 ms), nada con reduced motion.
        <div
          key={node.id}
          aria-hidden="true"
          className="pointer-events-none overflow-hidden animate-fade-in motion-reduce:animate-none"
          style={{ width: width * scale, height: height * scale }}
        >
          <div style={stage}>
            <NodeView node={node} parentLayout="root" />
          </div>
        </div>
      )}
      <p
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-md bg-white/10 px-2.5 py-1 font-mono text-[12px] tabular-nums text-white/70 transition-opacity duration-150 motion-reduce:transition-none ${idle ? "opacity-0" : "opacity-100"}`}
      >
        {counterText(index, count)}
      </p>
      <p role="status" aria-live="polite" className="sr-only">
        {slide ? slideAnnouncement(index, count, slide.name) : ""}
      </p>
    </div>
  );
}
