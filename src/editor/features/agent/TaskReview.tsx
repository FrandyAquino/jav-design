import { useState } from "react";
import type { ChatThread, CheckpointInfo } from "../../../core/agents/chat.ts";
import { locate } from "../../../core/model/tree.ts";
import { openHistory } from "../../state/history.ts";
import { useEditor } from "../../state/store.ts";
import { TaskChangeList } from "./TaskChangeList.tsx";
import { TaskCurrentCapture } from "./TaskCurrentCapture.tsx";
import { acceptanceKey, acceptanceView, COMPARISON_NOTE, globalText, reviewModel } from "./taskReviewModel.ts";

const readAccepted = (key: string) => {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
};
const writeAccepted = (key: string, value: boolean) => {
  try { if (value) localStorage.setItem(key, "1"); else localStorage.removeItem(key); } catch { /* almacenamiento no disponible: solo en memoria */ }
};

const TONE = { current: "text-ok", findings: "text-fg", missing: "text-fg", stale: "text-fg", none: "text-muted" } as const;
const btn = "h-7 rounded-md bg-panel-hi px-2.5 text-[11.5px] font-medium text-fg transition-colors duration-150 hover:bg-field aria-disabled:cursor-not-allowed aria-disabled:opacity-40 motion-reduce:transition-none";

/**
 * U5 · Tarjeta «Revisar cambios» de un encargo (diferida). Muestra las raíces confirmadas, la evidencia vigente o
 * lo que falta y la interferencia posterior. Aceptar es una acción de la persona, local y separada del éxito del
 * agente; deshacer sigue siendo el botón seguro de la barra del punto de control.
 */
/** Botón desactivado accesible: sigue enfocable y anuncia su motivo (como la barra del punto de control). */
const disabledProps = (reason: string | null) => (reason ? { "aria-disabled": true as const, "aria-description": reason, "data-tip": reason } : {});

export function TaskReview({ thread, checkpoint, onClose }: { thread: ChatThread; checkpoint: CheckpointInfo; onClose: () => void }) {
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
  const view = acceptanceView(accepted, m);
  const otherDoc = docId !== checkpoint.docId;
  const openDocReason = (what: string) => (otherDoc ? `Abre «${checkpoint.docName || "el documento"}» para ${what}` : null);
  const acceptReason = !m.canAccept && !accepted ? "Solo puedes aceptar un encargo terminado y vigente" : null;
  const toggle = () => {
    if (acceptReason) return;
    writeAccepted(key, !accepted);
    setAccepted(!accepted);
  };

  return (
    <section
      aria-label="Revisión del encargo"
      // Grupo en línea como la confirmación de ThreadMenu: Escape cierra aquí y no baja al editor (sin oyente de ventana).
      onKeyDown={(e) => { if (e.key === "Escape" && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); onClose(); } }}
      className="mt-1 space-y-2 rounded-xl border border-line px-3 py-2 text-[11.5px] text-muted" data-jav-task-review="">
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
                <span className="min-w-0 flex-1 truncate">{r.name}{r.state === "removed" ? " · eliminada" : r.state === "missing" ? " · ya no existe" : r.state === "unknown" ? " · sin comprobar" : ""}</span>
                {(r.state === "present" || r.state === "unknown") && (
                  <button type="button" className={btn} {...disabledProps(m.canSelect ? null : openDocReason("inspeccionarla"))} onClick={() => m.canSelect && select(r.id)}>
                    Inspeccionar
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {globalText(checkpoint) && <p>{globalText(checkpoint)}</p>}
      <TaskChangeList threadId={thread.id} checkpointId={checkpoint.id} docId={checkpoint.docId} />
      <TaskCurrentCapture roots={m.roots.filter((r) => r.state === "present")} disabledReason={openDocReason("capturarla")} />
      <p className={TONE[m.evidence.kind]}>{m.evidence.text}</p>
      {m.interference && <p>{m.interference}</p>}
      {view === "invalidated" && <p role="status" className="text-fg">Tu aceptación anterior ya no vale: el encargo dejó de estar vigente.</p>}
      <p>{COMPARISON_NOTE}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn} onClick={(e) => !otherDoc && openHistory(e.currentTarget)} {...disabledProps(openDocReason("ver su historial"))}>
          Abrir historial del documento
        </button>
        <button type="button" className={btn} aria-pressed={view === "accepted"} {...disabledProps(acceptReason)} onClick={toggle}>
          {view === "accepted" ? "Aceptado · Quitar" : view === "invalidated" ? "Retirar aceptación anulada" : "Aceptar cambios"}
        </button>
      </div>
    </section>
  );
}
