import { Suspense, lazy, useMemo } from "react";
import { findResolved } from "../../../core/render/resolve.ts";
import { useEditor, type InspectorTab } from "../../state/store.ts";
import { AgentChat } from "../agent/AgentChat.tsx";
import { ROLE_DOT, runningRole } from "../agent/roles.ts";
import { ResizeHandle, usePanelWidth } from "../../ui/ResizeHandle.tsx";
import { MultiInspector } from "./MultiInspector.tsx";
import { PagePanel } from "./PagePanel.tsx";
import { VariablesPanel } from "./VariablesPanel.tsx";

// Diferida: «Código» arrastra los exportadores de core/export, que solo hacen falta al abrir la pestaña.
const CodePanel = lazy(() => import("../code/CodePanel.tsx"));

import { NodeInspector } from "./NodeInspector.tsx";

export function Inspector() {
  const tab = useEditor((s) => s.tab);
  const setTab = useEditor((s) => s.setTab);
  const busyRole = useEditor((s) => runningRole(s.threads));
  // Un solo ancho para todas las pestañas: cambiar de pestaña no mueve el canvas.
  // Mínimo 320 porque el chat no cabe en menos.
  const panel = usePanelWidth("right", 340, 320, 680);
  const shown = useEditor((s) => s.panels);
  const tabs: { id: InspectorTab; label: string }[] = [
    { id: "design", label: "Diseño" },
    { id: "variables", label: "Variables" },
    { id: "agent", label: "Agente" },
    { id: "code", label: "Código" },
  ];
  return (
    // Cerrado se oculta sin desmontar: el chat conserva el borrador y el scroll.
    <aside hidden={!shown} aria-label="Panel derecho" style={{ width: panel.width }} className="relative flex shrink-0 flex-col border-l border-line bg-panel">
      <ResizeHandle panel={panel} edge="left" label="Ancho del panel derecho" />
      <div role="tablist" aria-label="Panel" className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-1.5">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors ${tab === t.id ? "bg-panel-hi text-fg" : "text-muted hover:bg-field hover:text-fg"}`}
          >
            {t.label}
            {t.id === "agent" && busyRole && <span role="status" aria-label="Agente trabajando" className={`size-1.5 rounded-full ${ROLE_DOT[busyRole]}`} />}
          </button>
        ))}
      </div>
      {tab === "agent" ? (
        <div className="min-h-0 flex-1">
          <AgentChat />
        </div>
      ) : tab === "code" ? (
        <div className="min-h-0 flex-1">
          <Suspense fallback={null}>
            <CodePanel />
          </Suspense>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {tab === "design" && <DesignTab />}
          {tab === "variables" && <VariablesPanel />}
        </div>
      )}
    </aside>
  );
}

// ── Diseño ────────────────────────────────────────────────────────────

function DesignTab() {
  const doc = useEditor((s) => s.doc);
  const rawSelection = useEditor((s) => s.selection);
  // Tras deshacer (o un borrado de otro lado) la selección puede apuntar a capas que ya no existen: se ignoran
  // y, si no queda ninguna, se muestra el panel de la página en vez de un Inspector en blanco.
  const selection = useMemo(() => (doc ? rawSelection.filter((id) => findResolved(doc, id)) : rawSelection), [doc, rawSelection]);
  if (!doc) return null;
  if (selection.length === 0) return <PagePanel />;
  if (selection.length > 1) return <MultiInspector key={selection.join(",")} ids={selection} />;
  const id = selection[0];
  const node = findResolved(doc, id);
  if (!node) return null;
  return <NodeInspector key={id} id={id} node={node} />;
}
