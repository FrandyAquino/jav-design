import { Check, ChevronDown, Columns2, Copy, Users, Wand2, type LucideIcon } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import type { AgentProvider, ChatThread } from "../../../core/agents/chat.ts";
import type { AgentSettings } from "../../../core/agents/settings.ts";
import type { VariantAxis } from "../../../core/agents/variants.ts";
import { Popover } from "../../ui/Popover.tsx";
import { Switch } from "../../ui/fields.tsx";
import { Chips } from "./ExecutionChips.tsx";
import { ExecutionAdvanced } from "./ExecutionAdvanced.tsx";
import { executionLine } from "./executionCopy.ts";
import {
  AGENTS_LOCKED_TIP,
  AGENT_COUNTS,
  AXIS_HINT,
  EXPLORE_COUNTS,
  EXPLORE_TIP,
  baseModeOf,
  exploreOf,
  executionSummary,
  setAgents,
  setBaseMode,
  setExplore,
  type BaseMode,
} from "./executionModel.ts";
import { isSingle, sequentialOf } from "./launchFlags.ts";
import { MAX_TEAM_WORKERS, TEAM_TOO_MANY } from "./teamLaunch.ts";
import {
  AXIS_OPTIONS,
  JUDGE_LABEL,
  JUDGE_TIP,
  setAxis,
  setJudge,
  setSequential,
  setTarget,
  type CatalogModel,
  type LaunchDraft,
  type TargetOption,
  type VariantSource,
} from "./launchModel.ts";

const SEQUENTIAL_LABEL = "Una a una";
const SEQUENTIAL_TIP = "Una variación cada vez; cada una ve las anteriores y va más lejos";

export interface ExecutionPopoverProps {
  /** Borrador actual: el del grupo o, sin grupo, el de reposo (un agente, sin variaciones). */
  draft: LaunchDraft;
  onDraft: (next: LaunchDraft) => void;
  catalog: readonly CatalogModel[];
  targets: readonly TargetOption[];
  threads: Record<string, ChatThread>;
  settings: Record<AgentProvider, AgentSettings>;
  /** `variantSource(...)` con la selección de ahora (solo con variaciones) y el motivo si no hay frame (con 1). */
  source: VariantSource | null;
  exploreProblem: string | null;
  /** «Mejorar el frame seleccionado»: null si hay destino; si no, el motivo (el texto del error de `inferTeamTarget`). */
  teamProblem: () => string | null;
  showErrors: boolean;
  /** Enter en un campo de «Avanzado»: lanzar. */
  onSubmit: () => void;
  /** Hay una conversación abierta: el grupo siempre es una conversación nueva, así que el botón la empieza. */
  onFresh?: () => void;
}

/**
 * «Ejecución» (spec 065 · D1): cuántos agentes, cómo se reparten el trabajo (dos tarjetas: dividir un diseño o
 * versiones separadas) y «Explorar variaciones del frame». La persona escribe un solo encargo; un coordinador reparte.
 * Lo manual (dónde, partes, direcciones, modelo por agente) vive en «Avanzado».
 */
export function ExecutionPopover(props: ExecutionPopoverProps) {
  const { draft, onFresh } = props;
  const active = !isSingle(draft);
  const summary = executionSummary(draft);
  const n = draft.rows.length;
  const label = active ? `Ejecución: ${summary}` : "Ejecución: un agente";
  const pill = (open: boolean, onClick?: () => void, fresh = false) => (
    <button
      type="button"
      aria-label={fresh ? "Varios agentes: empezar una conversación nueva" : label}
      data-tip={fresh ? "Varios agentes: empieza una conversación nueva" : active ? summary : "Agentes en paralelo y variaciones"}
      onClick={onClick}
      data-active={active || undefined}
      data-state={open ? "open" : "closed"}
      className="jav-composer-tool"
    >
      <Users size={15} aria-hidden className="shrink-0" />
      {active && <span className="tabular-nums">{n}</span>}
    </button>
  );

  // Con una conversación abierta no hay nada que configurar aquí: empieza una nueva con el grupo.
  if (onFresh) return pill(false, onFresh, true);

  return (
    <div className="shrink-0">
      <Popover
        side="top"
        align="left"
        anchored
        role="dialog"
        label="Ejecución"
        className="jav-agent-menu jav-execution-popover w-[320px] max-w-[calc(100vw-16px)] max-h-[min(620px,80vh)] overflow-y-auto"
        trigger={(open) => pill(open)}
      >
        {(close) => <ExecutionBody {...props} close={close} />}
      </Popover>
    </div>
  );
}

