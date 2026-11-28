/**
 * Cola de mensajes dentro de la caja del compositor (spec 022 · D5, Experiencia 4). Pinta `queueView` del hilo;
 * las acciones van por callbacks (quien la monta habla con el servidor con `queueAction`). La cola vive en el
 * servidor: al quitar o enviar, la fila desaparece cuando llega el `agent:thread` nuevo.
 */
import { CornerDownLeft, Image as ImageIcon, Play, X } from "lucide-react";
import type { MouseEvent } from "react";
import type { ChatThread } from "../../../core/agents/chat.ts";
import { QUEUE_TEXT, queueView, takeBack } from "./queueModel.ts";
import { skillChipLabel } from "./slashModel.ts";

export interface QueueListProps {
  /** Hilo abierto (solo se leen `queue`, `queuePaused` y `agentName`). Sin cola, no pinta nada. */
  thread: Pick<ChatThread, "queue" | "queuePaused" | "agentName">;
  /** ⌘↵ o Ctrl+↵ en la ayuda (`isMac()` de `ui/tooltipModel.ts`). */
  mac: boolean;
  connected: boolean;
  /** El servidor está deteniendo al agente (interrumpir en curso): «Enviar ya» espera. */
  stopping?: boolean;
  pending?: boolean;
  /** «Enviar ya»: `queueAction(threadId, "now", queueId)`. */
  onSendNow: (queueId: string) => void;
  /** «Quitar»: `queueAction(threadId, "remove", queueId)` y devolver `back` al compositor. */
  onRemove: (queueId: string, back: { text: string; skill: string | null }) => void;
  /** «Reanudar» (solo en pausa): `queueAction(threadId, "resume")`. */
  onResume: () => void;
}

const OFFLINE = "Sin conexión con Jav";
const STOPPING = "El agente se está deteniendo; espera un momento";
const ICON_BUTTON =
  "grid size-6 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none";

/** La fila se va al pulsar: el foco vuelve al área de texto del compositor (con «Quitar», ahí está el texto). */
function focusComposer(e: MouseEvent<HTMLElement>) {
  const zone = e.currentTarget.closest<HTMLElement>("[data-attach-zone]");
  requestAnimationFrame(() => zone?.querySelector("textarea")?.focus());
}

export function QueueList({ thread, mac, connected, stopping = false, pending = false, onSendNow, onRemove, onResume }: QueueListProps) {
  const view = queueView(thread, { mac });
  if (!view) return null;
  const blocked = !connected ? OFFLINE : pending ? 'En espera de confirmación de la cola' : null;
  const nowBlocked = blocked ?? (stopping ? STOPPING : null);
  const name = thread.agentName || "el agente";
  return (
    <div className="flex flex-col gap-0.5 border-b border-line px-2.5 pt-2 pb-1.5">
      <div className="flex min-h-6 min-w-0 items-center gap-2 px-1.5 text-[11px] text-muted">
        <span role="status" aria-live="polite" aria-atomic="true" className="shrink-0 font-medium text-muted-hi tabular-nums">{view.header}</span>
        {view.help && (
          <span data-tip={view.help} className="min-w-0 flex-1 truncate">
            {view.help}
          </span>
        )}
        {view.paused && (
          <button
            type="button"
            aria-disabled={blocked ? true : undefined}
            data-tip={blocked ?? undefined}
            onClick={() => !blocked && onResume()}
            className={`ml-auto flex h-6 shrink-0 items-center gap-1 rounded-full bg-panel-hi px-2 text-[11px] text-muted-hi transition-colors duration-150 motion-reduce:transition-none ${
              blocked ? "cursor-not-allowed opacity-40" : "hover:text-fg"
            }`}
          >
            <Play size={12} aria-hidden />
            {QUEUE_TEXT.resume}
          </button>
        )}
      </div>
      <ul role="list" aria-label={view.header} className="flex flex-col">
        {view.rows.map((row) => {
          const item = thread.queue?.find((q) => q.id === row.id);
          // En pausa el agente está parado: «Enviar ya» no interrumpe a nadie.
          const nowLabel = view.paused ? `Enviar este ya a ${name}` : row.sendNowLabel;
          return (
            <li
              key={row.id}
              role="listitem"
              className="flex h-7 min-w-0 animate-fade-in items-center gap-1.5 rounded-lg px-1.5 transition-colors duration-150 hover:bg-panel-hi/60 motion-reduce:animate-none motion-reduce:transition-none"
            >
              <span aria-hidden className="w-3 shrink-0 text-[11px] text-muted tabular-nums">
                {row.index}
              </span>
              <span data-tip={row.tip ?? row.text} className="min-w-0 flex-1 truncate text-[12px] text-fg">
                {row.text}
              </span>
              {row.skill && (
                <span
                  data-tip={skillChipLabel(row.skill)}
                  className="max-w-[88px] shrink-0 truncate rounded-full bg-accent/15 px-1.5 font-mono text-[11px] leading-[18px] text-accent-soft"
                >
                  {skillChipLabel(row.skill)}
                </span>
              )}
              {row.images > 0 && (
                <span className="flex shrink-0 items-center gap-0.5 text-[11px] text-muted tabular-nums">
                  <ImageIcon size={11} aria-hidden />
                  {row.images}
                  <span className="sr-only">{row.images === 1 ? " imagen" : " imágenes"}</span>
                </span>
              )}
              <button
                type="button"
                aria-label={nowLabel}
                aria-disabled={nowBlocked ? true : undefined}
                data-tip={nowBlocked ?? QUEUE_TEXT.sendNow}
                onClick={(e) => {
                  if (nowBlocked) return;
                  onSendNow(row.id);
                  focusComposer(e);
                }}
                className={`${ICON_BUTTON} ${nowBlocked ? "cursor-not-allowed opacity-40" : "hover:bg-panel-hi hover:text-fg"}`}
              >
                <CornerDownLeft size={12} aria-hidden />
              </button>
              <button
                type="button"
                aria-label={QUEUE_TEXT.remove}
                aria-disabled={blocked ? true : undefined}
                data-tip={blocked ?? QUEUE_TEXT.remove}
                onClick={(e) => {
                  if (blocked) return;
                  onRemove(row.id, takeBack(item ?? { text: row.text }));
                  focusComposer(e);
                }}
                className={`${ICON_BUTTON} ${blocked ? "cursor-not-allowed opacity-40" : "hover:bg-panel-hi hover:text-fg"}`}
              >
                <X size={12} aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
