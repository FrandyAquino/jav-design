import { AlertCircle, BadgeCheck, Check, Square, Star } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import type { ChatThread } from "../../../core/agents/chat.ts";
import { GroupRecovery } from "./GroupRecovery.tsx";
import type { PickAction } from "../../../core/agents/variants.ts";
import { VariantActions } from "./GroupActions.tsx";
import {
  canStopAll,
  groupOf,
  groupSummary,
  LEAD_TITLE,
  memberAccessibleName,
  phaseLabel,
  runningLabel,
  scoreLabel,
  STATE_LABEL,
  stopMemberLabel,
  type GroupMember,
} from "./groupModel.ts";

export interface GroupBarProps {
  /** Hilos del chat (`groupOf` deriva el grupo del hilo activo). */
  threads: Record<string, ChatThread>;
  /** Hilo abierto: si no tiene `group`, la barra no se pinta. */
  activeThreadId: string | null;
  onOpen: (threadId: string) => void;
  /** «Detener a Nova» (solo agentes que trabajan). */
  onStop: (threadId: string) => void;
  /** «Detener todos» → `agent:stopGroup`. */
  onStopAll: (groupId: string) => void;
  // ── Variantes (spec 019). Opcionales hasta que T11 las cablee; sin ellas los botones se ven pero no envían. ──
  /** «Puntuar» / «Volver a puntuar» → `agent:judge { groupId }`. */
  onJudge?: (groupId: string) => void;
  /**
   * «Usar «X»» del selector → `agent:pickVariant { groupId, zoneId, action }`. Resuelve con `agent:picked` (el
   * selector se cierra; abrir el hilo, seleccionar el frame y el aviso con «Deshacer» los hace quien llama) y
   * rechaza con `agent:error` (el selector sigue abierto; el aviso de error también lo pone quien llama).
   */
  onPick?: (groupId: string, zoneId: string, action: PickAction) => Promise<void>;
  /** «Ver en el canvas» con los frames que existen (en una sola página). Sin él: cambia de página, selecciona y `zoomToSelection`. */
  onReveal?: (zoneIds: string[]) => void;
  /** «Las demás» del selector (`prefs.multi.pickAction`) y su cambio; sin ellos, se lee de `loadPrefs()` y no se guarda. */
  pickAction?: PickAction;
  onPickActionChange?: (action: PickAction) => void;
}

/** Chip del Crítico de variantes: «Crítico» con su estado. */
const judgeAccessibleName = (state: GroupMember["state"]) => `Crítico de variantes · ${STATE_LABEL[state]}`;
/** Chip del orquestador (spec 065): «Orquestador» con su estado y la fase si la hay («Planificando…»). */
const leadAccessibleName = (state: GroupMember["state"], phase: string | null) => `${LEAD_TITLE} · ${phase ?? STATE_LABEL[state]}`;

function StateIcon({ state }: { state: GroupMember["state"] }) {
  if (state === "done") return <Check size={11} aria-hidden className="shrink-0 text-ok" />;
  if (state === "error") return <AlertCircle size={11} aria-hidden className="shrink-0 text-danger" />;
  if (state === "stopped") return <Square size={10} aria-hidden className="shrink-0 text-muted" />;
  // Trabajando: solo el punto de color. El único indicador vivo es el del resumen.
  return null;
}

/**
 * Barra del grupo (spec 021 · «Barra del grupo»), bajo la cabecera del chat cuando el hilo activo es de un grupo:
 * resumen, un único indicador vivo, un chip por agente (`tablist`), sus botones Detener (`group`, fuera del tablist
 * pero pegados a cada chip con `order`) y «Detener todos».
 * Tres disposiciones según el ancho de la propia barra (container queries; la barra tiene `px-2`):
 * - ≥ 520 px: una sola línea (resumen · vivo · chips · Detener todos).
 * - 312–519 px (panel por defecto de 340): arriba resumen, vivo y «Detener todos» (con texto; en Variantes en icono,
 *   para que el resumen y «elegida X» se lean); debajo los chips a todo el ancho con scroll horizontal y, en Variantes,
 *   una tercera línea con sus acciones alineadas a la derecha (compartir fila con ellas dejaba ~175 px a los chips).
 * - < 312 px (panel ≈ 320): una línea compacta que no crece en alto; el resumen se esconde (sigue en el nombre del grupo),
 *   el vivo queda en el número y «Detener todos» en icono.
 * Los chips que no caben se insinúan con un degradado en el borde (máscara), no con la barra de scroll.
 */
