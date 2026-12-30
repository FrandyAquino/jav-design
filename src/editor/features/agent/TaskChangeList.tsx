import { useEffect, useState } from "react";
import type { TaskChangeEntry, TaskChangeSummary } from "../../../core/operations/revertSummary.ts";
import { reviewTaskChanges } from "../../services/net.ts";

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
 * U5 · Capas y nombres de propiedades que cambió el encargo (sin valores, ni anteriores ni actuales). Se pide al abrir
 * la tarjeta por el WebSocket del editor con el hilo, el punto y el documento exactos.
 */
export function TaskChangeList({ threadId, checkpointId, docId }: { threadId: string; checkpointId: string; docId: string }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let live = true;
    setLoad({ state: "loading" });
    reviewTaskChanges(threadId, checkpointId, docId).then(
      (r) => { if (live && r.threadId === threadId && r.checkpointId === checkpointId && r.docId === docId) setLoad({ state: "ready", summary: r.summary }); },
      (err: unknown) => { if (live) setLoad({ state: "error", message: err instanceof Error ? err.message : String(err) }); },
    );
    return () => { live = false; };
  }, [threadId, checkpointId, docId, attempt]);

  if (load.state === "loading") return <p role="status">Cargando capas y propiedades…</p>;
  if (load.state === "error") return (
    <p role="alert" className="text-fg">
      No se pudo leer el resumen: {load.message}{" "}
      <button type="button" className="underline underline-offset-2" onClick={() => setAttempt((n) => n + 1)}>Reintentar</button>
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