const CARDS: { value: Exclude<BaseMode, "team">; icon: LucideIcon; title: string; hint: string }[] = [
  { value: "split", icon: Columns2, title: "Dividir un diseño", hint: "Todos en el mismo frame; cada uno hace una parte" },
  { value: "compare", icon: Copy, title: "Versiones separadas", hint: "El mismo encargo, cada uno en su frame" },
];

function ExecutionBody({ draft, onDraft, catalog, targets, threads, settings, source, exploreProblem, teamProblem: teamProblemOf, showErrors, onSubmit, close }: ExecutionPopoverProps & { close: () => void }) {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const n = draft.rows.length;
  const explore = exploreOf(draft);
  const exploring = explore > 0;
  const mode = baseModeOf(draft);
  const single = isSingle(draft);
  const team = mode === "team";
  // Solo se calcula con el popover abierto (el destino sale de la selección y del encargo).
  const teamProblem = teamProblemOf();
  const frame = source && "name" in source ? source.name : null;

  const agentOptions = AGENT_COUNTS.map((v) => ({ value: v, label: String(v), name: `${v} ${v === 1 ? "agente" : "agentes"}`, blocked: exploring ? AGENTS_LOCKED_TIP : team && v > MAX_TEAM_WORKERS ? TEAM_TOO_MANY : null }));
  // Sin frame no se puede explorar: las opciones 1…5 se ven, con el motivo; «No» siempre se puede.
  const exploreOptions = EXPLORE_COUNTS.map((v) => ({
    value: v,
    label: v === 0 ? "No" : String(v),
    name: v === 0 ? "Sin variaciones" : `${v} ${v === 1 ? "variación" : "variaciones"}`,
    blocked: v > 0 && !exploring && exploreProblem ? exploreProblem : null,
  }));

  /** «Dividir un diseño» siempre va al mismo frame: las secciones del seleccionado o un diseño nuevo. */
  const pick = (value: BaseMode) => {
    let next = setBaseMode(draft, value, catalog);
    if (value === "split" && next.mode === "split") {
      const sections = targets.some((t) => t.value === "sections");
      next = setTarget(next, sections ? "sections" : `design-${next.preset}`);
    }
    onDraft(next);
  };
  const modes: { value: BaseMode; blocked: string | null }[] = [
    ...CARDS.map((c) => ({ value: c.value, blocked: null })),
    { value: "team" as const, blocked: teamProblem && !team ? teamProblem : null },
  ];
  const onModeKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    const root = e.currentTarget;
    const free = modes.filter((o) => !o.blocked);
    const at = free.findIndex((o) => o.value === mode);
    const next = free[(at + step + free.length) % free.length]!;
    pick(next.value);
    requestAnimationFrame(() => root.querySelector<HTMLElement>(`[data-mode="${next.value}"]`)?.focus());
  };

  return (
    <div className="flex flex-col">
      <section className="jav-exec-block" aria-label="Agentes">
        <div className="jav-exec-head">
          <span>Agentes</span>
          <span className="tabular-nums">{exploring ? "los marca Explorar" : n === 1 ? "1 agente" : `${n} en paralelo`}</span>
        </div>
        <Chips<number> label="Agentes en paralelo" value={n} options={agentOptions} onChange={(v) => onDraft(setAgents(draft, v, catalog))} />
        {!exploring && n >= 2 && (
          <div role="radiogroup" aria-label="Cómo trabajan" className="jav-exec-modes" onKeyDown={onModeKey}>
            <div className="jav-exec-cards">
              {CARDS.map((c) => (
                <ModeCard key={c.value} value={c.value} icon={c.icon} title={c.title} hint={c.hint} on={mode === c.value} onPick={() => pick(c.value)} />
              ))}
            </div>
            <ModeCard value="team" icon={Wand2} title="Mejorar el frame seleccionado" hint="Un coordinador reparte tareas sobre ese frame" on={team} blocked={modes[2]!.blocked} wide onPick={() => pick("team")} />
          </div>
        )}
      </section>

      <div className="jav-am-divider" role="separator" />
      <section className="jav-exec-block" aria-label="Explorar variaciones del frame">
        <div className="jav-exec-head">
          <span>Explorar variaciones del frame</span>
          {frame && <span className="truncate">«{frame}»</span>}
        </div>
        <Chips<number> label="Explorar variaciones" value={explore} options={exploreOptions} onChange={(v) => onDraft(setExplore(draft, v, catalog))} />
        {!exploring && <p className="jav-exec-note">{exploreProblem ?? EXPLORE_TIP}</p>}
        {exploring && (
          <>
            <Chips<VariantAxis> label="Qué variar" value={draft.axis} options={AXIS_OPTIONS.map((o) => ({ value: o.value, label: o.label }))} onChange={(v) => onDraft(setAxis(draft, v))} />
            <p className="jav-exec-note">{AXIS_HINT[draft.axis]}</p>
            {n >= 2 && <Switch label={SEQUENTIAL_LABEL} tip={SEQUENTIAL_TIP} checked={sequentialOf(draft)} onChange={(v) => onDraft(setSequential(draft, v))} />}
            {n >= 2 && (
              <button type="button" role="checkbox" aria-checked={draft.judge} data-tip={JUDGE_TIP} onClick={() => onDraft(setJudge(draft, !draft.judge))} className="jav-exec-check">
                <span aria-hidden className="jav-exec-box">{draft.judge && <Check size={11} strokeWidth={3} />}</span>
                {JUDGE_LABEL}
              </button>
            )}
          </>
        )}
      </section>

      <div className="jav-am-divider" role="separator" />
      <p aria-live="polite" className="jav-exec-summary">{executionLine(draft, frame)}</p>

      {/* Un equipo no lleva partes ni direcciones a mano: el coordinador las escribe. */}
      {!single && !team && (
        <div className="flex flex-col px-1 pb-1">
          <button type="button" aria-expanded={advancedOpen} onClick={() => setAdvancedOpen((v) => !v)} className="jav-exec-advanced">
            <ChevronDown size={12} aria-hidden className={`transition-transform duration-150 motion-reduce:transition-none ${advancedOpen ? "" : "-rotate-90"}`} />
            Avanzado: dónde, partes y modelo por agente
          </button>
          {advancedOpen && (
            <div className="px-2 pb-1">
              <ExecutionAdvanced
                draft={draft}
                onDraft={onDraft}
                targets={targets}
                threads={threads}
                settings={settings}
                showErrors={showErrors}
                onSubmit={() => {
                  close();
                  onSubmit();
                }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ModeCard({ value, icon: Icon, title, hint, on, blocked = null, wide = false, onPick }: { value: BaseMode; icon: LucideIcon; title: string; hint: string; on: boolean; blocked?: string | null; wide?: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      aria-disabled={blocked ? true : undefined}
      aria-description={blocked ?? undefined}
      data-tip={blocked ?? undefined}
      data-mode={value}
      data-wide={wide || undefined}
      tabIndex={on || (blocked && !on) ? 0 : -1}
      onClick={() => !blocked && onPick()}
      className="jav-exec-card"
    >
      <Icon size={15} aria-hidden className="jav-exec-card-icon" />
      <span className="jav-exec-card-text">
        <span>{title}</span>
        <span>{blocked ?? hint}</span>
      </span>
    </button>
  );
}
