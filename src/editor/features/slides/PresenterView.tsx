import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Monitor, MonitorPlay } from "lucide-react";
import { speakerNotesOf } from "../../../core/model/speakerNotes.ts";
import type { JavNode } from "../../../core/model/types.ts";
import { pageRoots } from "../../lib/doc.ts";
import { slidesOf, type Slide } from "../../lib/slides.ts";
import { stopPresentation } from "../../state/presentation.ts";
import { presentHere, retryAudience, usePresentSession } from "../../state/presentationSession.ts";
import { useEditor } from "../../state/store.ts";
import { NodeView } from "../canvas/NodeView.tsx";
import { PresentStage } from "./PresentStage.tsx";
import { PresentTools } from "./PresentTools.tsx";
import { PresenterNotes } from "./PresenterNotes.tsx";
import { PresenterTimer } from "./PresenterTimer.tsx";
import { clampIndex, counterText } from "./presenterModel.ts";
import { audienceBand, audienceChip, nextLabel } from "./presenterViewModel.ts";

/** Diapositivas, índice acotado, actual y siguiente, recalculados del documento (como en la 029). */
function useDeck() {
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.presenting?.pageId ?? "");
  const rawIndex = useEditor((s) => s.presenting?.index ?? 0);
  const slides = useMemo(() => (doc && pageId ? slidesOf(doc, pageId) : []), [doc, pageId]);
  const index = clampIndex(rawIndex, slides.length);
  const roots = useMemo(() => (doc && pageId ? pageRoots(doc, pageId) : []), [doc, pageId]);
  const current = slides[index];
  const next = slides[index + 1] ?? null;
  const currentNode = current ? roots.find((n) => n.id === current.id) : undefined;
  const nextNode = next ? roots.find((n) => n.id === next.id) : undefined;
  return { slides, index, current, next, currentNode, nextNode };
}

