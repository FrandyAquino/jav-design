import { MousePointer2, PenTool } from "lucide-react";
import { Segmented } from "../../ui/fields.tsx";
import { isMac } from "../../ui/tooltipModel.ts";
import { useEditor } from "../../state/store.ts";

type Mode = "move" | "pen";

/**
 * Barra del modo edición de puntos (spec 020 · D11): arriba y centrada como `InteractBar`. Dice dónde estás,
 * cambia entre Mover y Pluma y sale con «Hecho». La pista se oculta con menos de 560 px de canvas y es lo
 * primero que se recorta. `announce` es la región `status` del modo (la rellena `PathEditLayer`).
 */
export function PathEditBar({ mode, onMode, onDone, announce }: { mode: Mode; onMode: (m: Mode) => void; onDone: () => void; announce: string }) {
  // Sin conexión, App pinta una banda de 32 px arriba del canvas: la barra baja como `InteractBar`.
  const offline = useEditor((s) => !s.connected && !!s.doc);
  const hint = `Doble clic en un punto: curva o esquina. ${isMac() ? "⌥" : "Alt"} clic en un tramo: cortar.`;
  return (
    <div className={`@container pointer-events-none absolute inset-x-0 flex justify-center px-4 ${offline ? "top-11" : "top-3"}`}>
      <div
        data-jav-ignore=""
        role="group"
        aria-label="Editar trazado"
        className="pointer-events-auto flex min-w-0 animate-fade-in items-center gap-2 rounded-lg border border-line bg-panel/95 p-1 pl-2.5 shadow-2xl shadow-black/40 backdrop-blur motion-reduce:animate-none"
      >
        <PenTool size={13} aria-hidden className="shrink-0 text-accent-soft" />
        <span className="shrink-0 text-[12px] font-medium whitespace-nowrap text-fg">Editar trazado</span>
        <div className="w-[60px] shrink-0">
          <Segmented<Mode>
            label="Herramienta de edición"
            value={mode}
            onChange={onMode}
            options={[
              { value: "move", label: <MousePointer2 size={12} aria-hidden />, title: "Mover puntos" },
              { value: "pen", label: <PenTool size={12} aria-hidden />, title: "Pluma: añadir puntos" },
            ]}
          />
        </div>
        <span className="hidden min-w-0 truncate text-[11px] text-muted @[560px]:inline" data-tip={hint}>
          {hint}
        </span>
        <button
          type="button"
          onClick={onDone}
          aria-keyshortcuts="Enter"
          data-tip="Salir de la edición"
          className="h-7 shrink-0 rounded-md px-2.5 text-[12px] font-medium text-fg transition-colors duration-150 hover:bg-panel-hi active:bg-panel-hi motion-reduce:transition-none"
        >
          Hecho
        </button>
        <span role="status" aria-live="polite" className="sr-only">
          {announce}
        </span>
      </div>
    </div>
  );
}
