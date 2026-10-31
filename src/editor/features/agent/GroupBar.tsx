import { AlertCircle, Check, Square } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import type { ChatThread } from "../../../core/agents/chat.ts";
import {
  canStopAll,
  groupOf,
  groupSummary,
  memberAccessibleName,
  runningLabel,
  stopMemberLabel,
  type GroupMember,
} from "./groupModel.ts";

export interface GroupBarProps {
  /** Hilos del chat (`groupOf` deriva el grupo del hilo activo). */
  threads: Record<string, ChatThread>;
  /** Hilo abierto: si no tiene `group`, la barra no se pinta. */
  activeThreadId: string | null;
  /** Clic en un chip: abrir la conversación de ese agente. */
  onOpen: (threadId: string) => void;
  /** «Detener a Nova» (solo agentes que trabajan). */
  onStop: (threadId: string) => void;
  /** «Detener todos» → `agent:stopGroup`. */
  onStopAll: (groupId: string) => void;
}

function StateIcon({ state }: { state: GroupMember["state"] }) {
  if (state === "done") return <Check size={11} aria-hidden className="shrink-0 text-ok" />;
  if (state === "error") return <AlertCircle size={11} aria-hidden className="shrink-0 text-danger" />;
  if (state === "stopped") return <Square size={10} aria-hidden className="shrink-0 text-muted" />;
  // Trabajando: solo el punto de color. El único indicador vivo es el del resumen.
  return null;
}

/**
 * Barra del grupo (spec 017 · «Barra del grupo»), bajo la cabecera del chat cuando el hilo activo es de un grupo:
 * resumen, un único indicador vivo, un chip por agente (`tablist`), sus botones Detener (`group`, fuera del tablist
 * pero pegados a cada chip con `order`) y «Detener todos».
 * Tres disposiciones según el ancho de la propia barra (container queries; la barra tiene `px-2`):
 * - ≥ 520 px: una sola línea (resumen · vivo · chips · Detener todos).
 * - 312–519 px (panel por defecto de 340): dos líneas; arriba resumen, vivo y «Detener todos» con texto; abajo los chips
 *   a todo el ancho con scroll horizontal.
 * - < 312 px (panel ≈ 320): una línea compacta que no crece en alto; el resumen se esconde (sigue en el nombre del grupo),
 *   el vivo queda en el número y «Detener todos» en icono.
 * Los chips que no caben se insinúan con un degradado en el borde (máscara), no con la barra de scroll.
 */
