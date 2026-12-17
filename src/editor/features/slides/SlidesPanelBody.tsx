import { DeckControls } from "./DeckControls.tsx";
import { PptxDownload } from "./PptxDownload.tsx";
import { SlideTransitionField } from "./SlideTransitionField.tsx";
import { GripVertical, NotebookText, Plus } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type RefObject } from "react";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import { speakerNotesOf } from "../../../core/model/speakerNotes.ts";
import { moveSlideOp, slideIndexOf, type Slide } from "../../lib/slides.ts";
import { sendOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { NodeView } from "../canvas/NodeView.tsx";
import { SlideNotesField } from "./SlideNotesField.tsx";
import { activeSlideIndex } from "./slideNotesModel.ts";

/** Ancho máximo de la miniatura y alto máximo relativo (frames muy altos se encajan, no se estiran). */
const THUMB_MAX_W = 222;
const THUMB_MAX_RATIO = 1.25;
const DRAG_TYPE = "application/x-jav-slide";

type DropAt = { index: number; after: boolean };

/** Posición final entre diapositivas al soltar `from` antes/después de `index`. */
function dropTarget(from: number, at: DropAt): number {
  if (at.after) return from <= at.index ? at.index : at.index + 1;
  return from < at.index ? at.index - 1 : at.index;
}

/**
 * Lista de diapositivas y «Notas» de la pestaña «Diapositivas» (spec 029 · D2, spec 036). Clic selecciona y centra;
 * arrastrar (o ⌥↑/⌥↓) reordena con un `move` (un ⌘Z). Diferida: la carga `SlidesPanel.tsx`, que pinta la cabecera.
 */
export function SlidesPanelBody({ doc, pageId, slides }: { doc: JavDocument | null; pageId: string; slides: readonly Slide[] }) {
  const selection = useEditor((s) => s.selection);
  const connected = useEditor((s) => s.connected);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ from: number; at: DropAt | null } | null>(null);
  const [announce, setAnnounce] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef(new Map<string, HTMLDivElement>());
  const pendingFocus = useRef<string | null>(null);
  const empty = slides.length === 0;
  // Notas por diapositiva: se leen de las raíces de la página, no se guardan aparte.
  const notes = useMemo(() => {
    const out = new Map<string, string>();
    const roots = doc?.pages.find((p) => p.id === pageId)?.children ?? [];
    for (const n of roots) {
      const t = speakerNotesOf(n);
      if (t) out.set(n.id, t);
    }
    return out;
  }, [doc, pageId]);
  const activeIdx = doc ? activeSlideIndex(doc, slides, selection) : -1;
  const activeSlide = activeIdx >= 0 ? slides[activeIdx]! : null;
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

  const count = `${slides.length} ${slides.length === 1 ? "diapositiva" : "diapositivas"}`;
  return (
    <>
      <DeckControls key={`${useEditor.getState().docId}:${pageId}`} pageId={pageId} />
      {empty ? (
        <div className="flex flex-1 items-start justify-center px-5 pt-6">
          <p className="max-w-[220px] text-center text-[12px] leading-snug text-[var(--shell-muted)]">
            Cada frame de primer nivel de la página es una diapositiva. Crea un frame para empezar.
          </p>
        </div>
      ) : (
        <>
          {/* Pen ha4WG · «Slides Head». */}
          <div className="flex shrink-0 items-baseline gap-2 px-0.5 pt-1">
            <h3 className="m-0 min-w-0 flex-1 truncate text-[12px] leading-[15px] font-semibold text-[var(--shell-ink)]">Orden de la presentación</h3>
            <span className="shrink-0 text-[11px] leading-[13px] text-[var(--shell-faint)] tabular-nums">{count}</span>
          </div>
          <div
            ref={listRef}
            role="listbox"
            aria-label="Diapositivas"
            aria-describedby="slides-help"
            className="flex min-h-0 shrink flex-col gap-1.5 overflow-y-auto p-0.5"
            onDragLeave={(e) => {
              if (drag && !e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag({ from: drag.from, at: null });
            }}
          >
            {slides.map((slide, i) => {
              const selected = selectedIds.has(slide.id);
              // Activa = la que contiene la selección (Pen · «Slide Item» con una capa interior seleccionada).
              const active = selected || i === activeIdx;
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
                  aria-label={`${i + 1}. ${slide.name}${notes.has(slide.id) ? ", con notas" : ""}`}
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
                  className={`relative flex shrink-0 cursor-default gap-2.5 rounded-xl p-2 outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--shell-accent)] motion-reduce:transition-none ${active ? "jav-well" : "hover:bg-[var(--shell-active)]"} ${drag?.from === i ? "opacity-50" : ""}`}
                >
                  {line && <span aria-hidden="true" className={`pointer-events-none absolute inset-x-2 h-0.5 rounded-full bg-[var(--shell-accent)] ${line === "before" ? "-top-1" : "-bottom-1"}`} />}
                  <span className="flex w-4 shrink-0 flex-col items-center gap-1.5 py-1">
                    <span className={`text-[12px] leading-[15px] font-semibold tabular-nums ${active ? "text-[var(--shell-accent)]" : "text-[var(--shell-faint)]"}`}>{i + 1}</span>
                    <GripVertical size={12} aria-hidden="true" className="text-[var(--shell-faint)]" />
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <SlideThumb slide={slide} width={thumbW} selected={active} />
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="min-w-0 flex-1 truncate text-[12px] leading-[15px] font-semibold text-[var(--shell-ink)]">{slide.name}</span>
                      {notes.has(slide.id) && <NotebookText size={11} aria-hidden="true" data-tip="Tiene notas del presentador" className="shrink-0 text-[var(--shell-faint)]" />}
                      <span className="shrink-0 text-[11px] leading-[13px] text-[var(--shell-faint)] tabular-nums">{Math.round(slide.width)} × {Math.round(slide.height)}</span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
      {/* Pen · «Add Slide Slot»: cada frame raíz es una diapositiva, así que añadir una es dibujar un frame (F). */}
      <button
        type="button"
        onClick={() => useEditor.getState().setTool("frame")}
        data-tip="Dibuja un frame en el lienzo"
        data-tip-key="F"
        className="flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-[var(--shell-faint2)] text-[12px] leading-[15px] text-[var(--shell-muted)] transition-colors duration-150 hover:bg-[var(--shell-active)] hover:text-[var(--shell-ink)] motion-reduce:transition-none"
      >
        <Plus size={13} aria-hidden="true" />
        Añadir frame como diapositiva
      </button>
      <div aria-hidden="true" className="min-h-0 flex-1" />
      {!empty && <SlideTransitionField slideId={activeSlide?.id ?? null} connected={connected} />}
      {!empty && <hr className="jav-divider" />}
      {!empty && <SlideNotesField slide={activeSlide} saved={activeSlide ? (notes.get(activeSlide.id) ?? "") : ""} connected={connected} />}
      <PptxDownload key={`pptx:${useEditor.getState().docId}:${pageId}`} pageId={pageId} disabled={empty || !connected} />
      <p id="slides-help" className="sr-only">
        Intro centra la diapositiva. Alt y flechas arriba o abajo la reordenan.
      </p>
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
    </>
  );
}

/** Ancho de la miniatura según el panel: como mucho 200 px, menos el número y los márgenes. */
function useThumbWidth(ref: RefObject<HTMLDivElement | null>, active: boolean): number {
  const [width, setWidth] = useState(THUMB_MAX_W);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      // p-0.5 de la lista, p-2 de la fila, número w-4 y gap-2.5 (Pen · «Slide Item»).
      const inner = el.clientWidth - 4 - 16 - 16 - 10;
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
const SlideThumb = memo(function SlideThumb({ slide, width, selected }: { slide: Slide; width: number; selected: boolean }) {
  const node = useEditor((s) => (s.doc ? s.doc.pages.find((p) => p.children.some((n) => n.id === slide.id))?.children.find((n) => n.id === slide.id) : undefined));
  const editingHere = useEditor((s) => !!s.doc && !!s.editingText && slideIndexOf(s.doc, [slide], s.editingText) === 0);
  const scale = Math.min(width / slide.width, (width * THUMB_MAX_RATIO) / slide.height);
  const w = slide.width * scale;
  const h = slide.height * scale;
  return (
    <div aria-hidden="true" className={`pointer-events-none relative flex items-center justify-center overflow-hidden rounded-md bg-[var(--shell-canvas)] after:absolute after:inset-0 after:z-10 after:rounded-md after:ring-inset after:content-[''] ${selected ? "after:ring-2 after:ring-[var(--shell-accent)]" : "after:ring-1 after:ring-[var(--shell-border)]"}`} style={{ width, height: h }}>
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
