import { useEffect, useRef, useState } from "react";
import type { TaskChangeEntry, TaskChangeSummary } from "../../../core/operations/revertSummary.ts";
import { reviewTaskChanges, type ReviewedTask } from "../../services/net.ts";
import { createLatestGate } from "./taskReviewModel.ts";

const CHANGE = { added: "añadida", removed: "eliminada", changed: "modificada" } as const;
const KIND = { node: "", page: "Página ", variable: "Variable ", theme: "Eje ", comment: "" } as const;
const SHOWN = 30;

type Load = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; summary: TaskChangeSummary };

export function entryText(e: TaskChangeEntry): string {
  const fields = e.fields.length ? `: ${e.fields.join(", ")}` : "";
  const extra = [e.moved ? "movida" : "", e.changedAfter ? "cambiada después por otra firma" : ""].filter(Boolean).join(" · ");
  return `${KIND[e.kind]}${e.name} · ${CHANGE[e.change]}${fields}${extra ? ` · ${extra}` : ""}`;
}

/**
 * U5 · Capas y nombres de propiedades que cambió el encargo (sin valores, ni anteriores ni actuales). Se pide por el
 * WebSocket del editor con el hilo, el punto y el documento exactos, y se vuelve a pedir cada vez que cambia `freshness`
 * (revisión sincronizada, estado del punto, interferencia). Una sola petición en vuelo; las respuestas de una clave ya
 * superada se descartan. `onFresh` dice si lo pintado corresponde a la clave vigente: aceptar depende de ello.
 */
export function TaskChangeList({ threadId, checkpointId, docId, freshness, onFresh }: { threadId: string; checkpointId: string; docId: string; freshness: string; onFresh: (fresh: boolean) => void }) {
  const [load, setLoad] = useState<Load & { key?: string }>({ state: "loading" });
  const [all, setAll] = useState(false);
  const gate = useRef<ReturnType<typeof createLatestGate<ReviewedTask>> | null>(null);
  const ids = useRef({ threadId, checkpointId, docId });
  ids.current = { threadId, checkpointId, docId };
  useEffect(() => {
    const g = createLatestGate<ReviewedTask>(
      () => reviewTaskChanges(ids.current.threadId, ids.current.checkpointId, ids.current.docId),
      (key, r) => {
        const cur = ids.current;
        if (r.threadId === cur.threadId && r.checkpointId === cur.checkpointId && r.docId === cur.docId) setLoad({ state: "ready", summary: r.summary, key });
      },
      (key, err) => setLoad({ state: "error", message: err instanceof Error ? err.message : String(err), key }),
    );
    gate.current = g;
    return () => { g.dispose(); gate.current = null; };
  }, [threadId, checkpointId, docId]);
  useEffect(() => {
    // Otra clave: lo pintado deja de ser vigente hasta que llegue su respuesta.
    setLoad((prev) => (prev.key === freshness ? prev : { state: "loading" }));
    gate.current?.request(freshness);
  }, [freshness, threadId, checkpointId, docId]);
  const fresh = load.state === "ready" && load.key === freshness;
  useEffect(() => { onFresh(fresh); }, [fresh, onFresh]);

  if (load.state === "loading") return <p role="status">Actualizando capas y propiedades…</p>;
  if (load.state === "error") return (
    <p role="alert" className="text-fg">
      No se pudo leer el resumen: {load.message}{" "}
      <button type="button" className="underline underline-offset-2" onClick={() => { setLoad({ state: "loading" }); gate.current?.retry(); }}>Reintentar</button>
    </p>
  );
  const { summary } = load;
  if (summary.tooBig) return <p>El encargo cambió demasiadas unidades para desglosarlas.</p>;
  if (!summary.entries.length) return <p>Sin cambios netos de capas o propiedades.</p>;
  const shown = all ? summary.entries : summary.entries.slice(0, SHOWN);
  return (
    <div>
      <p className="font-medium text-muted-hi">Capas y propiedades cambiadas ({summary.total}{summary.truncated ? ", lista parcial" : ""})</p>
      <ul className="mt-1 space-y-0.5" data-jav-task-changes="">
        {shown.map((e) => <li key={`${e.kind}:${e.id}`} className="break-words">{entryText(e)}</li>)}
      </ul>
      {summary.entries.length > SHOWN && (
        <button type="button" className="mt-1 underline underline-offset-2" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? "Ver menos" : `Ver las ${summary.entries.length}`}
        </button>
      )}
    </div>
  );
}
