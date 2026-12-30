import { useEffect, useRef, useState } from "react";
import type { JavDocument } from "../../../core/model/types.ts";
import { screenshot } from "../../services/screenshot.ts";
import { useEditor } from "../../state/store.ts";

const MAX_SIDE = 640;
type Shot = { state: "idle" } | { state: "loading" } | { state: "error"; message: string } | { state: "ready"; src: string; doc: JavDocument; name: string };

/**
 * U5 · Captura ACTUAL de una raíz, con la ruta de captura del editor (lo que se ve ahora en el documento abierto).
 * No existe imagen anterior al encargo: nunca se reconstruye desde el punto de control. Si el documento cambia, la
 * imagen se marca desactualizada; cerrar la tarjeta o pedir otra cancela la que está en curso.
 */
export function TaskCurrentCapture({ roots, disabledReason }: { roots: { id: string; name: string; pageId?: string }[]; disabledReason: string | null }) {
  const doc = useEditor((s) => s.doc);
  const [shot, setShot] = useState<Shot>({ state: "idle" });
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const take = async (root: { id: string; name: string; pageId?: string }) => {
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    const at = useEditor.getState().doc;
    if (!at) return;
    setShot({ state: "loading" });
    try {
      const r = await screenshot({ id: root.id, page: root.pageId, scale: 1, maxSide: MAX_SIDE }, ctl.signal);
      if (!ctl.signal.aborted) setShot({ state: "ready", src: `data:${r.mimeType};base64,${r.data}`, doc: at, name: root.name });
    } catch (err) {
      if (!ctl.signal.aborted) setShot({ state: "error", message: err instanceof Error ? err.message : String(err) });
    }
  };

  const reason = disabledReason ?? (roots.length ? null : "No queda ninguna raíz que capturar");
  const aria = reason ? { "aria-disabled": true as const, "aria-description": reason, "data-tip": reason } : {};
  const stale = shot.state === "ready" && shot.doc !== doc;
  return (
    <div data-jav-task-capture="">
      <p>No hay imagen de antes del encargo: solo puede capturarse el estado actual.</p>
      <div className="mt-1 flex flex-wrap gap-2">
        {(roots.length ? roots.slice(0, 6) : [{ id: "", name: "" }]).map((r) => (
          <button key={r.id || "none"} type="button" {...aria} onClick={() => !reason && r.id && void take(r)}
            className="h-7 rounded-md bg-panel-hi px-2.5 text-[11.5px] font-medium text-fg transition-colors duration-150 hover:bg-field aria-disabled:cursor-not-allowed aria-disabled:opacity-40 motion-reduce:transition-none">
            {r.id ? `Capturar ahora «${r.name}»` : "Capturar ahora"}
          </button>
        ))}
      </div>
      {shot.state === "loading" && <p role="status" className="mt-1">Capturando…</p>}
      {shot.state === "error" && <p role="alert" className="mt-1 text-fg">No se pudo capturar: {shot.message}</p>}
      {shot.state === "ready" && (
        <figure className="mt-1">
          <img src={shot.src} alt={`Captura actual de «${shot.name}»`} className="max-h-60 w-full rounded-md border border-line object-contain" />
          <figcaption className={stale ? "text-fg" : ""}>
            {stale ? `Captura actual de «${shot.name}» desactualizada: el documento cambió; vuelve a capturar.` : `Captura actual de «${shot.name}» · estado actual del documento, no del momento del encargo`}
          </figcaption>
        </figure>
      )}
    </div>
  );
}