export function GroupBar({ threads, activeThreadId, onOpen, onStop, onStopAll, ...variantProps }: GroupBarProps) {
  const view = useMemo(() => groupOf(threads, activeThreadId), [threads, activeThreadId]);
  if (!view) return null;
  const summary = groupSummary(view);
  const running = runningLabel(view.running);
  const judge = view.variant?.judge;
  const judgeOrder = view.members.length * 2;
  const lead = view.lead;
  const phase = phaseLabel(view);
  // El orquestador va el primero (planifica antes de que haya agentes): una posición más en el orden de pestañas.
  const tabIds = [...(lead ? [lead.threadId] : []), ...view.members.map((m) => m.threadId), ...(judge ? [judge.threadId] : [])];
  const activeIndex = Math.max(0, tabIds.indexOf(activeThreadId ?? ""));
  const memberBase = lead ? 1 : 0;
  const anyStop = view.members.some((m) => m.state === "running") || judge?.state === "running" || lead?.state === "running";
  const variants = view.mode === "variants" && !!view.variant;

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

        {/* Chips y acciones de Variantes. Entre 312 y 519 px van bajo la primera línea (resumen, vivo y «Detener todos»):
            los chips en su propia línea a todo el ancho, con scroll, y las acciones en otra, a la derecha. Bajo 312 y
            desde 520 es `contents`: sus hijos se colocan en la línea única de la barra. */}
        <div className="contents @min-[312px]:order-last @min-[312px]:flex @min-[312px]:min-w-0 @min-[312px]:basis-full @min-[312px]:flex-wrap @min-[312px]:items-center @min-[312px]:gap-x-1 @min-[312px]:gap-y-1 @min-[520px]:contents">
        <ChipRow
          contentKey={[lead ? `l:${lead.state}` : "", ...view.members.map((m) => `${m.threadId}:${m.state}:${m.score ?? ""}:${m.recommended ? 1 : 0}:${m.picked ? 1 : 0}`), judge ? `j:${judge.state}` : ""].join("|")}
        >
          {/* Pestañas y botones Detener en dos contenedores `contents`: el tablist solo tiene pestañas (ARIA) y
              `order` deja cada Detener pegado a su chip. El foco: pestaña activa (flechas entre chips) y luego los Detener. */}
          <div role="tablist" aria-label="Agentes del grupo" onKeyDown={onTabsKeyDown} className="contents">
            {lead && (
              <button
                type="button"
                role="tab"
                aria-selected={lead.threadId === activeThreadId}
                tabIndex={activeIndex === 0 ? 0 : -1}
                aria-label={leadAccessibleName(lead.state, phase)}
                data-tip={leadAccessibleName(lead.state, phase)}
                onClick={() => onOpen(lead.threadId)}
                data-chip-item=""
                style={{ order: -2 }}
                className={`flex h-7 min-w-0 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${
                  lead.threadId === activeThreadId ? "bg-panel-hi text-fg" : "text-muted-hi hover:bg-field hover:text-fg"
                }`}
              >
                <span aria-hidden className="size-2 shrink-0 rounded-full bg-role-critic" />
                <span className="shrink-0 font-medium">{LEAD_TITLE}</span>
                <StateIcon state={lead.state} />
              </button>
            )}
            {view.members.map((m, i) => {
              const active = m.threadId === activeThreadId;
              return (
                <button
                  key={m.threadId}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  tabIndex={i + memberBase === activeIndex ? 0 : -1}
                  aria-label={memberAccessibleName(m)}
                  data-tip={memberAccessibleName(m)}
                  onClick={() => onOpen(m.threadId)}
                  data-chip-item=""
                  style={{ order: i * 2 }}
                  className={`flex h-7 max-w-[180px] min-w-0 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${
                    active ? "bg-panel-hi text-fg" : "text-muted-hi hover:bg-field hover:text-fg"
                  }`}
                >
                  <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: m.colorVar }} />
                  <span className="max-w-[72px] shrink-0 truncate font-medium">{m.name}</span>
                  <span className={`min-w-0 truncate ${active ? "text-muted-hi" : "text-muted"}`}>{m.label}</span>
                  {/* Nota, estrella y elegida aparecen sin animación: son un cambio de estado, no contenido nuevo. */}
                  {m.score !== undefined && <span className="shrink-0 text-muted-hi tabular-nums">{scoreLabel(m.score)}</span>}
                  {m.recommended && <Star size={10} fill="currentColor" aria-hidden className="shrink-0 text-role-critic" />}
                  {m.picked ? <BadgeCheck size={11} aria-hidden className="shrink-0 text-accent-soft" /> : <StateIcon state={m.state} />}
                </button>
              );
            })}
            {judge && (
              <button
                type="button"
                role="tab"
                aria-selected={judge.threadId === activeThreadId}
                tabIndex={tabIds.length - 1 === activeIndex ? 0 : -1}
                aria-label={judgeAccessibleName(judge.state)}
                data-tip={judgeAccessibleName(judge.state)}
                onClick={() => onOpen(judge.threadId)}
                data-chip-item=""
                style={{ order: judgeOrder }}
                className={`flex h-7 min-w-0 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${
                  judge.threadId === activeThreadId ? "bg-panel-hi text-fg" : "text-muted-hi hover:bg-field hover:text-fg"
                }`}
              >
                <span aria-hidden className="size-2 shrink-0 rounded-full bg-role-critic" />
                <span className="shrink-0 font-medium">Crítico</span>
                <StateIcon state={judge.state} />
              </button>
            )}
          </div>
          {anyStop && (
            <div role="group" aria-label="Detener agentes" className="contents">
              {view.members.map((m, i) =>
                m.state === "running" ? <StopButton key={m.threadId} label={stopMemberLabel(m.name)} order={i * 2 + 1} onClick={() => onStop(m.threadId)} /> : null,
              )}
              {lead?.state === "running" && <StopButton label="Detener al orquestador" order={-1} onClick={() => onStop(lead.threadId)} />}
              {judge?.state === "running" && (
                <StopButton label="Detener al Crítico" order={judgeOrder + 1} onClick={() => onStop(judge.threadId)} />
              )}
            </div>
          )}
        </ChipRow>

        {variants && (
          <div
            data-variant-actions=""
            className="contents @min-[312px]:flex @min-[312px]:basis-full @min-[312px]:items-center @min-[312px]:justify-end @min-[312px]:gap-x-1 @min-[520px]:contents"
          >
            <VariantActions view={view} threads={threads} activeThreadId={activeThreadId} {...variantProps} />
          </div>
        )}
        </div>

        {canStopAll(view) && (
          <button
            type="button"
            aria-label="Detener todos"
            data-tip="Detener a todos los agentes del grupo"
            onClick={() => onStopAll(view.id)}
            className={`grid h-7 w-7 shrink-0 place-items-center rounded-md text-[11px] text-danger transition-colors duration-150 hover:bg-danger/15 motion-reduce:transition-none ${
              variants
                ? "@min-[520px]:flex @min-[520px]:w-auto @min-[520px]:items-center @min-[520px]:gap-1.5 @min-[520px]:px-2"
                : "@min-[312px]:flex @min-[312px]:w-auto @min-[312px]:items-center @min-[312px]:gap-1.5 @min-[312px]:px-2"
            }`}
          >
            <Square size={11} fill="currentColor" aria-hidden className="shrink-0" />
            <span className={`hidden whitespace-nowrap ${variants ? "@min-[520px]:inline" : "@min-[312px]:inline"}`}>Detener todos</span>
          </button>
        )}
      </div>
      {view.recovery && view.origin === "editor" && <GroupRecovery key={view.id} view={view} />}
    </div>
  );
}

