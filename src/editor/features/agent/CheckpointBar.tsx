import { Check, RotateCcw } from "lucide-react";
import { lazy, Suspense, useRef, useState } from "react";
import type { ChatThread, CheckpointInfo } from "../../../core/agents/chat.ts";
import { locate } from "../../../core/model/tree.ts";
import { redo, revertCheckpoint, showError } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { pushToast } from "../../state/toasts.ts";
import { changedLine, conflictTip, revertBlock, revertLabel, revertToast, revertedLine, type ConflictInfo } from "./checkpointModel.ts";

/**
 * Conflictos del último deshacer de cada punto, por id. Solo llegan en la respuesta (`agent:reverted`), no en el
 * hilo: se guardan aquí para que la barra los siga contando al cambiar de conversación y volver.
 */
const TaskReview = lazy(() => import("./TaskReview.tsx").then((m) => ({ default: m.TaskReview })));

const conflictsById = new Map<string, ConflictInfo[]>();
const REVERT_TOAST_MS = 6000;

function selectConflicts(ids: string[]) {
  const s = useEditor.getState();
  const doc = s.doc;
  if (!doc) return;
  // La selección es de una página: la de la primera capa que siga existiendo.
  const found = ids.map((id) => ({ id, at: locate(doc, id) })).filter((x) => x.at);
  const page = found[0]?.at?.page.id;
  if (!page) return;
  if (page !== s.pageId) s.setPage(page);
  useEditor.getState().setSelection(found.filter((x) => x.at!.page.id === page).map((x) => x.id));
}

/**
 * Barra del punto de control bajo el último mensaje de un encargo (spec 022 · D7): «Nova cambió 12 capas en este
 * encargo» + «Deshacer lo que hizo Nova». Sin confirmación (un solo commit; ⌘Z lo rehace). Si no se puede, el botón
 * sigue enfocable con `aria-disabled` y el motivo en `data-tip`. `animate`: entra con fundido (solo si aparece en vivo).
 */
export function CheckpointBar({ thread, checkpoint, animate = false }: { thread: ChatThread; checkpoint: CheckpointInfo; animate?: boolean }) {
  const activeDocId = useEditor((s) => s.docId);
  const connected = useEditor((s) => s.connected);
  const [pending, setPending] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const reviewButton = useRef<HTMLButtonElement>(null);
  // Escape en la tarjeta: se cierra y el foco vuelve al botón que la abrió.
  const closeReview = () => { setReviewing(false); reviewButton.current?.focus(); };
  const [conflicts, setConflicts] = useState<ConflictInfo[] | null>(() => conflictsById.get(checkpoint.id) ?? null);

  const block = revertBlock(thread, checkpoint, { running: thread.status === "running", activeDocId, connected, pending });
  const label = revertLabel(thread);
  const box = `mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-line px-3 py-2 text-[11.5px] text-muted ${animate ? "animate-fade-in motion-reduce:animate-none" : ""}`;

  const reviewToggle = (
    <button ref={reviewButton} type="button" aria-expanded={reviewing} onClick={() => setReviewing((v) => !v)} className="h-7 shrink-0 rounded-md px-2.5 text-[11.5px] font-medium text-muted-hi transition-colors duration-150 hover:bg-field motion-reduce:transition-none">
      {reviewing ? "Cerrar revisión" : "Revisar cambios"}
    </button>
  );
  const review = reviewing && (
    <Suspense fallback={<p role="status" className="px-3 py-2 text-[11.5px] text-muted">Cargando revisión…</p>}>
      <TaskReview thread={thread} checkpoint={checkpoint} onClose={closeReview} />
    </Suspense>
  );

  if (checkpoint.state === "reverted") {
    const tip = conflicts ? conflictTip(conflicts) : null;
    return (
      <>
        <div className={box} data-tip={tip ?? undefined}>
          <Check size={12} className="shrink-0 text-ok" aria-hidden />
          <span className="min-w-0">{revertedLine(checkpoint, conflicts)}</span>
        </div>
        {/* Fuera de la barra: su único texto sigue siendo el resultado del deshacer. */}
        <div className="flex justify-end">{reviewToggle}</div>
        {review}
      </>
    );
  }

  const run = async () => {
    if (block) return;
    setPending(true);
    try {
      const result = await revertCheckpoint(thread.id, checkpoint.id);
      conflictsById.set(checkpoint.id, result.conflicts);
      setConflicts(result.conflicts);
      const ids = result.conflicts.map((c) => c.id);
      pushToast({
        message: revertToast(thread, checkpoint, result),
        tip: conflictTip(result.conflicts) ?? undefined,
        tone: "info",
        duration: REVERT_TOAST_MS,
        group: `revert-${checkpoint.id}`,
        actions: [
          ...(ids.length ? [{ label: "Seleccionarlas", run: () => selectConflicts(ids) }] : []),
          { label: "Rehacer", keyshortcuts: "Shift+Meta+Z", run: redo },
        ],
      });
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <>
    <div className={box}>
      <RotateCcw size={12} className="shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 basis-[180px]">{changedLine(thread, checkpoint)}</span>
      <button
        onClick={run}
        aria-disabled={block ? true : undefined}
        aria-description={block ?? undefined}
        data-tip={block ?? undefined}
        className="h-7 shrink-0 rounded-md bg-panel-hi px-2.5 text-[11.5px] font-medium text-fg transition-colors duration-150 hover:bg-field aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-panel-hi motion-reduce:transition-none"
      >
        {pending ? "Deshaciendo…" : label}
      </button>
      {reviewToggle}
    </div>
    {review}
    </>
  );
}
