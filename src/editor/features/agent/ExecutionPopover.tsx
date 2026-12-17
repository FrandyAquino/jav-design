import { ChevronDown, Users } from "lucide-react";
import { useState } from "react";
import type { AgentProvider, ChatThread } from "../../../core/agents/chat.ts";
import type { AgentSettings } from "../../../core/agents/settings.ts";
import type { VariantAxis } from "../../../core/agents/variants.ts";
import { Popover } from "../../ui/Popover.tsx";
import { Switch } from "../../ui/fields.tsx";
import { PILL } from "./AgentSettings.tsx";
import { Chips } from "./ExecutionChips.tsx";
import { ExecutionAdvanced } from "./ExecutionAdvanced.tsx";
import {
  AGENTS_LOCKED_TIP,
  AGENT_COUNTS,
  AXIS_HINT,
  BASE_MODE_OPTIONS,
  EXPLORE_COUNTS,
  EXPLORE_TIP,
  baseModeOf,
  costLine,
  exploreOf,
  executionSummary,
  setAgents,
  setBaseMode,
  setExplore,
} from "./executionModel.ts";
import { isSingle, sequentialOf } from "./launchFlags.ts";
import { MAX_TEAM_WORKERS, TEAM_TOO_MANY } from "./teamLaunch.ts";
import {
  AXIS_OPTIONS,
  JUDGE_LABEL,
  JUDGE_TIP,
  modeHelp,
  setAxis,
  setJudge,
  setSequential,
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
 * Popover «Ejecución» (spec 065 · D1), desde la píldora «Agentes» del compositor: cuántos agentes, cómo se reparte
 * el trabajo y «Explorar variaciones». La persona escribe un solo texto, el encargo; un orquestador reparte y
 * escribe lo de cada agente. Las filas manuales (partes, direcciones, modelos) viven en «Avanzado».
 */
export function ExecutionPopover(props: ExecutionPopoverProps) {
  const { draft, onFresh } = props;
  const active = !isSingle(draft);
  const summary = executionSummary(draft);
  const n = draft.rows.length;
  const label = active ? `Ejecución: ${summary}` : "Ejecución: un agente";
  const nounShort = draft.mode === "variants" ? (n === 1 ? "variación" : "variaciones") : n === 1 ? "agente" : "agentes";
  const pill = (open: boolean, onClick?: () => void, fresh = false) => (
    <button
      type="button"
      aria-label={fresh ? "Varios agentes: empezar una conversación nueva" : label}
      data-tip={fresh ? "Varios agentes: empieza una conversación nueva" : active ? summary : "Varios agentes a la vez: repartir el trabajo o explorar variaciones"}
      onClick={onClick}
      data-active={active || undefined}
      className={`${PILL} jav-composer-agents ${active ? "bg-accent/15 text-accent-soft hover:bg-accent/25 hover:text-accent-soft focus-visible:text-accent-soft" : open ? "bg-panel-hi text-fg" : ""}`}
    >
      <Users size={13} aria-hidden className="shrink-0" />
      {active ? (
        <span className="whitespace-nowrap tabular-nums">
          {n}
          <span className="@max-[500px]:hidden"> {nounShort}</span>
        </span>
      ) : (
        <span className="whitespace-nowrap @max-[300px]:hidden">Agentes</span>
      )}
      {!fresh && <ChevronDown size={12} aria-hidden className="-mr-0.5 shrink-0 @max-[500px]:hidden" />}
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
        className="jav-agent-menu jav-execution-popover w-[304px] max-w-[calc(100vw-16px)] max-h-[min(560px,75vh)] overflow-y-auto"
        trigger={(open) => pill(open)}
      >
        {(close) => <ExecutionBody {...props} close={close} />}
      </Popover>
    </div>
  );
}

function ExecutionBody({ draft, onDraft, catalog, targets, threads, settings, source, exploreProblem, teamProblem: teamProblemOf, showErrors, onSubmit, close }: ExecutionPopoverProps & { close: () => void }) {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const n = draft.rows.length;
  const explore = exploreOf(draft);
  const exploring = explore > 0;
  const mode = baseModeOf(draft);
  const cost = costLine(draft);
  const single = isSingle(draft);
  const team = mode === "team";
  // Solo se calcula con el popover abierto (el destino sale de la selección y del encargo).
  const teamProblem = teamProblemOf();
  const modeOptions = BASE_MODE_OPTIONS.map((o) => ({ ...o, blocked: o.value === "team" && teamProblem && !team ? teamProblem : null }));

  const agentOptions = AGENT_COUNTS.map((v) => ({ value: v, label: String(v), name: `${v} ${v === 1 ? "agente" : "agentes"}`, blocked: exploring ? AGENTS_LOCKED_TIP : team && v > MAX_TEAM_WORKERS ? TEAM_TOO_MANY : null }));
  // Sin frame no se puede explorar: las opciones 1…5 se ven, con el motivo; «No» siempre se puede.
  const exploreOptions = EXPLORE_COUNTS.map((v) => ({
    value: v,
    label: v === 0 ? "No" : String(v),
    name: v === 0 ? "Sin variaciones" : `${v} ${v === 1 ? "variación" : "variaciones"}`,
    blocked: v > 0 && !exploring && exploreProblem ? exploreProblem : null,
  }));

  const target = source && "name" in source ? `de «${source.name}»` : null;

  return (
    <div className="flex flex-col">
      {/* Pen · «Agents Block»: cuántos agentes como carriles con avatar; el valor, en acento a la derecha. */}
      <div className="jav-exec-block">
        <div className="jav-exec-head">
          <span>Agentes en paralelo</span>
          <span data-tone="accent">{exploring ? `${n} ${n === 1 ? "variación" : "variaciones"}` : `${n} ${n === 1 ? "agente" : "agentes"}`}</span>
        </div>
        {/* Las opciones tienen el número visible; el grupo, su nombre. Con variaciones, el nº lo marca «Explorar». */}
        <Chips<number> variant="lanes" label="Agentes en paralelo" value={n} options={agentOptions} onChange={(v) => onDraft(setAgents(draft, v, catalog))} />
        {single && <p className="jav-exec-note">Con uno, el compositor funciona como siempre.</p>}
      {!exploring && n >= 2 && (
        <div className="flex flex-col gap-1.5">
          <span className="jav-exec-label">Modo</span>
          <div
            role="radiogroup"
            aria-label="Modo"
            className="flex flex-col gap-0.5"
            onKeyDown={(e) => {
              const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
              if (!step) return;
              e.preventDefault();
              e.stopPropagation();
              // React suelta `currentTarget` al terminar el evento: se guarda antes del rAF.
              const root = e.currentTarget;
              // Las flechas eligen: saltan la opción bloqueada (su motivo se lee con el puntero o enfocándola con Tab).
              const free = modeOptions.filter((o) => !o.blocked);
              const at = free.findIndex((o) => o.value === mode);
              const next = free[(at + step + free.length) % free.length]!;
              onDraft(setBaseMode(draft, next.value, catalog));
              requestAnimationFrame(() => root.querySelector<HTMLElement>(`[data-mode="${next.value}"]`)?.focus());
            }}
          >
            {modeOptions.map((o) => (
              <ModeRow key={o.value} value={o.value} on={mode === o.value} label={o.label} hint={o.hint} blocked={o.blocked} onPick={() => onDraft(setBaseMode(draft, o.value, catalog))} />
            ))}
          </div>
        </div>
      )}

      </div>

      <div className="jav-am-divider" role="separator" />
      {/* Pen · «Variations Block»: segmentado hundido No · 1…5 y la nota del destino. */}
      <div className="jav-exec-block">
        <div className="jav-exec-head">
          <span>Explorar variaciones</span>
          {target && <span className="truncate">{target}</span>}
        </div>
        <Chips<number> label="Explorar variaciones" value={explore} options={exploreOptions} onChange={(v) => onDraft(setExplore(draft, v, catalog))} />
        <p aria-live="polite" className="jav-exec-note" data-tone="faint">
          {exploring ? modeHelp("variants", source) : (exploreProblem ?? EXPLORE_TIP)}
        </p>
      {exploring && (
        <>
          <div className="flex flex-col gap-1.5">
            <span className="jav-exec-label">Qué variar</span>
            <Chips<VariantAxis> label="Qué variar" value={draft.axis} options={AXIS_OPTIONS.map((o) => ({ value: o.value, label: o.label }))} onChange={(v) => onDraft(setAxis(draft, v))} />
            <p className="jav-exec-note">{AXIS_HINT[draft.axis]}</p>
          </div>
          {n >= 2 && (
            <div className="flex flex-col">
              <Switch label={SEQUENTIAL_LABEL} tip={SEQUENTIAL_TIP} checked={sequentialOf(draft)} onChange={(v) => onDraft(setSequential(draft, v))} />
              <Switch label={JUDGE_LABEL} tip={JUDGE_TIP} checked={draft.judge} onChange={(v) => onDraft(setJudge(draft, v))} />
            </div>
          )}
        </>
      )}

      {/* Un equipo no lleva partes ni direcciones a mano: el coordinador las escribe. */}
      {!single && !team && (
        <div className="flex flex-col border-t border-line pt-2">
          <button
            type="button"
            aria-expanded={advancedOpen}
            onClick={() => setAdvancedOpen((v) => !v)}
            className="flex h-7 items-center gap-1 self-start rounded-md px-1.5 text-[12px] text-muted hover:bg-field hover:text-fg focus-visible:outline-offset-0"
          >
            <ChevronDown size={12} aria-hidden className={`transition-transform duration-150 motion-reduce:transition-none ${advancedOpen ? "" : "-rotate-90"}`} />
            Avanzado
          </button>
          {advancedOpen && (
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
          )}
        </div>
      )}

      {cost && <p className="jav-exec-note">{cost}</p>}
      </div>
    </div>
  );
}

function ModeRow({ value, on, label, hint, blocked, onPick }: { value: string; on: boolean; label: string; hint: string; blocked?: string | null; onPick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      aria-disabled={blocked ? true : undefined}
      data-tip={blocked ?? undefined}
      data-mode={value}
      tabIndex={on || blocked ? 0 : -1}
      onClick={() => !blocked && onPick()}
      className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors duration-150 hover:bg-field focus-visible:outline-offset-[-2px] aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent motion-reduce:transition-none ${on ? "bg-panel-hi" : ""}`}
    >
      <span aria-hidden className={`mt-1 size-2 shrink-0 rounded-full border ${on ? "border-accent bg-accent" : "border-muted"}`} />
      <span className="min-w-0 flex-1">
        <span className={`block text-[12px] ${on ? "font-medium text-fg" : "text-fg"}`}>{label}</span>
        <span className="block text-[11px] leading-snug text-muted">{hint}</span>
      </span>
    </button>
  );
}
