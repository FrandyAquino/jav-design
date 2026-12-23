import { useMemo } from "react";
import type { AgentProvider, ChatThread } from "../../../core/agents/chat.ts";
import type { AgentSettings } from "../../../core/agents/settings.ts";
import { Field, SelectInput } from "../../ui/fields.tsx";
import { groupColorVar } from "../canvas/agentColors.ts";
import { ModelPicker } from "./ModelPicker.tsx";
import {
  DIRECTION_MAX,
  PART_MAX,
  agentRowLabel,
  directionAriaLabel,
  missingParts,
  partAriaLabel,
  rowColors,
  selectedTarget,
  setDirection,
  setPart,
  setRowModel,
  setTarget,
  type LaunchDraft,
  type TargetOption,
  type TargetValue,
} from "./launchModel.ts";

const INPUT =
  "h-7 w-full min-w-0 rounded-md border border-transparent bg-panel px-2 text-[12px] text-fg outline-none transition-colors duration-150 placeholder:text-muted hover:border-line focus-visible:border-focus aria-invalid:border-danger/60 motion-reduce:transition-none";
/** `SelectInput` sobre `bg-panel` (su disparador es `bg-field`). */
const ON_PANEL = "[&_[aria-haspopup]]:bg-panel";

export const ADVANCED_HELP_SPLIT = "Si escribes la parte de un agente, escribe la de todos: entonces no reparte el orquestador.";
export const ADVANCED_HELP_VARIANTS = "Si escribes una dirección, el orquestador deja de escribir las de las variaciones.";
export const ADVANCED_HELP_COMPARE = "Elige el modelo de cada versión.";

/**
 * «Avanzado» del popover «Ejecución» (spec 065 · D1): lo que antes era obligatorio, ahora opcional. Dónde van los
 * frames, la parte o la dirección de cada agente y su modelo. Nada de esto hace falta para lanzar.
 */
export function ExecutionAdvanced({ draft, onDraft, targets, threads, settings, showErrors, onSubmit }: {
  draft: LaunchDraft;
  onDraft: (next: LaunchDraft) => void;
  targets: readonly TargetOption[];
  threads: Record<string, ChatThread>;
  settings: Record<AgentProvider, AgentSettings>;
  showErrors: boolean;
  /** Enter en un campo de parte o dirección: lanzar. */
  onSubmit: () => void;
}) {
  const n = draft.rows.length;
  const variants = draft.mode === "variants";
  const colors = useMemo(() => rowColors(threads, n), [threads, n]);
  const invalid = useMemo(() => (showErrors ? new Set(missingParts(draft)) : new Set<number>()), [showErrors, draft]);
  const target = selectedTarget(draft, targets);
  const help = draft.mode === "split" ? ADVANCED_HELP_SPLIT : variants ? ADVANCED_HELP_VARIANTS : ADVANCED_HELP_COMPARE;

  return (
    <div className="flex flex-col gap-2 pt-2">
      <p className="text-[11px] leading-snug text-muted">{help}</p>
      {!variants && (
        <Field label="Dónde">
          <div className={`min-w-0 flex-1 ${ON_PANEL}`}>
            <SelectInput<TargetValue>
              label="Dónde"
              value={target.value}
              options={targets.map((o) => ({ value: o.value, label: o.label }))}
              onChange={(v) => onDraft(setTarget(draft, v))}
            />
          </div>
        </Field>
      )}
      <div role="list" aria-label={variants ? "Variaciones" : "Agentes"} className="flex flex-col gap-1.5">
        {draft.rows.map((row, i) => {
          const rowSettings: AgentSettings = { ...settings[row.provider], model: row.model, effort: row.effort };
          return (
            <div key={i} role="listitem" className="flex h-8 min-w-0 items-center gap-1.5">
              <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: groupColorVar(colors[i] ?? i) }} />
              {draft.mode === "split" ? (
                <input
                  type="text"
                  value={row.part}
                  maxLength={PART_MAX}
                  aria-label={partAriaLabel(i)}
                  aria-invalid={invalid.has(i) || undefined}
                  placeholder="Parte: la define el orquestador"
                  onChange={(e) => onDraft(setPart(draft, i, e.target.value))}
                  onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && (e.preventDefault(), onSubmit())}
                  className={`${INPUT} flex-1`}
                />
              ) : variants ? (
                <input
                  type="text"
                  value={row.direction}
                  maxLength={DIRECTION_MAX}
                  aria-label={directionAriaLabel(i)}
                  placeholder="Dirección: automática"
                  onChange={(e) => onDraft(setDirection(draft, i, e.target.value))}
                  onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && (e.preventDefault(), onSubmit())}
                  className={`${INPUT} flex-1`}
                />
              ) : (
                <span className="w-16 shrink-0 truncate text-[11px] text-muted">{agentRowLabel(i)}</span>
              )}
              <ModelPicker
                compact
                name={`Modelo del agente ${i + 1}`}
                className={draft.mode === "compare" ? "min-w-0 flex-1" : "max-w-[45%] min-w-14 shrink-0"}
                provider={row.provider}
                settings={rowSettings}
                onPickModel={(provider, model) => onDraft(setRowModel(draft, i, provider, model))}
                onChange={(next) => onDraft(setRowModel(draft, i, row.provider, next.model, next.effort))}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