/** Una diapositiva fija, encajada (`contain`) y centrada en su caja; sin eventos ni foco. Mismo `NodeView` que el canvas. */
const SlidePreview = memo(function SlidePreview({ node, slide }: { node: JavNode; slide: Slide }) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setBox((b) => (b.w === el.clientWidth && b.h === el.clientHeight ? b : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const origin = useMemo(() => ({ ...node, x: 0, y: 0 }), [node]);
  const scale = slide.width > 0 && slide.height > 0 ? Math.min(box.w / slide.width, box.h / slide.height) : 0;
  return (
    <div ref={ref} aria-hidden="true" className="pointer-events-none relative size-full overflow-hidden">
      {scale > 0 && (
        <div
          className="absolute overflow-hidden rounded-[3px]"
          style={{
            width: slide.width * scale,
            height: slide.height * scale,
            left: (box.w - slide.width * scale) / 2,
            top: (box.h - slide.height * scale) / 2,
          }}
        >
          <div style={{ position: "absolute", left: 0, top: 0, width: slide.width, height: slide.height, transformOrigin: "0 0", transform: `scale(${scale})`, ["--jav-zoom" as string]: scale }}>
            <NodeView node={origin} parentLayout="root" />
          </div>
        </div>
      )}
    </div>
  );
});

const SECTION_TITLE = "text-[11px] font-semibold text-muted";

function NextSlide({ next, node, className = "" }: { next: Slide | null; node: JavNode | undefined; className?: string }) {
  return (
    <section aria-labelledby="presenter-next-title" data-jav-presenter-next="" className={`flex min-h-0 min-w-0 flex-col ${className}`}>
      <header className="flex h-9 shrink-0 items-center px-3">
        <h2 id="presenter-next-title" className={SECTION_TITLE}>
          Siguiente
        </h2>
      </header>
      <div className="flex min-h-0 flex-col gap-2 px-3 pb-3">
        {next ? (
          <>
            <div className="aspect-video max-h-[200px] min-h-0 w-full shrink rounded-md bg-stage p-2">
              {node ? <SlidePreview node={node} slide={next} /> : null}
            </div>
            <p className="truncate text-[12px] text-fg" data-tip={next.name || undefined}>
              {next.name.trim() || "Sin nombre"}
            </p>
          </>
        ) : (
          <div className="rounded-md border border-line bg-field p-4 text-[12px] text-muted">Fin de la presentación</div>
        )}
      </div>
    </section>
  );
}

function AudienceBandView() {
  const view = usePresentSession((s) => s.view);
  const audience = usePresentSession((s) => s.audience);
  const band = audienceBand(view, audience);
  if (!band) return null;
  return (
    <div
      role="alert"
      data-jav-presenter-band={audience}
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-danger/40 bg-panel px-3 py-2 text-[12px]"
    >
      <div className="min-w-0 flex-1 basis-[240px]">
        <p className="text-fg">{band.message}</p>
        {band.hint && <p className="text-[11px] text-muted">{band.hint}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {/* Síncronos en el clic: `window.open` necesita el gesto de la persona. */}
        <button
          type="button"
          onClick={retryAudience}
          className="h-7 rounded-md px-2.5 font-medium text-accent-soft transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none"
        >
          {band.retry}
        </button>
        <button
          type="button"
          aria-keyshortcuts="V"
          onClick={presentHere}
          className="h-7 rounded-md px-2.5 text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none"
        >
          Presentar aquí
        </button>
      </div>
    </div>
  );
}

function AudienceChipView() {
  const audience = usePresentSession((s) => s.audience);
  const chip = audienceChip(audience);
  const Icon = chip.where === "other" ? MonitorPlay : Monitor;
  return (
    <span
      role="status"
      aria-label={chip.text}
      data-tip={chip.tip}
      data-jav-presenter-audience={chip.where}
      className="flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-field px-2.5 text-[11px] text-muted-hi"
    >
      <Icon size={12} aria-hidden />
      <span className="hidden @[640px]:inline">{chip.text}</span>
    </span>
  );
}

/**
 * Vista del presentador (spec 036): barra con recuento, temporizador, hora, público y «Terminar»; la diapositiva en
 * vivo (donde se señala y se dibuja, y lo que se hace se ve en la ventana del público) con sus herramientas; a la
 * derecha «Siguiente» y las notas. ≥ 900 px dos columnas; de 640 a 899 la columna baja debajo (siguiente y notas en
 * fila); < 640 sin «Siguiente» (su nombre pasa a la barra). Lo monta `Presenter.tsx`, que pone el diálogo, las teclas,
 * los anuncios y la ayuda.
 */
export function PresenterView({ stageOverlay }: { stageOverlay?: ReactNode }) {
  const { slides, index, current, next, currentNode, nextNode } = useDeck();
  const notes = speakerNotesOf(currentNode);
  const name = current?.name.trim() || "Sin nombre";

  return (
    <div data-jav-presenter-view="" className="@container flex size-full min-w-0 flex-col bg-canvas text-fg">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-3">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="shrink-0 font-mono text-[12px] text-muted-hi tabular-nums">{counterText(index, slides.length)}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-medium leading-tight" data-tip={name}>
              {name}
            </p>
            <p className="truncate text-[11px] leading-tight text-muted @[640px]:hidden">{nextLabel(next ? next.name : null)}</p>
          </div>
        </div>
        <PresenterTimer />
        <AudienceChipView />
        <button
          type="button"
          aria-keyshortcuts="Escape"
          onClick={stopPresentation}
          className="h-8 shrink-0 rounded-md bg-field px-3 text-[12px] font-medium transition-colors duration-150 hover:bg-panel-hi active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
        >
          Terminar
        </button>
      </header>
      <AudienceBandView />
      <div className="flex min-h-0 flex-1 flex-col @[900px]:flex-row">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 p-4">
          <div className="relative min-h-0 flex-1">
            <PresentStage interactive className="rounded-lg" />
            {stageOverlay}
          </div>
          <div className="flex min-w-0 shrink-0 justify-center">
            <PresentTools variant="panel" />
          </div>
        </div>
        <aside
          aria-label="Siguiente y notas"
          className="flex h-[38%] min-h-[180px] shrink-0 border-t border-line bg-panel @[900px]:h-auto @[900px]:w-[36%] @[900px]:min-w-[280px] @[900px]:flex-col @[900px]:border-t-0 @[900px]:border-l"
        >
          <NextSlide
            next={next}
            node={nextNode}
            className="hidden w-[38%] shrink-0 border-r border-line @[640px]:flex @[900px]:w-auto @[900px]:border-r-0 @[900px]:border-b"
          />
          <PresenterNotes notes={notes} className="flex-1" />
        </aside>
      </div>
    </div>
  );
}
