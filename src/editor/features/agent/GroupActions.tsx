import { Check, Gauge, Scan } from "lucide-react";
import { useState } from "react";
import type { ChatThread } from "../../../core/agents/chat.ts";
import type { PickAction } from "../../../core/agents/variants.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { zoomToSelection } from "../../state/actions.ts";
import { useEditor } from "../../state/store.ts";
import { Popover } from "../../ui/Popover.tsx";
import { runningGroupCount, type GroupView } from "./groupModel.ts";
import { loadPrefs } from "./prefs.ts";
import { VariantPicker } from "./VariantPicker.tsx";
import { JUDGE_TIP, canJudge, judgeActionLabel, judgeBlocker, pickBlocker } from "./variantsModel.ts";

export interface VariantActionsProps {
  view: GroupView;
  threads: Record<string, ChatThread>;
  activeThreadId: string | null;
  onJudge?: (groupId: string) => void;
  onPick?: (groupId: string, zoneId: string, action: PickAction) => Promise<void>;
  onReveal?: (zoneIds: string[]) => void;
  pickAction?: PickAction;
  onPickActionChange?: (action: PickAction) => void;
}

const REVEAL_NONE = "Los frames de las variantes ya no existen";
const REVEAL_OTHER_DOC = "Las variantes están en otro documento";

// Botón de texto de la barra: icono 11 + texto 11 px; bajo 312 px, solo icono (nombre en aria-label).
const TEXT_BTN =
  "grid h-7 w-7 shrink-0 place-items-center rounded-md text-[11px] transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none @min-[312px]:flex @min-[312px]:w-auto @min-[312px]:items-center @min-[312px]:gap-1.5 @min-[312px]:px-2";
const OFF = "cursor-not-allowed opacity-50";

/**
 * Frames de las variantes que existen, en una sola página (la abierta si alguna está ahí; si no, la de la primera).
 * Las archivadas viven en «Variantes»: no se mezclan páginas en una selección.
 */
function revealTargets(view: GroupView, doc: JavDocument, pageId: string): { pageId: string; ids: string[] } | null {
  const found = view.members.map((m) => ({ id: m.zoneId, at: locate(doc, m.zoneId) })).filter((x) => x.at);
  if (!found.length) return null;
  const page = found.some((x) => x.at!.page.id === pageId) ? pageId : found[0]!.at!.page.id;
  return { pageId: page, ids: found.filter((x) => x.at!.page.id === page).map((x) => x.id) };
}

/** Selecciona los frames y encuadra (`zoomToSelection` ya respeta reduced motion). */
function revealInCanvas(target: { pageId: string; ids: string[] }) {
  const s = useEditor.getState();
  s.setPage(target.pageId);
  s.setSelection(target.ids);
  zoomToSelection();
}

/**
 * Acciones de la barra en Variantes (spec 019 · «Barra del grupo en Variantes»): «Puntuar»/«Volver a puntuar»,
 * «Elegir» (abre `VariantPicker`) y «Ver en el canvas». Van a la derecha: en la línea única antes de «Detener todos»
 * y, entre 312 y 519 px, en su propia línea bajo los chips (la coloca `GroupBar`).
 */
export function VariantActions({ view, threads, activeThreadId, onJudge, onPick, onReveal, pickAction, onPickActionChange }: VariantActionsProps) {
  const connected = useEditor((s) => s.connected);
  const doc = useEditor((s) => s.doc);
  const docId = useEditor((s) => s.docId);
  const pageId = useEditor((s) => s.pageId);
  // Sin quien lo recuerde (T11 aún sin cablear), el selector parte de lo guardado y no escribe preferencias.
  const [localAction, setLocalAction] = useState<PickAction>(() => loadPrefs().multi.pickAction);
  const action = pickAction ?? localAction;
  const setAction = onPickActionChange ?? setLocalAction;

  const groupDoc = doc && docId === view.docId ? doc : null;
  const judgeLabel = judgeActionLabel(view);
  const judgeOff = judgeBlocker(view, { connected, runningGrouped: runningGroupCount(threads) });
  const pickOff = pickBlocker(view);
  const target = groupDoc ? revealTargets(view, groupDoc, pageId) : null;
  const revealOff = target ? null : groupDoc ? REVEAL_NONE : REVEAL_OTHER_DOC;

  return (
    <>
      {canJudge(view) && (
        <button
          type="button"
          aria-label={judgeLabel}
          aria-disabled={judgeOff ? true : undefined}
          data-tip={judgeOff ?? `${judgeLabel}: ${JUDGE_TIP.charAt(0).toLowerCase()}${JUDGE_TIP.slice(1)}`}
          onClick={() => !judgeOff && onJudge?.(view.id)}
          className={`${TEXT_BTN} text-muted-hi ${judgeOff ? OFF : "hover:bg-field hover:text-fg"}`}
        >
          <Gauge size={11} aria-hidden className="shrink-0" />
          <span className="hidden whitespace-nowrap @min-[312px]:inline">{judgeLabel}</span>
        </button>
      )}

      {pickOff ? (
        <button type="button" aria-label="Elegir" aria-disabled data-tip={pickOff} className={`${TEXT_BTN} text-accent-soft ${OFF}`}>
          <Check size={11} aria-hidden className="shrink-0" />
          <span className="hidden whitespace-nowrap @min-[312px]:inline">Elegir</span>
        </button>
      ) : (
        <Popover
          role="dialog"
          label="Elegir variante"
          side="bottom"
          align="right"
          className="w-[288px] max-w-[calc(100vw-16px)] p-0"
          trigger={(open) => (
            <button
              type="button"
              aria-label="Elegir"
              data-tip={open ? undefined : "Elegir una variante"}
              className={`${TEXT_BTN} text-accent-soft hover:bg-accent/15 ${open ? "bg-accent/15" : ""}`}
            >
              <Check size={11} aria-hidden className="shrink-0" />
              <span className="hidden whitespace-nowrap @min-[312px]:inline">Elegir</span>
            </button>
          )}
        >
          {(close) => (
            <VariantPicker
              view={view}
              doc={groupDoc}
              connected={connected}
              activeThreadId={activeThreadId}
              action={action}
              onActionChange={setAction}
              onPick={onPick ?? (() => Promise.reject(new Error("Sin conexión con el servidor")))}
              close={close}
            />
          )}
        </Popover>
      )}

      <button
        type="button"
        aria-label="Ver en el canvas"
        aria-disabled={revealOff ? true : undefined}
        data-tip={revealOff ?? "Ver en el canvas"}
        onClick={() => {
          if (!target) return;
          if (onReveal) onReveal(target.ids);
          else revealInCanvas(target);
        }}
        className={`grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${
          revealOff ? OFF : "hover:bg-field hover:text-fg"
        }`}
      >
        <Scan size={13} aria-hidden />
      </button>
    </>
  );
}
