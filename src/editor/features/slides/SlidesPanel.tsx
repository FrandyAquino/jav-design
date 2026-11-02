import { FileDown, Play } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type RefObject } from "react";
import type { JavNode } from "../../../core/model/types.ts";
import { activePage } from "../../lib/doc.ts";
import { moveSlideOp, slideIndexOf, slidesOf, type Slide } from "../../lib/slides.ts";
import { sendOps } from "../../services/net.ts";
import { downloadPresentationPdf } from "../../state/exportImage.ts";
import { startPresentation } from "../../state/presentation.ts";
import { useEditor } from "../../state/store.ts";
import { NodeView } from "../canvas/NodeView.tsx";

/** Ancho máximo de la miniatura y alto máximo relativo (frames muy altos se encajan, no se estiran). */
const THUMB_MAX_W = 200;
const THUMB_MAX_RATIO = 1.25;
const DRAG_TYPE = "application/x-jav-slide";

type DropAt = { index: number; after: boolean };

/** Posición final entre diapositivas al soltar `from` antes/después de `index`. */
function dropTarget(from: number, at: DropAt): number {
  if (at.after) return from <= at.index ? at.index : at.index + 1;
  return from < at.index ? at.index - 1 : at.index;
}

/**
 * Pestaña «Diapositivas» (spec 029 · D2): cada frame raíz visible de la página es una diapositiva.
 * Clic selecciona y centra; arrastrar (o ⌥↑/⌥↓) reordena con un `move` (un ⌘Z).
 */