export function GroupBar({ threads, activeThreadId, onOpen, onStop, onStopAll }: GroupBarProps) {
  const view = useMemo(() => groupOf(threads, activeThreadId), [threads, activeThreadId]);
  if (!view) return null;
  const summary = groupSummary(view);
  const running = runningLabel(view.running);
  const activeIndex = Math.max(0, view.members.findIndex((m) => m.threadId === activeThreadId));

  // Flechas, Inicio y Fin mueven el foco entre chips (activación manual: Enter o Espacio abren la conversación).
  const onTabsKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const tabs = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')];
    const i = tabs.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    const next =
      e.key === "ArrowRight" ? (i + 1) % tabs.length : e.key === "ArrowLeft" ? (i - 1 + tabs.length) % tabs.length : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    tabs[next]!.focus();
    tabs[next]!.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  return (
    <div className="@container border-b border-line px-2 py-1.5 animate-fade-in motion-reduce:animate-none">
      <div
        role="region"
        aria-label={running ? `${summary} · ${running}` : summary}
        className="flex min-w-0 items-center gap-x-2 gap-y-1 @min-[312px]:flex-wrap @min-[520px]:flex-nowrap"
      >
        <span data-tip={summary} className="hidden min-w-0 truncate text-[11px] text-muted @min-[312px]:block @min-[312px]:flex-1 @min-[520px]:max-w-[35%] @min-[520px]:flex-initial">
          {summary}
        </span>
        {running && (
          <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-hi tabular-nums" data-tip={running}>
            <span aria-hidden className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent-soft opacity-60 motion-reduce:animate-none" />
              <span className="relative inline-flex size-2 rounded-full bg-accent-soft" />
            </span>
            <span>
              {view.running}
              <span className="hidden @min-[312px]:inline"> trabajando</span>
            </span>
          </span>
        )}

        <ChipRow contentKey={view.members.map((m) => `${m.threadId}:${m.state}`).join("|")}>
          {/* Pestañas y botones Detener en dos contenedores `contents`: el tablist solo tiene pestañas (ARIA) y
              `order` deja cada Detener pegado a su chip. El foco: pestaña activa (flechas entre chips) y luego los Detener. */}
          <div role="tablist" aria-label="Agentes del grupo" onKeyDown={onTabsKeyDown} className="contents">
            {view.members.map((m, i) => {
              const active = m.threadId === activeThreadId;
              return (
                <button
                  key={m.threadId}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  tabIndex={i === activeIndex ? 0 : -1}
                  aria-label={memberAccessibleName(m)}
                  data-tip={memberAccessibleName(m)}
                  onClick={() => onOpen(m.threadId)}
                  style={{ order: i * 2 }}
                  className={`flex h-7 max-w-[180px] min-w-0 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${
                    active ? "bg-panel-hi text-fg" : "text-muted-hi hover:bg-field hover:text-fg"
                  }`}
                >
                  <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: m.colorVar }} />
                  <span className="max-w-[72px] shrink-0 truncate font-medium">{m.name}</span>
                  <span className={`min-w-0 truncate ${active ? "text-muted-hi" : "text-muted"}`}>{m.label}</span>
                  <StateIcon state={m.state} />
                </button>
              );
            })}
          </div>
          {view.members.some((m) => m.state === "running") && (
            <div role="group" aria-label="Detener agentes" className="contents">
              {view.members.map((m, i) =>
                m.state === "running" ? (
                  <button
                    key={m.threadId}
                    type="button"
                    aria-label={stopMemberLabel(m.name)}
                    data-tip={stopMemberLabel(m.name)}
                    onClick={() => onStop(m.threadId)}
                    style={{ order: i * 2 + 1 }}
                    // −2 px: anula el `gap` de la fila para que quede pegado a su chip, como un solo control.
                    className="-ml-0.5 grid size-6 shrink-0 place-items-center rounded-full text-muted transition-colors duration-150 hover:bg-danger/15 hover:text-danger focus-visible:outline-offset-[-2px] motion-reduce:transition-none"
                  >
                    <Square size={10} fill="currentColor" aria-hidden />
                  </button>
                ) : null,
              )}
            </div>
          )}
        </ChipRow>

        {canStopAll(view) && (
          <button
            type="button"
            aria-label="Detener todos"
            data-tip="Detener a todos los agentes del grupo"
            onClick={() => onStopAll(view.id)}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-[11px] text-danger transition-colors duration-150 hover:bg-danger/15 motion-reduce:transition-none @min-[312px]:flex @min-[312px]:w-auto @min-[312px]:items-center @min-[312px]:gap-1.5 @min-[312px]:px-2"
          >
            <Square size={11} fill="currentColor" aria-hidden className="shrink-0" />
            <span className="hidden whitespace-nowrap @min-[312px]:inline">Detener todos</span>
          </button>
        )}
      </div>
    </div>
  );
}

// Ancho del degradado que insinúa chips fuera de la vista.
const FADE = 20;

/** Máscara del borde según haya más chips a la izquierda o a la derecha (estática: sin animación). */
function fadeMask(left: boolean, right: boolean): CSSProperties | undefined {
  if (!left && !right) return undefined;
  const mask = `linear-gradient(to right, ${left ? `transparent, #000 ${FADE}px` : "#000"}, ${right ? `#000 calc(100% - ${FADE}px), transparent` : "#000"})`;
  return { maskImage: mask, WebkitMaskImage: mask };
}

/**
 * Fila de chips con scroll horizontal (barra oculta). Calcula si queda contenido a cada lado al hacer scroll, al cambiar
 * de tamaño y al cambiar los chips, y lo insinúa con una máscara en ese borde.
 */
function ChipRow({ contentKey, children }: { contentKey: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      // 1 px de holgura: con zoom el scroll puede quedarse en decimales sin llegar al final exacto.
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, [contentKey]);

  return (
    <div
      ref={ref}
      data-chip-row=""
      style={fadeMask(edges.left, edges.right)}
      className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden @min-[312px]:order-last @min-[312px]:basis-full @min-[520px]:order-none @min-[520px]:basis-auto"
    >
      {children}
    </div>
  );
}
