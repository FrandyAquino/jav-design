import { Kanban, LogOut } from "lucide-react";
import { useEditor } from "../../state/store.ts";
import { toggleWhiteboard, useWhiteboard } from "./whiteboard.ts";

/**
 * Entrar / salir del modo pizarra desde la barra de herramientas. Dentro, el botón dice «Salir de pizarra» con texto
 * visible (no solo icono): salir nunca queda escondido aunque los paneles estén ocultos.
 */
export function WhiteboardToggle() {
  const on = useWhiteboard();
  const hasDoc = useEditor((s) => !!s.doc);
  const label = on ? "Salir de pizarra" : "Modo pizarra";
  return (
    <button
      type="button"
      data-jav-whiteboard-toggle=""
      data-tip={on ? "Salir del modo pizarra (restaura los paneles)" : "Modo pizarra: notas y formas para planificar con el agente"}
      aria-label={label}
      aria-pressed={on}
      disabled={!on && !hasDoc}
      onClick={toggleWhiteboard}
      className={`flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12px] font-medium transition-colors duration-150 disabled:opacity-40 motion-reduce:transition-none ${
        on ? "bg-panel-hi text-fg hover:bg-field" : "text-muted hover:bg-field hover:text-fg"
      }`}
    >
      {on ? <LogOut size={15} aria-hidden /> : <Kanban size={15} aria-hidden />}
      {/* Dentro de la pizarra el texto se ve siempre; fuera, solo con sitio (el nombre ya va en aria-label). */}
      <span className={on ? "whitespace-nowrap" : "hidden whitespace-nowrap @[560px]:inline"}>{on ? "Salir de pizarra" : "Pizarra"}</span>
    </button>
  );
}
