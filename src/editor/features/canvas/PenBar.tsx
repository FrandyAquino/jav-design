import { useEffect, useState } from "react";
import { PenTool } from "lucide-react";
import { useEditor } from "../../state/store.ts";

const HINT = "Clic añade un punto; arrastra para curvar.";
const ANNOUNCE = "Pluma. Clic añade un punto; arrastra para curvar. Enter o Esc terminan el trazado; Cancelar lo descarta.";

const BUTTON =
  "h-7 shrink-0 rounded-md px-2.5 text-[12px] font-medium text-fg transition-colors duration-150 hover:bg-panel-hi active:bg-panel-hi disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent motion-reduce:transition-none";

/**
 * Barra de la Pluma (spec 020 · D10): arriba y centrada como `InteractBar`. «Terminar» deja el trazado
 * abierto; «Cancelar» descarta el borrador y vuelve a Seleccionar. La pista cae primero (< 420 px de canvas).
 */
export function PenBar({ blocked, onFinish, onCancel }: { blocked: string | null; onFinish: () => void; onCancel: () => void }) {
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
        aria-label="Pluma"
        className="pointer-events-auto flex min-w-0 animate-fade-in items-center gap-2 rounded-lg border border-line bg-panel/95 p-1 pl-2.5 shadow-2xl shadow-black/40 backdrop-blur motion-reduce:animate-none"
      >
        <PenTool size={13} aria-hidden className="shrink-0 text-accent-soft" />
        <span className="shrink-0 text-[12px] font-medium text-fg">Pluma</span>
        <span className="hidden min-w-0 truncate text-[11px] text-muted @[420px]:inline" data-tip={HINT}>
          {HINT}
        </span>
        <div className="flex shrink-0 items-center">
          <button type="button" onClick={onFinish} disabled={!!blocked} aria-keyshortcuts="Enter" data-tip={blocked ?? "Terminar el trazado abierto"} className={BUTTON}>
            Terminar
          </button>
          <button type="button" onClick={onCancel} data-tip="Descartar el trazado" className={BUTTON}>
            Cancelar
          </button>
        </div>
        <span role="status" aria-live="polite" className="sr-only">
          {announce}
        </span>
      </div>
    </div>
  );
}
