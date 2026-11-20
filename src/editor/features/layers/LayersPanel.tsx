import { lazy, Suspense, useRef, useState, type KeyboardEvent } from "react";
import { pageRoots } from "../../lib/doc.ts";
import { useEditor } from "../../state/store.ts";
import { ResizeHandle, usePanelWidth } from "../../ui/ResizeHandle.tsx";
import { SlidesPanel } from "../slides/SlidesPanel.tsx";
import { LayersTree } from "./LayersTree.tsx";
import { PagesPanel } from "./PagesPanel.tsx";

const LibrariesPanel = lazy(() => import("../libraries/LibrariesPanel.tsx").then(m => ({ default: m.LibrariesPanel })));

type LeftTab = "layers" | "libraries" | "slides";
const LEFT_TABS: { id: LeftTab; label: string }[] = [
  { id: "layers", label: "Capas" },
  { id: "libraries", label: "Librerías" },
  { id: "slides", label: "Diapositivas" },
];

function readLeftTab(): LeftTab {
  try {
    const saved = localStorage.getItem("jav.leftTab");
    return saved === "libraries" || saved === "slides" ? saved : "layers";
  } catch {
    return "layers";
  }
}

export function LayersPanel() {
  const panel = usePanelWidth("layers", 240, 200, 440);
  const shown = useEditor((s) => s.panels);
  const count = useEditor((s) => pageRoots(s.doc, s.pageId || s.doc?.pages[0]?.id || "").length);
  const [tab, setTabState] = useState<LeftTab>(readLeftTab);
  // Renombrar desde el menú contextual con otra pestaña abierta: vuelve a Capas para mostrar el campo.
  const renaming = useEditor((s) => s.renaming);
  if (renaming && tab !== "layers") setTabState("layers");
  const tabRefs = useRef<Record<LeftTab, HTMLButtonElement | null>>({ layers: null, libraries: null, slides: null });
  const setTab = (next: LeftTab) => {
    setTabState(next);
    try {
      localStorage.setItem("jav.leftTab", next);
    } catch {
      // Sin almacenamiento disponible.
    }
  };
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    e.stopPropagation();
    const i = LEFT_TABS.findIndex((t) => t.id === tab);
    const n = LEFT_TABS.length;
    const j = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + n) % n;
    const next = LEFT_TABS[j]!.id;
    setTab(next);
    tabRefs.current[next]?.focus();
  };
  return (
    // Cerrado se oculta sin desmontar: conserva plegado, foco y scroll del árbol.
    <aside hidden={!shown} aria-label="Capas, librerías y diapositivas" style={{ width: panel.width }} className="relative flex shrink-0 flex-col border-r border-line bg-panel">
      <ResizeHandle panel={panel} edge="right" label="Ancho del panel de capas" />
      <PagesPanel />
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line pl-1.5 pr-3">
        {/* Tres pestañas a 200 px de panel no caben siempre: la lista se desplaza en horizontal antes que recortar nombres. */}
        <div role="tablist" aria-label="Panel izquierdo" className="flex min-w-0 items-center gap-0.5 overflow-x-auto p-px [scrollbar-width:none]">
          {LEFT_TABS.map((t) => (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              id={`left-tab-${t.id}`}
              role="tab"
              aria-selected={tab === t.id}
              aria-controls={`left-panel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => setTab(t.id)}
              onKeyDown={onTabKey}
              className={`flex h-7 shrink-0 items-center rounded-md px-2 text-[12px] font-medium transition-colors duration-150 ${tab === t.id ? "bg-panel-hi text-fg" : "text-muted hover:bg-field hover:text-fg"}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {tab === "layers" && (
          <span className="ml-auto text-[11px] text-muted tabular-nums" title={`${count} capas en la raíz de la página`}>
            {count}
          </span>
        )}
      </div>
      {/* Solo la pestaña activa monta contenido y suscripciones al documento. */}
      {LEFT_TABS.map((t) => (
        <div
          key={t.id}
          id={`left-panel-${t.id}`}
          role="tabpanel"
          aria-labelledby={`left-tab-${t.id}`}
          hidden={tab !== t.id}
          className={`min-h-0 flex-1 flex-col ${tab === t.id ? "flex animate-fade-in motion-reduce:animate-none" : "hidden"}`}
        >
          {tab === t.id && (t.id === "layers" ? <LayersTree /> : t.id === "libraries" ? <Suspense fallback={<p role="status" className="p-3 text-xs text-muted">Cargando librerías…</p>}><LibrariesPanel /></Suspense> : <SlidesPanel />)}
        </div>
      ))}
    </aside>
  );
}
