import { useEffect, useState } from "react";
import { Pointer } from "lucide-react";
import { useEditor } from "../../state/store.ts";

const ANNOUNCE = "Modo Interactuar. La rueda desplaza los frames con scroll; Esc para salir.";

/**
 * Barra del modo Interactuar (spec 017 · D8): arriba y centrada como `ScaleBar`, dice en qué modo estás y
 * cómo salir. La pista se oculta con menos de 420 px de canvas (`@container` en la franja de ancho completo).
 */
export function InteractBar() {
  const setTool = useEditor((s) => s.setTool);
  // Sin conexión, App pinta una banda de 32 px arriba del canvas: la barra baja como `ScaleBar`.
  const offline = useEditor((s) => !s.connected && !!s.doc);
  // La región se monta vacía y el texto llega después: un `status` que ya nace con texto no siempre se lee.
  const [announce, setAnnounce] = useState("");
  useEffect(() => {
    const frame = requestAnimationFrame(() => setAnnounce(ANNOUNCE));
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div className={`@container pointer-events-none absolute inset-x-0 flex justify-center px-4 ${offline ? "top-11" : "top-3"}`}>
      <div
        data-jav-ignore=""
        role="group"
        aria-label="Interactuar"
        className="pointer-events-auto flex min-w-0 animate-fade-in items-center gap-2 rounded-lg border border-line bg-panel/95 p-1 pl-2.5 shadow-2xl shadow-black/40 backdrop-blur motion-reduce:animate-none"
      >
        <Pointer size={13} aria-hidden className="shrink-0 text-accent-soft" />
        <span className="shrink-0 text-[12px] font-medium text-fg">Interactuar</span>
        <span className="hidden min-w-0 truncate text-[11px] text-muted @[420px]:inline" data-tip="La rueda desplaza los frames con scroll">
          La rueda desplaza los frames con scroll
        </span>
        <button
          type="button"
          onClick={() => setTool("select")}
          aria-keyshortcuts="Escape"
          data-tip="Volver a Seleccionar"
          className="h-7 shrink-0 rounded-md px-2.5 text-[12px] font-medium text-fg transition-colors duration-150 hover:bg-panel-hi active:bg-panel-hi motion-reduce:transition-none"
        >
          Salir
        </button>
        <span role="status" aria-live="polite" className="sr-only">
          {announce}
        </span>
      </div>
    </div>
  );
}
