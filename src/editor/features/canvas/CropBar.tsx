import { useEffect, useState } from "react";
import { Crop, RotateCcw } from "lucide-react";
import { useEditor } from "../../state/store.ts";

const HINT = "Arrastra los bordes para elegir qué se ve; arrastra dentro para mover la imagen.";
const HINT_FLOW = "En auto layout solo cambia el tamaño; la posición la da el flujo.";
const LOADING = "Cargando imagen…";
const ERROR = "No se pudo cargar la imagen para recortarla";

/** «Cargando imagen…» solo si tarda (D7): una carga rápida no parpadea. */
const LOADING_DELAY = 300;

const BUTTON =
  "h-7 shrink-0 rounded-md px-2.5 text-[12px] font-medium text-fg transition-colors duration-150 hover:bg-panel-hi active:bg-panel-hi disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent motion-reduce:transition-none";

interface CropBarProps {
  status: "loading" | "ready" | "error";
  /** Capa en auto layout: la pista cambia. */
  flow: boolean;
  /** Motivo por el que «Aplicar» no puede ahora (cargando, error, sin conexión), o null. */
  blocked: string | null;
  onReset: () => void;
  onCancel: () => void;
  onApply: () => void;
}

/**
 * Barra del modo recorte (spec 023 · D7): arriba y centrada como `PenBar`. «Aplicar» es la acción primaria;
 * «Restablecer» pasa a icono bajo 520 px de canvas, donde también cae la pista.
 */
export function CropBar({ status, flow, blocked, onReset, onCancel, onApply }: CropBarProps) {
  // Sin conexión, App pinta una banda de 32 px arriba del canvas: la barra baja como `PenBar`.
  const offline = useEditor((s) => !s.connected && !!s.doc);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (status !== "loading") return setSlow(false);
    const t = setTimeout(() => setSlow(true), LOADING_DELAY);
    return () => clearTimeout(t);
  }, [status]);

  const message = status === "error" ? ERROR : status === "loading" ? (slow ? LOADING : null) : flow ? HINT_FLOW : HINT;
  const tone = status === "error" ? "text-danger" : "text-muted";
  // El error se ve siempre; la pista y la carga caen primero con el canvas estrecho.
  const show = status === "error" ? "inline" : "hidden @[520px]:inline";

  return (
    <div className={`@container pointer-events-none absolute inset-x-0 flex justify-center px-4 ${offline ? "top-11" : "top-3"}`}>
      <div
        data-jav-ignore=""
        role="group"
        aria-label="Recortar imagen"
        className="pointer-events-auto flex min-w-0 animate-fade-in items-center gap-2 rounded-lg border border-line bg-panel/95 p-1 pl-2.5 shadow-2xl shadow-black/40 backdrop-blur motion-reduce:animate-none"
      >
        <Crop size={13} aria-hidden className="shrink-0 text-accent-soft" />
        <span className="shrink-0 text-[12px] font-medium whitespace-nowrap text-fg">Recortar imagen</span>
        {message && (
          <span className={`min-w-0 truncate text-[11px] ${tone} ${show}`} data-tip={message}>
            {message}
          </span>
        )}
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            onClick={onReset}
            disabled={status !== "ready"}
            aria-label="Restablecer"
            data-tip="Ver la imagen completa"
            className={`${BUTTON} inline-flex items-center @[520px]:hidden`}
          >
            <RotateCcw size={13} aria-hidden />
          </button>
          <button type="button" onClick={onReset} disabled={status !== "ready"} data-tip="Ver la imagen completa" className={`${BUTTON} hidden @[520px]:inline-flex @[520px]:items-center`}>
            Restablecer
          </button>
          <button type="button" onClick={onCancel} aria-keyshortcuts="Escape" data-tip="Salir sin recortar" className={BUTTON}>
            Cancelar
          </button>
          <button
            type="button"
            onClick={onApply}
            disabled={!!blocked}
            aria-keyshortcuts="Enter"
            data-tip={blocked ?? "Aplicar el recorte"}
            className="h-7 shrink-0 rounded-md bg-accent px-2.5 text-[12px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-accent-hi active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-accent motion-reduce:transition-none motion-reduce:active:scale-100"
          >
            Aplicar
          </button>
        </div>
      </div>
    </div>
  );
}
