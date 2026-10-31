import { Columns3, LayoutGrid, Minus, Plus } from "lucide-react";
import { useMemo, type KeyboardEvent } from "react";
import type { AgentProvider, AgentRole, ChatThread } from "../../../core/agents/chat.ts";
import type { AgentSettings } from "../../../core/agents/settings.ts";
import type { GroupMode } from "../../../core/agents/group.ts";
import { Field, Segmented, SelectInput } from "../../ui/fields.tsx";
import { ModelPicker } from "./AgentSettings.tsx";
import { groupColorVar } from "../canvas/agentColors.ts";
import {
  PART_MAX,
  MODE_OPTIONS,
  agentRowLabel,
  countDownBlocker,
  countUpBlocker,
  missingParts,
  modeHelp,
  partAriaLabel,
  partPlaceholder,
  roleNote,
  rowColors,
  selectedTarget,
  setCount,
  setMode,
  setPart,
  setRowModel,
  setTarget,
  type CatalogModel,
  type LaunchDraft,
  type TargetOption,
  type TargetValue,
} from "./launchModel.ts";

export interface MultiLaunchProps {
  /** Borrador del lanzador (`initialDraft`); cada cambio sale por `onDraft` ya calculado con `launchModel`. */
  draft: LaunchDraft;
  onDraft: (next: LaunchDraft) => void;
  /** `modelCatalog(available)`: modelos para las filas nuevas de Lado a lado. */
  catalog: readonly CatalogModel[];
  /** `targetOptions(doc, selection, draft.mode)`: opciones de «Dónde». */
  targets: readonly TargetOption[];
  /** Hilos del chat: de aquí salen los colores que recibirá cada fila (`rowColors`). */
  threads: Record<string, ChatThread>;
  /** Ajustes recordados por proveedor (presupuesto, permisos): base de la píldora de modelo de cada fila. */
  settings: Record<AgentProvider, AgentSettings>;
  /** Rol guardado: si es Crítico sale la nota «Los agentes en paralelo trabajan como Diseñador.». */
  role: AgentRole;
  /** Tras un intento de lanzar: las partes vacías llevan `aria-invalid` y borde `danger/60`. */
  showErrors: boolean;
  /** Esc dentro del lanzador (sin menús abiertos ni texto seleccionado en un campo): salir del modo grupo. */
  onExit: () => void;
  /** Enter en un campo «Parte»: lanzar (el compositor decide con `launchBlocker`). */
  onSubmit?: () => void;
}

const MODE_ICON: Record<GroupMode, typeof LayoutGrid> = { split: LayoutGrid, compare: Columns3 };

/** Campo «Parte»: como `TextInput` de fields.tsx pero sobre `bg-panel` (contrasta con el `bg-field` del compositor) y en vivo. */
const PART_INPUT =
  "h-7 w-full min-w-0 rounded-md border border-transparent bg-panel px-2 text-[12px] text-fg outline-none transition-colors duration-150 placeholder:text-muted hover:border-line focus:border-accent aria-invalid:border-danger/60 motion-reduce:transition-none";

/** Botón del contador (copia del de rondas de crítica de `ModePicker`). `aria-disabled` para no perder el foco al llegar al tope. */
const STEP =
  "grid size-7 place-items-center rounded-full text-muted transition-colors duration-150 hover:text-fg focus-visible:outline-offset-[-2px] aria-disabled:cursor-not-allowed aria-disabled:opacity-30 aria-disabled:hover:text-muted motion-reduce:transition-none";

/**
 * Lanzador de varios agentes (spec 017 · «Lanzar varios agentes»), dentro de la caja del compositor y encima del
 * área de texto: modo, contador, ayuda, «Dónde» y una fila por agente (punto de color, parte o etiqueta, modelo).
 * Solo pinta: toda la lógica del borrador está en `launchModel.ts`.
 */