/** «Detener a Nova» / «Detener al Crítico», pegado a su chip por `order`. */
function StopButton({ label, order, onClick }: { label: string; order: number; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      data-tip={label}
      onClick={onClick}
      data-chip-item=""
      style={{ order }}
      // −2 px: anula el `gap` de la fila para que quede pegado a su chip, como un solo control.
      className="-ml-0.5 grid size-6 shrink-0 place-items-center rounded-full text-muted transition-colors duration-150 hover:bg-danger/15 hover:text-danger focus-visible:outline-offset-[-2px] motion-reduce:transition-none"
    >
      <Square size={10} fill="currentColor" aria-hidden />
    </button>
  );
}

// Degradado del borde: mínimo para insinuar que hay más; máximo para no comerse el nombre de un chip casi entero.
const FADE = 20;
const FADE_MAX = 64;
// Por debajo de este trozo visible un chip no enseña ni su nombre (solo «• T»): se oculta entero.
const LEGIBLE = 48;

/** Degradado de un borde, medido desde ese borde: opaco hasta `from` px, transparente desde `to` px. */
interface Fade {
  from: number;
  to: number;
}
const NO_FADE: Fade = { from: 0, to: 0 };

/**
 * Degradado de un borde con más contenido detrás. Si un chip (o su Detener) queda cortado ahí:
 * - trozo ilegible (< `LEGIBLE`): la rampa termina justo donde empieza el trozo, que queda transparente; lo que
 *   insinúa «hay más» es el final del chip anterior desvaneciéndose, no un «• T» recortado;
 * - trozo legible: la rampa cubre el final del trozo (hasta `FADE_MAX`) y deja ver el nombre.
 */
