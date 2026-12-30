import { useEffect, useState } from "react";
import { Button } from "../../ui/arc/button/button.tsx";
import { Tabs, TabsList, TabsTrigger } from "../../ui/arc/tabs/tabs.tsx";
import styles from "./EditorPanels.module.css";
import { pageRoots } from "../../lib/doc.ts";
import { useEditor } from "../../state/store.ts";
import { ResizeHandle, usePanelWidth } from "../../ui/ResizeHandle.tsx";
import { SlidesPanel } from "../slides/SlidesPanel.tsx";
import { LayersTree } from "./LayersTree.tsx";
import { PagesPanel } from "./PagesPanel.tsx";

// Conservar solo el módulo, nunca el estado del panel ni el documento anterior.
let loadedLibraries: typeof import("../libraries/LibrariesPanel.tsx") | undefined;

/** Solo se monta al elegir Librerías. El panel puede mostrarse en cuanto resuelve la importación,
 * sin retener el indicador de Suspense durante el primer cambio de pestaña. */
function LibrariesTab() {
  const [panel, setPanel] = useState(() => loadedLibraries);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (panel || failed) return;
    let current = true;
    void import("../libraries/LibrariesPanel.tsx").then(
      module => {
        loadedLibraries = module;
        if (current) setPanel(module);
      },
      () => { if (current) setFailed(true); },
    );
    return () => { current = false; };
  }, [panel, failed]);
  if (panel) return <panel.LibrariesPanel />;
  if (failed) return <p role="alert" className="p-3 text-xs text-muted">
    No se pudieron cargar las librerías. Si el problema continúa, recarga la ventana.
    <Button size="sm" variant="secondary" type="button" onClick={() => setFailed(false)}>Reintentar</Button>
  </p>;
  return <p role="status" className="p-3 text-xs text-muted">Cargando librerías…</p>;
}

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
  const panel = usePanelWidth("layers", 288, 240, 440);
  const shown = useEditor((s) => s.panels && s.leftPanel);
  const count = useEditor((s) => pageRoots(s.doc, s.pageId || s.doc?.pages[0]?.id || "").length);
  const [tab, setTabState] = useState<LeftTab>(readLeftTab);
  // Renombrar desde el menú contextual con otra pestaña abierta: vuelve a Capas para mostrar el campo.
  const renaming = useEditor((s) => s.renaming);
  if (renaming && tab !== "layers") setTabState("layers");
  const setTab = (next: LeftTab) => {
    setTabState(next);
    try {
      localStorage.setItem("jav.leftTab", next);
    } catch {
      // Sin almacenamiento disponible.
    }
  };
  return (
    // Cerrado se oculta sin desmontar: conserva plegado, foco y scroll del árbol.
    <aside id="editor-panel-left" hidden={!shown} aria-label="Capas, librerías y diapositivas" style={{ width: panel.width }} className={`jav-panel ${styles.panel} ${styles.left}`}>
      <ResizeHandle panel={panel} edge="right" label="Ancho del panel de capas" />
      <div className={`jav-sheet ${styles.sheetLeft}`}>
      <PagesPanel />
      <Tabs value={tab} onValueChange={(value) => { if (LEFT_TABS.some(item => item.id === value)) setTab(value as LeftTab); }} className={styles.tabsRoot}>
      <div className={styles.tabsHeader}>
        <TabsList aria-label="Panel izquierdo">
          {LEFT_TABS.map((t) => (
            <TabsTrigger
              key={t.id}
              value={t.id}
              id={`left-tab-${t.id}`}
              aria-controls={`left-panel-${t.id}`}
            >
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {tab === "layers" && (
          <span className={styles.count} title={`${count} ${count === 1 ? "capa" : "capas"} en la raíz de la página`}>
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
          className={styles.content}
        >
          {tab === t.id && (t.id === "layers" ? <LayersTree /> : t.id === "libraries" ? <LibrariesTab /> : <SlidesPanel />)}
        </div>
      ))}
      </Tabs>
      </div>
    </aside>
  );
}
