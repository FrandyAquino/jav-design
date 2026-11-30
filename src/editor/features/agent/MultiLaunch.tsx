import { Columns3, Copy, LayoutGrid, LayoutTemplate, Minus, Palette, Plus, type LucideIcon } from "lucide-react";
import { useMemo, type KeyboardEvent } from "react";
import type { AgentProvider, AgentRole, ChatThread } from "../../../core/agents/chat.ts";
import type { AgentSettings } from "../../../core/agents/settings.ts";
import type { GroupMode } from "../../../core/agents/group.ts";
import type { VariantAxis } from "../../../core/agents/variants.ts";
import { Field, Segmented, SelectInput, Switch } from "../../ui/fields.tsx";
import { ModelPicker } from "./AgentSettings.tsx";
import { groupColorVar } from "../canvas/agentColors.ts";
import {
  AXIS_OPTIONS,
  DIRECTION_MAX,
  JUDGE_LABEL,
  JUDGE_TIP,
  PART_MAX,
  MODE_OPTIONS,
  STYLE_OPTIONS,
  agentRowLabel,
  countNoun,
  countDownBlocker,
  countUpBlocker,
  directionAriaLabel,
  directionPlaceholder,
  missingParts,
  modeHelp,
  partAriaLabel,
  partPlaceholder,
  roleNote,
  rowColors,
  selectedTarget,
  setAxis,
  setCount,
  setDirection,
  setJudge,
  setMode,
  setPart,
  setRowModel,
  setRowStyle,
  setTarget,
  styleAriaLabel,
  type CatalogModel,
  type LaunchDraft,
  type TargetOption,
  type TargetValue,
  type VariantSource,
} from "./launchModel.ts";

export interface MultiLaunchProps {
  /** Borrador del lanzador (`initialDraft`); cada cambio sale por `onDraft` ya calculado con `launchModel`. */
  draft: LaunchDraft;
  onDraft: (next: LaunchDraft) => void;
  /** `modelCatalog(available)`: modelos para las filas nuevas de Lado a lado. */
  catalog: readonly CatalogModel[];
  /** `targetOptions(doc, selection, draft.mode)`: opciones de «Dónde» (en Variantes no hay «Dónde» y no se usa). */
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
  /** Enter en un campo «Parte» o «Dirección»: lanzar (el compositor decide con `launchBlocker`). */
  onSubmit?: () => void;
  /**
   * Solo Variantes (spec 019): `variantSource(doc, selection, draft.rows.length)` con la selección **actual**
   * (se recalcula si cambia con el lanzador abierto). Da la ayuda «…una copia de «Hero»…» o el motivo
   * (`modeHelp(mode, source)`). Sin pasar (`undefined`) la ayuda habla de «la selección».
   */
  source?: VariantSource | null;
}

const MODE_ICON: Record<GroupMode, LucideIcon> = { split: LayoutGrid, compare: Columns3, variants: Copy };
const AXIS_ICON: Record<VariantAxis, LucideIcon> = { layout: LayoutTemplate, style: Palette };

/** Campo «Parte»: como `TextInput` de fields.tsx pero sobre `bg-panel` (contrasta con el `bg-field` del compositor) y en vivo. */
const PART_INPUT =
  "h-7 w-full min-w-0 rounded-md border border-transparent bg-panel px-2 text-[12px] text-fg outline-none transition-colors duration-150 placeholder:text-muted hover:border-line focus:border-accent aria-invalid:border-danger/60 motion-reduce:transition-none";

/**
 * Botón del contador. `aria-disabled` para no perder el foco al llegar al tope; atenuado con el `opacity-40` de
 * deshabilitado del resto del chrome (jav-app-ui), no el 30 de antes.
 */
const STEP =
  "grid size-7 place-items-center rounded-full text-muted transition-colors duration-150 hover:text-fg focus-visible:outline-offset-[-2px] aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:text-muted motion-reduce:transition-none";

/** `SelectInput` sobre `bg-panel` (su disparador es `bg-field`, igual que el compositor). */
const ON_PANEL = "[&_[aria-haspopup]]:bg-panel";

/**
 * Lanzador de varios agentes (spec 021 · «Lanzar varios agentes»), dentro de la caja del compositor y encima del
 * área de texto: modo, contador, ayuda, «Dónde» y una fila por agente (punto de color, parte o etiqueta, modelo).
 * En Variantes (spec 019) no hay «Dónde»: «Qué cambia», filas con dirección (Layout) o estilo (Estilo) y el
 * interruptor del Crítico. Solo pinta: toda la lógica del borrador está en `launchModel.ts`.
 */