function edgeFade(slice: number | null): Fade {
  if (slice === null) return { from: FADE, to: 0 };
  if (slice < LEGIBLE) return { from: Math.ceil(slice) + FADE, to: Math.floor(slice) };
  return { from: Math.min(FADE_MAX, Math.ceil(slice)), to: 0 };
}

const sameFade = (a: Fade, b: Fade) => a.from === b.from && a.to === b.to;

/** Máscara de los bordes (estática: sin animación). */
function fadeMask(left: Fade, right: Fade): CSSProperties | undefined {
  if (!left.from && !right.from) return undefined;
  const l = left.from ? `transparent ${left.to}px, #000 ${left.from}px` : "#000";
  const r = right.from ? `#000 calc(100% - ${right.from}px), transparent calc(100% - ${right.to}px)` : "#000";
  const mask = `linear-gradient(to right, ${l}, ${r})`;
  return { maskImage: mask, WebkitMaskImage: mask };
}

/**
 * Fila de chips con scroll horizontal (barra oculta). Calcula si queda contenido a cada lado al hacer scroll, al cambiar
 * de tamaño y al cambiar los chips, y lo insinúa con una máscara en ese borde.
 */
function ChipRow({ contentKey, children }: { contentKey: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: NO_FADE, right: NO_FADE });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      // 1 px de holgura: con zoom el scroll puede quedarse en decimales sin llegar al final exacto.
      const moreLeft = el.scrollLeft > 1;
      const moreRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      // Trozo visible del chip (o Detener) que corta cada borde, si lo hay.
      const box = el.getBoundingClientRect();
      let sliceLeft: number | null = null;
      let sliceRight: number | null = null;
      for (const item of el.querySelectorAll<HTMLElement>("[data-chip-item]")) {
        const r = item.getBoundingClientRect();
        if (r.left < box.left - 0.5 && r.right > box.left + 0.5) sliceLeft = r.right - box.left;
        if (r.left < box.right - 0.5 && r.right > box.right + 0.5) sliceRight = box.right - r.left;
      }
      const left = moreLeft ? edgeFade(sliceLeft) : NO_FADE;
      const right = moreRight ? edgeFade(sliceRight) : NO_FADE;
      setEdges((e) => (sameFade(e.left, left) && sameFade(e.right, right) ? e : { left, right }));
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
      // Entre 312 y 519 px, su propia línea (`basis-full`); en la línea única (< 312 y ≥ 520), lo que sobre.
      className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] @min-[312px]:basis-full @min-[520px]:basis-0 [&::-webkit-scrollbar]:hidden"
    >
      {children}
    </div>
  );
}