export function MultiLaunch({ draft, onDraft, catalog, targets, threads, settings, role, showErrors, onExit, onSubmit }: MultiLaunchProps) {
  const n = draft.rows.length;
  const colors = useMemo(() => rowColors(threads, n), [threads, n]);
  const invalid = useMemo(() => (showErrors ? new Set(missingParts(draft)) : new Set<number>()), [showErrors, draft]);
  const target = selectedTarget(draft, targets);
  const up = countUpBlocker(draft);
  const down = countDownBlocker(draft);
  const note = roleNote(role);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Los menús abiertos consumen Esc en captura (Popover): aquí solo llega sin menús.
    if (e.key !== "Escape" || e.defaultPrevented) return;
    const el = e.target;
    if (el instanceof HTMLInputElement && el.selectionStart !== el.selectionEnd) return;
    e.preventDefault();
    e.stopPropagation();
    onExit();
  };

  return (
    <div
      role="group"
      aria-label="Varios agentes"
      onKeyDown={onKeyDown}
      className="flex flex-col gap-2 border-b border-line px-2.5 pt-2.5 pb-2 animate-fade-in motion-reduce:animate-none"
    >
      <div className="flex items-center gap-2">
        {/* Segmented y SelectInput usan bg-field: sobre el bg-field del compositor pasan a bg-panel (sin tocar fields.tsx). */}
        <div className="min-w-0 flex-1 [&>[role=radiogroup]]:bg-panel">
          <Segmented
            label="Modo de lanzamiento"
            value={draft.mode}
            options={MODE_OPTIONS.map((o) => {
              const Icon = MODE_ICON[o.value];
              return {
                value: o.value,
                title: o.label,
                label: (
                  <>
                    <Icon size={12} aria-hidden className="shrink-0" />
                    <span className="truncate">{o.label}</span>
                  </>
                ),
              };
            })}
            onChange={(mode) => onDraft(setMode(draft, mode, catalog))}
          />
        </div>
        <div role="group" aria-label={`Agentes: ${n}`} className="flex shrink-0 items-center gap-1.5">
          <span aria-hidden className="text-[11px] text-muted @max-[360px]:hidden">
            Agentes
          </span>
          <div className="flex items-center rounded-full bg-panel">
            <button
              type="button"
              aria-label="Menos agentes"
              aria-disabled={down ? true : undefined}
              data-tip={down ?? undefined}
              onClick={() => !down && onDraft(setCount(draft, n - 1, catalog))}
              className={STEP}
            >
              <Minus size={12} aria-hidden />
            </button>
            <span className="w-4 text-center text-[12px] text-fg tabular-nums">{n}</span>
            <button
              type="button"
              aria-label="Más agentes"
              aria-disabled={up ? true : undefined}
              data-tip={up ?? undefined}
              onClick={() => !up && onDraft(setCount(draft, n + 1, catalog))}
              className={STEP}
            >
              <Plus size={12} aria-hidden />
            </button>
          </div>
        </div>
      </div>

      <p className="text-[11px] leading-snug text-muted">{modeHelp(draft.mode)}</p>

      <Field label="Dónde">
        <div className="min-w-0 flex-1 [&_[aria-haspopup]]:bg-panel">
          <SelectInput<TargetValue>
            label="Dónde"
            value={target.value}
            options={targets.map((o) => ({ value: o.value, label: o.label }))}
            onChange={(v) => onDraft(setTarget(draft, v))}
          />
        </div>
      </Field>

      <div role="list" aria-label="Agentes" className="flex flex-col gap-1.5">
        {draft.rows.map((row, i) => {
          const base = settings[row.provider];
          const rowSettings: AgentSettings = { ...base, model: row.model, effort: row.effort };
          return (
            // Clave por posición: cambiar de modo no remonta la fila (solo anima la que se añade).
            <div key={i} role="listitem" className="flex h-8 min-w-0 items-center gap-1.5 animate-fade-in motion-reduce:animate-none">
              <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: groupColorVar(colors[i] ?? i) }} />
              {draft.mode === "split" ? (
                <input
                  type="text"
                  value={row.part}
                  maxLength={PART_MAX}
                  aria-label={partAriaLabel(i)}
                  aria-invalid={invalid.has(i) || undefined}
                  placeholder={partPlaceholder(i)}
                  onChange={(e) => onDraft(setPart(draft, i, e.target.value))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing && onSubmit) {
                      e.preventDefault();
                      onSubmit();
                    }
                  }}
                  className={`${PART_INPUT} flex-1`}
                />
              ) : (
                <span className="w-16 shrink-0 truncate text-[11px] text-muted">{agentRowLabel(i)}</span>
              )}
              <ModelPicker
                compact
                name={`Modelo del agente ${i + 1}`}
                className={draft.mode === "split" ? "max-w-[45%] shrink-0" : "min-w-0 flex-1"}
                provider={row.provider}
                settings={rowSettings}
                onPickModel={(provider, model) => onDraft(setRowModel(draft, i, provider, model))}
                onChange={(next) => onDraft(setRowModel(draft, i, row.provider, next.model, next.effort))}
              />
            </div>
          );
        })}
      </div>

      {note && <p className="text-[11px] leading-snug text-muted">{note}</p>}
    </div>
  );
}