export function MultiLaunch({ draft, onDraft, catalog, targets, threads, settings, role, showErrors, onExit, onSubmit, source }: MultiLaunchProps) {
  const n = draft.rows.length;
  const variants = draft.mode === "variants";
  const noun = countNoun(draft.mode);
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

  const submitOnEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.nativeEvent.isComposing && onSubmit) {
      e.preventDefault();
      onSubmit();
    }
  };

  return (
    <div
      role="group"
      aria-label="Varios agentes"
      onKeyDown={onKeyDown}
      className="flex flex-col gap-2 border-b border-line px-2.5 pt-2.5 pb-2 animate-fade-in motion-reduce:animate-none"
    >
      {/* El modo ocupa su propia fila: con el contador al lado, tres opciones no cabían y «Repartir» salía cortado. */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Segmented y SelectInput usan bg-field: sobre el bg-field del compositor pasan a bg-panel (sin tocar fields.tsx). */}
        <div className="min-w-0 basis-full [&>[role=radiogroup]]:bg-panel">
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
                    {/* Tres opciones a 320 px: bajo 360 solo texto. */}
                    <Icon size={12} aria-hidden className="shrink-0 @max-[360px]:hidden" />
                    <span className="truncate">{o.label}</span>
                  </>
                ),
              };
            })}
            onChange={(mode) => onDraft(setMode(draft, mode, catalog))}
          />
        </div>
        <div role="group" aria-label={`${noun}: ${n}`} className="ml-auto flex shrink-0 items-center gap-1.5">
          <span aria-hidden className="text-[11px] text-muted @max-[360px]:hidden">
            {noun}
          </span>
          <div className="flex items-center rounded-full bg-panel">
            <button
              type="button"
              aria-label={`Menos ${noun.toLowerCase()}`}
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
              aria-label={`Más ${noun.toLowerCase()}`}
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

      {/* En Variantes la ayuda cambia con la selección: `aria-live` para que el lector la anuncie. */}
      <p aria-live={variants ? "polite" : undefined} className="text-[11px] leading-snug text-muted">
        {modeHelp(draft.mode, variants ? source : undefined)}
      </p>

      {variants ? (
        <Field label="Qué cambia">
          <div className="min-w-0 flex-1 [&>[role=radiogroup]]:bg-panel">
            <Segmented<VariantAxis>
              label="Qué cambia"
              value={draft.axis}
              options={AXIS_OPTIONS.map((o) => {
                const Icon = AXIS_ICON[o.value];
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
              onChange={(axis) => onDraft(setAxis(draft, axis))}
            />
          </div>
        </Field>
      ) : (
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

      <div role="list" aria-label={noun} className="flex flex-col gap-1.5">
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
                  onKeyDown={submitOnEnter}
                  className={`${PART_INPUT} flex-1`}
                />
              ) : variants && draft.axis === "layout" ? (
                // Opcional: vacía usa la dirección por defecto de la fila (el placeholder), así que nunca se marca en rojo.
                <input
                  type="text"
                  value={row.direction}
                  maxLength={DIRECTION_MAX}
                  aria-label={directionAriaLabel(i)}
                  placeholder={directionPlaceholder(i)}
                  onChange={(e) => onDraft(setDirection(draft, i, e.target.value))}
                  onKeyDown={submitOnEnter}
                  className={`${PART_INPUT} flex-1`}
                />
              ) : variants ? (
                <div className={`min-w-0 flex-1 ${ON_PANEL}`}>
                  <SelectInput<string>
                    label={styleAriaLabel(i)}
                    value={row.style}
                    options={STYLE_OPTIONS}
                    onChange={(style) => onDraft(setRowStyle(draft, i, style))}
                  />
                </div>
              ) : (
                <span className="w-16 shrink-0 truncate text-[11px] text-muted">{agentRowLabel(i)}</span>
              )}
              <ModelPicker
                compact
                name={`Modelo del agente ${i + 1}`}
                className={draft.mode === "split" ? "max-w-[45%] shrink-0" : variants ? "max-w-[45%] min-w-14 shrink-0" : "min-w-0 flex-1"}
                provider={row.provider}
                settings={rowSettings}
                onPickModel={(provider, model) => onDraft(setRowModel(draft, i, provider, model))}
                onChange={(next) => onDraft(setRowModel(draft, i, row.provider, next.model, next.effort))}
              />
            </div>
          );
        })}
      </div>

      {variants && <Switch label={JUDGE_LABEL} tip={JUDGE_TIP} checked={draft.judge} onChange={(v) => onDraft(setJudge(draft, v))} />}

      {note && <p className="text-[11px] leading-snug text-muted">{note}</p>}
    </div>
  );
}
