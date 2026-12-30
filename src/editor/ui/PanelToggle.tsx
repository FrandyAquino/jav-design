import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useEditor } from "../state/store.ts";

/**
 * Un solo acceso para los dos paneles laterales (como la barra de título de Pen): oculta o enseña Capas e Inspector a
 * la vez, sin desmontar su contenido. ⌘\ hace lo mismo. Vive en la cabecera, siempre en el mismo sitio.
 */
export function PanelToggle({ className = "" }: { className?: string }) {
  const shown = useEditor((s) => s.panels);
  const label = shown ? "Ocultar paneles" : "Mostrar paneles";
  const Icon = shown ? PanelLeftClose : PanelLeftOpen;
  return <button
    type="button"
    aria-label={label}
    aria-expanded={shown}
    aria-controls="editor-panel-left editor-panel-right"
    aria-keyshortcuts={"Meta+\\ Control+\\"}
    data-tip={`${label} · ⌘\\`}
    data-panel-toggle="both"
    className={`jav-action grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-field hover:text-fg ${className}`}
    onClick={() => useEditor.getState().togglePanels()}
  ><Icon size={16} aria-hidden /></button>;
}
