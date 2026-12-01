import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useEditor } from "../../state/store.ts";

/**
 * Mostrar u ocultar los paneles laterales a la vista (antes solo en «⋯» y ⌘\). Vive en la barra de herramientas
 * del canvas, que sigue visible con los paneles ocultos: así siempre hay un camino de vuelta.
 */
export function PanelsToggle() {
  const panels = useEditor((s) => s.panels);
  const label = panels ? "Ocultar paneles" : "Mostrar paneles";
  return (
    <button
      type="button"
      data-tip={label}
      data-tip-key="⌘\"
      aria-label={label}
      aria-pressed={!panels}
      aria-keyshortcuts="Meta+\"
      onClick={() => useEditor.getState().togglePanels()}
      className="flex h-8 items-center rounded-lg px-2 text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
    >
      {panels ? <PanelLeftClose size={15} aria-hidden /> : <PanelLeftOpen size={15} aria-hidden />}
    </button>
  );
}
