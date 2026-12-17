import { PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from "lucide-react";
import { useEditor } from "../state/store.ts";

/** El acceso de reapertura queda en el borde del lienzo, sin desmontar el contenido del panel. */
export function PanelToggle({ side, restore = false, floating = false, className = "" }: {
  side: "left" | "right";
  restore?: boolean;
  /** Botón en relieve sobre el lienzo (36 px), en lugar del botón plano de la cabecera del panel. */
  floating?: boolean;
  className?: string;
}) {
  const shown = useEditor(s => s.panels && (side === "left" ? s.leftPanel : s.rightPanel));
  if (restore && shown) return null;
  const label = `${shown ? "Ocultar" : "Mostrar"} panel ${side === "left" ? "izquierdo" : "derecho"}`;
  const Icon = side === "left" ? (shown ? PanelLeftClose : PanelLeftOpen) : (shown ? PanelRightClose : PanelRightOpen);
  const look = floating
    ? "jav-raised grid size-9 place-items-center rounded-[10px]"
    : "jav-action grid size-7 place-items-center rounded-md text-muted hover:bg-field hover:text-fg";
  return <button
    type="button"
    aria-label={label}
    aria-expanded={shown}
    aria-controls={`editor-panel-${side}`}
    data-tip={label}
    data-panel-toggle={side}
    className={`shrink-0 ${look} ${className}`}
    onClick={() => {
      useEditor.getState().setPanel(side, !shown);
      // El botón de cierre queda oculto: transferimos el foco a su acceso visible (y viceversa).
      requestAnimationFrame(() => {
        const buttons = document.querySelectorAll<HTMLButtonElement>(`[data-panel-toggle="${side}"]`);
        Array.from(buttons).find(button => button.getClientRects().length > 0)?.focus();
      });
    }}
  ><Icon size={floating ? 15 : 16} aria-hidden /></button>;
}