export function SlidesPanel() {
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => activePage(s)?.id ?? "");
  const slides = useMemo(() => (doc && pageId ? slidesOf(doc, pageId) : []), [doc, pageId]);
  const selection = useEditor((s) => s.selection);
  const [exporting, setExporting] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ from: number; at: DropAt | null } | null>(null);
  const [announce, setAnnounce] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef(new Map<string, HTMLDivElement>());
  const pendingFocus = useRef<string | null>(null);
  const empty = slides.length === 0;
  const thumbW = useThumbWidth(listRef, !empty);

  // Tras reordenar con teclado, el foco sigue a la diapositiva cuando llega el documento nuevo.
  useEffect(() => {
    const id = pendingFocus.current;
    if (!id) return;
    // Un solo documento nuevo basta: si la op se perdió o se rechazó, no se queda esperando para siempre.
    pendingFocus.current = null;
    itemRefs.current.get(id)?.focus();
  }, [slides]);

  const selectedIds = new Set(selection);
  const tabbableId = (focusId && slides.some((s) => s.id === focusId) ? focusId : slides.find((s) => selectedIds.has(s.id))?.id) ?? slides[0]?.id ?? null;

  const reveal = (slide: Slide) => {
    const s = useEditor.getState();
    s.setSelection([slide.id]);
    s.requestFit([slide.id]);
  };

  const move = (from: number, to: number) => {
    const current = useEditor.getState().doc;
    if (!current) return false;
    const op = moveSlideOp(current, pageId, slides, from, to);
    if (!op) return false;
    sendOps([op], "Reordenar diapositivas");
    setAnnounce(`«${slides[from]!.name}» pasa a la posición ${to + 1} de ${slides.length}`);
    return true;
  };

  const focusAt = (index: number) => {
    const slide = slides[index];
    if (!slide) return;
    setFocusId(slide.id);
    itemRefs.current.get(slide.id)?.focus();
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>, index: number) => {
    const slide = slides[index]!;
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      e.stopPropagation();
      // `sendOps` no es optimista: hasta que vuelve el documento, `slides` es el de antes y un segundo ⌥↑/⌥↓
      // (o la tecla mantenida) repetiría el mismo movimiento en vez de dar otro paso.
      if (e.repeat || pendingFocus.current) return;
      const to = index + (e.key === "ArrowUp" ? -1 : 1);
      if (to >= 0 && to < slides.length && move(index, to)) {
        pendingFocus.current = slide.id;
        // Sin respuesta (sin conexión, op rechazada) el panel vuelve a aceptar teclas.
        setTimeout(() => {
          if (pendingFocus.current === slide.id) pendingFocus.current = null;
        }, 2000);
      }
      return;
    }
    const next = e.key === "ArrowDown" ? index + 1 : e.key === "ArrowUp" ? index - 1 : e.key === "Home" ? 0 : e.key === "End" ? slides.length - 1 : null;
    if (next !== null) {
      e.preventDefault();
      e.stopPropagation();
      focusAt(Math.max(0, Math.min(slides.length - 1, next)));
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      reveal(slide);
    }
  };

  const onDragOver = (e: DragEvent<HTMLDivElement>, index: number) => {
    if (!drag || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const box = e.currentTarget.getBoundingClientRect();
    const after = e.clientY > box.top + box.height / 2;
    if (drag.at?.index !== index || drag.at.after !== after) setDrag({ from: drag.from, at: { index, after } });
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!drag?.at) return;
    e.preventDefault();
    move(drag.from, dropTarget(drag.from, drag.at));
    setDrag(null);
  };

  const pdf = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await downloadPresentationPdf(pageId);
    } finally {
      setExporting(false);
    }
  };

  const count = `${slides.length} ${slides.length === 1 ? "diapositiva" : "diapositivas"}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-line px-2">
        <span className="min-w-0 flex-1 truncate pl-1 text-[11px] text-muted tabular-nums">{empty ? "" : count}</span>
        <button
          type="button"
          onClick={() => void pdf()}
          disabled={empty || exporting}
          data-tip={empty ? "Crea un frame para exportar" : exporting ? "Exportando la presentación…" : "Descargar la presentación en PDF"}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-field px-2 text-[12px] font-medium text-fg transition-colors duration-150 hover:bg-panel-hi disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-field motion-reduce:transition-none"
        >
          <FileDown size={13} aria-hidden="true" />
          PDF
        </button>
        <button
          type="button"
          onClick={() => startPresentation(pageId)}
          disabled={empty}
          aria-keyshortcuts="Meta+Enter Control+Enter"
          data-tip={empty ? "Crea un frame para presentar" : "Presentar desde la diapositiva seleccionada"}
          data-tip-key="⌘↵"
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-accent px-2.5 text-[12px] font-medium text-white transition-colors duration-150 hover:bg-accent-hi disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-accent motion-reduce:transition-none"
        >
          <Play size={12} aria-hidden="true" />
          Presentar
        </button>
      </div>
      {empty ? (
        <div className="flex flex-1 items-start justify-center px-5 pt-10">
          <p className="max-w-[220px] text-center text-[12px] leading-snug text-muted">
            Cada frame de primer nivel de la página es una diapositiva. Crea un frame para empezar.
          </p>
        </div>
      ) : (
        <div
          ref={listRef}
          role="listbox"
          aria-label="Diapositivas"
          aria-describedby="slides-help"
          className="min-h-0 flex-1 overflow-y-auto px-2 py-2"
          onDragLeave={(e) => {
            if (drag && !e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag({ from: drag.from, at: null });
          }}
        >
          {slides.map((slide, i) => {
            const selected = selectedIds.has(slide.id);
            const line = drag?.at?.index === i && dropTarget(drag.from, drag.at) !== drag.from ? (drag.at.after ? "after" : "before") : null;
            return (
              <div
                key={slide.id}
                ref={(el) => {
                  if (el) itemRefs.current.set(slide.id, el);
                  else itemRefs.current.delete(slide.id);
                }}
                role="option"
                aria-selected={selected}
                aria-posinset={i + 1}
                aria-setsize={slides.length}
                aria-label={`${i + 1}. ${slide.name}`}
                aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                tabIndex={tabbableId === slide.id ? 0 : -1}
                draggable
                onFocus={() => setFocusId(slide.id)}
                onClick={() => reveal(slide)}
                onKeyDown={(e) => onKey(e, i)}
                onDragStart={(e) => {
                  e.dataTransfer.setData(DRAG_TYPE, slide.id);
                  e.dataTransfer.effectAllowed = "move";
                  setDrag({ from: i, at: null });
                }}
                onDragEnd={() => setDrag(null)}
                onDragOver={(e) => onDragOver(e, i)}
                onDrop={onDrop}
                className={`relative flex cursor-default gap-2 rounded-lg p-1.5 outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-accent motion-reduce:transition-none ${selected ? "bg-accent/15" : "hover:bg-field"} ${drag?.from === i ? "opacity-50" : ""}`}
              >
                {line && <span aria-hidden="true" className={`pointer-events-none absolute inset-x-1.5 h-0.5 rounded-full bg-accent ${line === "before" ? "-top-px" : "-bottom-px"}`} />}
                <span className={`w-4 shrink-0 pt-0.5 text-right text-[11px] tabular-nums ${selected ? "text-accent-soft" : "text-muted"}`}>{i + 1}</span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <SlideThumb slide={slide} width={thumbW} />
                  <span className={`truncate text-[12px] ${selected ? "text-fg" : "text-muted-hi"}`}>{slide.name}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <p id="slides-help" className="sr-only">
        Intro centra la diapositiva. Alt y flechas arriba o abajo la reordenan.
      </p>
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
    </div>
  );
}

/** Ancho de la miniatura según el panel: como mucho 200 px, menos el número y los márgenes. */
function useThumbWidth(ref: RefObject<HTMLDivElement | null>, active: boolean): number {
  const [width, setWidth] = useState(THUMB_MAX_W);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      // px-2 de la lista, p-1.5 de la fila, número w-4 y gap-2.
      const inner = el.clientWidth - 16 - 12 - 16 - 8;
      setWidth(Math.max(80, Math.min(THUMB_MAX_W, Math.floor(inner))));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, active]);
  return width;
}

/**
 * Miniatura: el frame pintado con el mismo `NodeView` del canvas, escalado con `transform`, sin eventos ni foco.
 * Si se está editando un texto de esta diapositiva, un rectángulo (el `EditableText` del canvas no debe duplicarse).
 */
const SlideThumb = memo(function SlideThumb({ slide, width }: { slide: Slide; width: number }) {
  const node = useEditor((s) => (s.doc ? s.doc.pages.find((p) => p.children.some((n) => n.id === slide.id))?.children.find((n) => n.id === slide.id) : undefined));
  const editingHere = useEditor((s) => !!s.doc && !!s.editingText && slideIndexOf(s.doc, [slide], s.editingText) === 0);
  const scale = Math.min(width / slide.width, (width * THUMB_MAX_RATIO) / slide.height);
  const w = slide.width * scale;
  const h = slide.height * scale;
  return (
    <div aria-hidden="true" className="pointer-events-none flex items-center justify-center overflow-hidden rounded-md bg-stage" style={{ width, height: h }}>
      <div className="relative overflow-hidden" style={{ width: w, height: h }} inert>
        {node && !editingHere ? <ThumbWorld node={node} scale={scale} /> : <div className="size-full bg-field" />}
      </div>
    </div>
  );
});

function ThumbWorld({ node, scale }: { node: JavNode; scale: number }) {
  const x = node.x ?? 0;
  const y = node.y ?? 0;
  return (
    <div style={{ position: "absolute", left: 0, top: 0, transformOrigin: "0 0", transform: `scale(${scale}) translate(${-x}px, ${-y}px)` }}>
      <NodeView node={node} parentLayout="root" />
    </div>
  );
}
