import { useState } from "react";
import type { ChatThread, CheckpointInfo } from "../../../core/agents/chat.ts";
import { locate } from "../../../core/model/tree.ts";
import { openHistory } from "../../state/history.ts";
import { useEditor } from "../../state/store.ts";
import { acceptanceKey, reviewModel } from "./taskReviewModel.ts";

const readAccepted = (key: string) => {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
};
const writeAccepted = (key: string, value: boolean) => {
  try { if (value) localStorage.setItem(key, "1"); else localStorage.removeItem(key); } catch { /* almacenamiento no disponible: solo en memoria */ }
};

const TONE = { current: "text-ok", missing: "text-fg", stale: "text-fg", none: "text-muted" } as const;
const btn = "h-7 rounded-md bg-panel-hi px-2.5 text-[11.5px] font-medium text-fg transition-colors duration-150 hover:bg-field aria-disabled:cursor-not-allowed aria-disabled:opacity-40 motion-reduce:transition-none";

/**
 * U5 · Tarjeta «Revisar cambios» de un encargo (diferida). Muestra las raíces confirmadas, la evidencia vigente o
 * lo que falta y la interferencia posterior. Aceptar es una acción de la persona, local y separada del éxito del
 * agente; deshacer sigue siendo el botón seguro de la barra del punto de control.
 */
export function TaskReview({ thread, checkpoint }: { thread: ChatThread; checkpoint: CheckpointInfo }) {
  const doc = useEditor((s) => s.doc);
  const docId = useEditor((s) => s.docId);
  const key = acceptanceKey(thread.id, checkpoint);
  const [accepted, setAccepted] = useState(() => readAccepted(key));
  const m = reviewModel(thread, checkpoint, { doc, docId });

  const select = (id: string) => {
    const s = useEditor.getState();
    // Se revalida al actuar: mismo documento del encargo y la raíz sigue existiendo como raíz.
    if (s.docId !== checkpoint.docId || !s.doc) return;
    const at = locate(s.doc, id);
    if (!at || at.parent) return;
    if (at.page.id !== s.pageId) s.setPage(at.page.id);
    useEditor.getState().setSelection([id]);
    useEditor.getState().requestFit([id]);
  };
  const toggle = () => {
    if (!m.canAccept && !accepted) return;
    writeAccepted(key, !accepted);
    setAccepted(!accepted);
  };

  return (
    <section aria-label="Revisión del encargo" className="mt-1 space-y-2 rounded-xl border border-line px-3 py-2 text-[11.5px] text-muted" data-jav-task-review="">
      {m.historical && <p role="status" className="font-medium text-fg">{m.historical}</p>}
      {m.notice && <p>{m.notice}</p>}
      <div>
        <p className="font-medium text-muted-hi">Raíces cambiadas{m.truncated ? " (lista parcial)" : ""}</p>
        {m.roots.length === 0 ? (
          <p>{checkpoint.review?.restored ? "Sin detalle tras reiniciar." : "Ninguna raíz que mostrar."}</p>
        ) : (
          <ul className="mt-1 space-y-1">
            {m.roots.map((r) => (
              <li key={r.id} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">{r.name}{r.state === "removed" ? " · eliminada" : r.state === "missing" ? " · ya no existe" : ""}</span>
                {r.state === "present" && (
                  <button type="button" className={btn} aria-disabled={m.canSelect ? undefined : true} data-tip={m.canSelect ? undefined : `Abre «${checkpoint.docName || "el documento"}» para inspeccionarla`} onClick={() => m.canSelect && select(r.id)}>
                    Inspeccionar
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className={TONE[m.evidence.kind]}>{m.evidence.text}</p>
      {m.interference && <p>{m.interference}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn} onClick={(e) => docId === checkpoint.docId && openHistory(e.currentTarget)} aria-disabled={docId === checkpoint.docId ? undefined : true} data-tip="Compara versiones del documento actual">
          {m.historical ? "Comparar versión nueva" : "Ver historial"}
        </button>
        <button type="button" className={btn} aria-pressed={accepted} aria-disabled={!m.canAccept && !accepted ? true : undefined} data-tip={!m.canAccept && !accepted ? "Solo puedes aceptar un encargo terminado y vigente" : undefined} onClick={toggle}>
          {accepted ? (m.historical ? "Aceptado antes de cambios · Quitar" : "Aceptado · Quitar") : "Aceptar cambios"}
        </button>
      </div>
    </section>
  );
}
