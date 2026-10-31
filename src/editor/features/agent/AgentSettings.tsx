import { Check, ChevronDown, Eye, ListChecks, LockOpen, PencilLine, Users, X, type LucideIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { CAPABILITIES, type AgentSettings, type ProviderCapabilities } from "../../../core/agents/settings.ts";
import { AGENT_NAMES, parseAgentNames, ROLES, type AgentProvider, type ChatThread } from "../../../core/agents/chat.ts";
import { DEFAULT_MODE, permissionMode, withMode, type PermissionMode } from "./modes.ts";
import { multiPillLabel } from "./launchModel.ts";
import type { GroupMode } from "../../../core/agents/group.ts";
import { decidePlan } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { Popover } from "../../ui/Popover.tsx";

/** Capacidades del proveedor: las del servidor si ya llegaron; si no, el catálogo compartido. */
function useCapabilities(provider: AgentProvider): ProviderCapabilities {
  return useEditor((s) => s.capabilities?.[provider]) ?? CAPABILITIES[provider];
}

/** Etiquetas cortas del esfuerzo en la píldora (el menú y el title usan la completa). */
const EFFORT_SHORT: Record<string, string> = { max: "Máx." };

/** Nombre del modelo en la píldora cuando el del menú es largo (el aria-label y el data-tip usan el completo). */
const MODEL_SHORT: Record<string, string> = { "Codex por defecto": "Codex" };

/** Partes de la píldora del modelo: "Sonnet 5.5" y, si no es el de por defecto, el esfuerzo ("Alto"). */
function settingsSummary(caps: ProviderCapabilities, settings: AgentSettings): { model: string; effort: string | null; effortShort: string | null } {
  const model = caps.models.find((m) => m.id === settings.model)?.label ?? "Modelo";
  const effort = settings.effort ? (caps.efforts.find((e) => e.id === settings.effort)?.label ?? null) : null;
  return { model, effort, effortShort: settings.effort && effort ? (EFFORT_SHORT[settings.effort] ?? effort) : null };
}

// ── Clases compartidas por los controles del compositor ──────────────

/**
 * Píldora de la fila del compositor (h-8). El anillo de foco va pegado al borde (offset 0), como el resto de
 * controles redondeados del compositor: con el desfase global de 2 px se leía como un anillo doble.
 *
 * Prioridad de colapso (container queries, ancho del propio compositor; el panel mide ~26 px más), cada paso
 * se suma al anterior: ≥ 600 etiquetas completas · < 600 rol abreviado, «Completo», Editar en icono ·
 * < 540 sin chip de rondas · < 520 sin esfuerzo (por encima, solo si cabe: se mide) · < 500 sin chevrons de
 * modo y permisos, permisos y Plan en icono, sin clip · < 360 modo solo con su punto y fila sin huecos.
 * El modelo no se trunca a ≥ 294 (panel de 320). 540 y 500 salen de medir el peor caso (spec 009 estimaba
 * 520 y 440, pero «● Diseñar ↻1 ⌄» + «GPT-6.1 Sol ⌄» + «Completo ⌄» + «Plan» no caben ahí).
 */
export const PILL =
  "flex h-8 max-w-full min-w-0 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12px] text-muted transition-colors duration-150 motion-reduce:transition-none hover:bg-panel-hi hover:text-fg focus-visible:text-fg focus-visible:outline-offset-0 @max-[500px]:gap-1 @max-[500px]:px-2";
/** Píldora reducida a su icono (32 × 32) por debajo de 600 o 500 px. Clases literales para que Tailwind las genere. */
const ICON_ONLY_600 = "@max-[600px]:w-8 @max-[600px]:justify-center @max-[600px]:gap-0 @max-[600px]:px-0!";
const ICON_ONLY_500 = "@max-[500px]:w-8 @max-[500px]:justify-center @max-[500px]:gap-0 @max-[500px]:px-0!";
const PILL_OPEN = "bg-panel-hi text-fg";
/** Opción de menú: un solo anillo interior con foco de teclado (sin disposición: la pone cada fila). */
const ROW_STATES =
  "w-full rounded-lg px-2.5 text-left text-[12px] text-fg transition-colors duration-150 motion-reduce:transition-none hover:bg-field focus-visible:bg-field focus-visible:outline-offset-[-2px] aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent";
const ROW = `flex items-center gap-2 ${ROW_STATES}`;
const TITLE = "px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-muted";
const DIVIDER = "mx-2 my-1 h-px bg-line";

// ── Modelo + esfuerzo ────────────────────────────────────────────────

/** Píldora compacta (filas del lanzador de varios agentes): h-7, 11 px, sin esfuerzo; ocupa lo que le dé su fila. */
const PILL_COMPACT =
  "flex h-7 w-full min-w-0 items-center gap-1 rounded-full px-2 text-[11px] transition-colors duration-150 motion-reduce:transition-none hover:bg-panel-hi hover:text-fg focus-visible:text-fg focus-visible:outline-offset-0";

/**
 * Selector de modelo con el esfuerzo dentro (como ChatGPT o Cursor). La píldora dice "Sonnet 5.5 · Alto"
 * (solo el modelo con esfuerzo Auto). Elegir modelo deja el menú abierto para afinar el esfuerzo; elegir
 * esfuerzo lo cierra. Al pie, el límite de gasto por turno si el proveedor lo admite (Claude) y los nombres
 * de los agentes.
 *
 * `compact` (una fila del lanzador, spec 017): píldora `h-7 px-2 text-[11px]` sin esfuerzo (el menú sí lo
 * tiene), truncada con mínimo 56 px y chevron siempre visible; el menú no lleva límite de gasto (es por
 * proveedor, no por fila) ni nombres propios. Con el proveedor sin instalar, el modelo sale en `text-muted`.
 */
export function ModelPicker({
  provider,
  settings,
  lockedTo = null,
  onPickModel,
  onChange,
  agentNames = "",
  onAgentNames,
  compact = false,
  name = "Modelo",
  className = "",
}: {
  /** Proveedor en uso (el de la conversación o el preferido). */
  provider: AgentProvider;
  settings: AgentSettings;
  /** Proveedor fijo de la conversación abierta (los demás no se pueden elegir). */
  lockedTo?: AgentProvider | null;
  onPickModel: (provider: AgentProvider, model: string) => void;
  onChange: (next: AgentSettings) => void;
  /** Nombres propios de los agentes, como se escribieron (vacío = los del banco). Sin `onAgentNames` no sale. */
  agentNames?: string;
  onAgentNames?: (raw: string) => void;
  compact?: boolean;
  /** Prefijo del nombre accesible: «Modelo del agente 2: Opus 5.5». */
  name?: string;
  /** Clases del envoltorio (ancho dentro de su fila). */
  className?: string;
}) {
  const providers = useEditor((s) => s.providers);
  const capabilities = useEditor((s) => s.capabilities);
  const caps = useCapabilities(provider);
  const { model, effort, effortShort } = settingsSummary(caps, settings);
  const full = effort ? `${model} · esfuerzo ${effort.toLowerCase()}` : model;
  const wrap = useRef<HTMLDivElement>(null);
  const effortFits = useEffortFits(wrap);
  // Sin lista del servidor todavía, se da por instalado (como el resto del compositor).
  const missing = providers.find((p) => p.id === provider)?.available === false;
  const missingTip = missing ? `${provider === "claude" ? "Claude Code" : "Codex"} no está instalado` : null;

  return (
    // Es lo único de la fila que se encoge. Bajo 520 px se esconde el esfuerzo (sigue en el aria-label, el
    // data-tip y el menú) y el resto de la fila colapsa a iconos, así que el modelo se lee entero hasta un
    // compositor de 294 px; por debajo, último recurso, se trunca (mín. 56 px). El chevron no desaparece nunca.
    <div ref={wrap} className={`min-w-14 ${className}`}>
      <Popover
        side="top"
        align="left"
        anchored
        label="Modelo y esfuerzo"
        className="w-[288px] max-h-[min(560px,80vh)]!"
        trigger={(open) => (
          <button
            aria-label={`${name}: ${full}`}
            data-tip={missingTip ? `${full}. ${missingTip}` : `${full}. Cambiar modelo y esfuerzo`}
            className={
              compact
                ? `${PILL_COMPACT} ${open ? PILL_OPEN : missing ? "text-muted" : "text-fg"}`
                : `${PILL} max-w-[min(220px,100%)] ${open ? PILL_OPEN : ""}`
            }
          >
            <span data-model className="min-w-0 truncate">
              {MODEL_SHORT[model] ?? model}
            </span>
            {!compact && effortShort && (
              <span
                data-effort
                aria-hidden
                className={`-ml-0.5 shrink-0 whitespace-nowrap @max-[520px]:hidden ${effortFits ? "" : "pointer-events-none invisible absolute top-0 left-0"}`}
              >
                · {effortShort}
              </span>
            )}
            <ChevronDown size={compact ? 12 : 13} aria-hidden className="-mr-0.5 ml-auto shrink-0" />
          </button>
        )}
      >
        {(close) => (
          <>
            {providers.map((p, i) => {
              const locked = lockedTo !== null && lockedTo !== p.id;
              const unavailable = !p.available || locked;
              const reason = !p.available
                ? `No instalado. Instala ${p.id === "claude" ? "Claude Code" : "Codex"} y reinicia Jav Design.`
                : locked
                  ? "Cada conversación sigue con su agente; abre una nueva para cambiarlo"
                  : undefined;
              return (
                // Rejilla por proveedor: la columna de nombres mide lo que el más largo, así las pistas quedan alineadas.
                <div key={p.id} role="group" aria-label={p.label} className="grid grid-cols-[auto_minmax(0,1fr)_auto]">
                  {i > 0 && <div role="separator" className={`col-span-3 ${DIVIDER}`} />}
                  <p className={`col-span-3 flex items-center justify-between gap-2 ${TITLE}`}>
                    <span>{p.label}</span>
                    {!p.available && <span className="font-normal">No instalado</span>}
                    {p.available && locked && <span className="truncate font-normal">Fijo en esta conversación</span>}
                  </p>
                  {(capabilities?.[p.id] ?? CAPABILITIES[p.id]).models.map((m) => {
                    const checked = provider === p.id && settings.model === m.id;
                    return (
                      <button
                        key={m.id || "default"}
                        role="menuitemradio"
                        aria-checked={checked}
                        aria-disabled={unavailable || undefined}
                        data-tip={reason ?? `${m.label}: ${m.hint}`}
                        className={`col-span-3 grid h-7 grid-cols-subgrid items-center gap-x-2 ${ROW_STATES}`}
                        onClick={() => !unavailable && onPickModel(p.id, m.id)}
                      >
                        <span className="whitespace-nowrap">{m.label}</span>
                        <span className="min-w-0 truncate text-[11px] text-muted">{m.hint}</span>
                        <Check size={14} aria-hidden className={`shrink-0 text-accent-soft ${checked ? "" : "invisible"}`} />
                      </button>
                    );
                  })}
                </div>
              );
            })}
            <div role="separator" className={DIVIDER} />
            <EffortControl
              caps={caps}
              value={settings.effort}
              onChange={(e) => {
                onChange({ ...settings, effort: e });
                close();
              }}
            />
            {!compact && caps.supportsBudget && (
              <>
                <div role="separator" className={DIVIDER} />
                <BudgetField value={settings.budgetUsd} onChange={(budgetUsd) => onChange({ ...settings, budgetUsd })} />
              </>
            )}
            {!compact && onAgentNames && (
              <>
                <div role="separator" className={DIVIDER} />
                <AgentNamesField value={agentNames} onChange={onAgentNames} />
              </>
            )}
          </>
        )}
      </Popover>
    </div>
  );
}

/**
 * ¿Cabe el esfuerzo junto al modelo? Por encima de 520 px lo que más ocupa depende del estado (rondas, permisos
 * y plan con texto, largo del nombre del modelo), y una container query no lo sabe: se mide. Si el modelo se
 * trunca, el esfuerzo se esconde (sigue midiéndose, invisible y fuera del flujo); vuelve cuando el hueco libre
 * antes de Enviar le deja sitio. Sin oscilación: solo vuelve si cabe entero.
 */
function useEffortFits(wrap: RefObject<HTMLDivElement | null>): boolean {
  const [fits, setFits] = useState(true);
  const check = useRef(() => {});
  check.current = () => {
    const root = wrap.current;
    const row = root?.parentElement;
    const model = root?.querySelector<HTMLElement>("[data-model]");
    const effort = root?.querySelector<HTMLElement>("[data-effort]");
    // Sin esfuerzo, o escondido por la container query (< 520): no hay nada que decidir.
    if (!row || !model || !effort || !effort.offsetWidth) return;
    if (fits) {
      if (model.scrollWidth > model.clientWidth) setFits(false);
      return;
    }
    // Hueco libre: entre el último control y el bloque de Enviar (el que lleva el margen automático).
    const end = row.lastElementChild;
    if (!end) return;
    let right = row.getBoundingClientRect().left;
    for (const el of row.children) {
      if (el === end || getComputedStyle(el).position === "absolute") continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0) right = Math.max(right, r.right);
    }
    const gap = Number.parseFloat(getComputedStyle(row).columnGap) || 0;
    const slack = end.getBoundingClientRect().left - right - gap;
    // 4 px: el hueco entre modelo y esfuerzo (gap de la píldora menos el -ml-0.5).
    if (slack >= effort.offsetWidth + 4) setFits(true);
  };
  useLayoutEffect(() => check.current());
  useLayoutEffect(() => {
    const row = wrap.current?.parentElement;
    if (!row || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => check.current());
    ro.observe(row);
    if (wrap.current) ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [wrap]);
  return fits;
}

/** Máximo de niveles (con Auto) que caben en una fila a 288 px (12 px); con más, lista vertical con check. */
const SEGMENTED_MAX = 6;

/** Esfuerzo del proveedor activo: una fila segmentada compacta (o lista si no cabe), con una línea de ayuda. */
function EffortControl({ caps, value, onChange }: { caps: ProviderCapabilities; value: string | null; onChange: (effort: string | null) => void }) {
  const options = [{ id: null as string | null, label: "Auto" }, ...caps.efforts];
  const title = (id: string | null, label: string) => (id === null ? "Auto: el esfuerzo por defecto del modelo" : `Esfuerzo ${label.toLowerCase()}`);
  return (
    <div role="group" aria-label="Esfuerzo" className="pb-1">
      <p className={TITLE}>Esfuerzo</p>
      {options.length <= SEGMENTED_MAX ? (
        <div
          className="mx-1 flex h-8 gap-px rounded-md bg-field p-0.5"
          // Fila horizontal: ← / → también recorren los niveles (↑ / ↓ siguen recorriendo todo el menú).
          onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
            const i = items.indexOf(document.activeElement as HTMLElement);
            if (i < 0) return;
            e.preventDefault();
            items[(i + (e.key === "ArrowRight" ? 1 : -1) + items.length) % items.length]!.focus();
          }}
        >
          {options.map((o) => {
            const checked = value === o.id;
            return (
              <button
                key={o.id ?? "auto"}
                role="menuitemradio"
                aria-checked={checked}
                data-tip={title(o.id, o.label)}
                onClick={() => onChange(o.id)}
                className={`flex min-w-0 flex-auto items-center justify-center rounded-[5px] px-1 text-[12px] whitespace-nowrap transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-offset-[-2px] ${
                  checked ? "bg-accent/15 font-medium text-accent-soft" : "text-muted hover:bg-panel-hi hover:text-fg"
                }`}
              >
                {o.label}
              </button>
            );
          })}
        </div>
      ) : (
        options.map((o) => (
          <button key={o.id ?? "auto"} role="menuitemradio" aria-checked={value === o.id} data-tip={title(o.id, o.label)} onClick={() => onChange(o.id)} className={`${ROW} h-7`}>
            <span className="min-w-0 flex-1 truncate">{o.label}</span>
            <Check size={14} aria-hidden className={`shrink-0 text-accent-soft ${value === o.id ? "" : "invisible"}`} />
          </button>
        ))
      )}
      <p className="px-2.5 pt-1.5 text-[11px] text-muted">Más esfuerzo: más calidad, más lento</p>
    </div>
  );
}

/** Límite de gasto por turno (solo Claude). Vacío = sin límite; se guarda solo un valor válido (0,05–100). */
function BudgetField({ value, onChange }: { value: number | null; onChange: (usd: number | null) => void }) {
  const [draft, setDraft] = useState(value === null ? "" : String(value));
  useEffect(() => setDraft(value === null ? "" : String(value)), [value]);
  return (
    <label className="flex h-9 items-center gap-2 px-2.5" data-tip="Gasto máximo de cada turno de Claude, en dólares. Vacío: sin límite.">
      <span className="min-w-0 flex-1 truncate text-[12px] text-muted">Límite por turno</span>
      <span className="flex h-7 w-[104px] shrink-0 items-center gap-1 rounded-md border border-line bg-field px-2 focus-within:outline-2 focus-within:outline-offset-[-2px] focus-within:outline-accent">
        {draft !== "" && <span className="text-[11px] text-muted">US$</span>}
        <input
          type="number"
          inputMode="decimal"
          min={0.05}
          max={100}
          step={0.5}
          placeholder="Sin límite"
          aria-label="Límite de gasto por turno, en dólares"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            const raw = e.target.value.trim();
            if (raw === "") return onChange(null);
            const n = Number.parseFloat(raw.replace(",", "."));
            if (Number.isFinite(n) && n >= 0.05) onChange(Math.min(Math.round(n * 100) / 100, 100));
          }}
          onBlur={() => setDraft(value === null ? "" : String(value))}
          className="min-w-0 flex-1 bg-transparent text-right text-[12px] text-fg tabular-nums outline-none [appearance:textfield] placeholder:text-muted focus-visible:outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
      </span>
    </label>
  );
}

/**
 * Nombres de los agentes del chat: cada conversación nueva toma uno libre al azar (`Nova · Diseñador`), así
 * varios agentes a la vez se distinguen en el canvas. Vacío = el banco por defecto. Se aplica a las nuevas.
 */
function AgentNamesField({ value, onChange }: { value: string; onChange: (raw: string) => void }) {
  const valid = parseAgentNames(value);
  const ignored = value.trim() !== "" && valid.length === 0;
  return (
    <div className="px-2.5 pt-1 pb-2">
      <label htmlFor="agent-names" className="block pb-1 text-[11px] font-medium text-muted">
        Nombres de los agentes
      </label>
      <textarea
        id="agent-names"
        rows={2}
        maxLength={2000}
        value={value}
        placeholder={`${AGENT_NAMES.slice(0, 5).join(", ")}…`}
        aria-describedby="agent-names-hint"
        onChange={(e) => onChange(e.target.value)}
        className="block w-full resize-none rounded-md border border-line bg-field px-2 py-1.5 text-[12px] leading-snug text-fg outline-none placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
      />
      <p id="agent-names-hint" className={`pt-1 text-[11px] ${ignored ? "text-danger" : "text-muted"}`}>
        {ignored
          ? "Ningún nombre válido: usa letras o números, separados por comas"
          : valid.length
            ? `${valid.length} ${valid.length === 1 ? "nombre" : "nombres"} · cada chat nuevo toma uno libre`
            : "Separados por comas. Vacío: nombres al azar del banco"}
      </p>
    </div>
  );
}

// ── Permisos ─────────────────────────────────────────────────────────

const EXPORTS_DIR = "~/.jav-design/exports";

const MODES: { id: PermissionMode; label: string; short: string; hint: string; title?: string; icon: LucideIcon }[] = [
  { id: "read", label: "Solo lectura", short: "Solo lectura", hint: "Mira el documento y hace capturas", icon: Eye },
  { id: "edit", label: "Editar", short: "Editar", hint: "Diseña en el documento activo", icon: PencilLine },
  {
    id: "full",
    label: "Acceso completo",
    short: "Completo",
    hint: "Además crea y abre documentos, y exporta archivos",
    title: `Acceso completo: además crea y abre documentos, y exporta archivos a ${EXPORTS_DIR}`,
    icon: LockOpen,
  },
];

/**
 * Permisos en tres modos con nombre (como Codex o Claude Code). Se aplican al enviar el siguiente mensaje.
 * En la píldora, el modo predeterminado (Editar) se queda en icono cuando falta sitio; los otros dos llevan
 * siempre su nombre para que el estado se lea sin abrir el menú. Acceso completo va en ámbar (más poder).
 */
export function PermissionsPicker({ settings, critic, onChange }: { settings: AgentSettings; critic: boolean; onChange: (next: AgentSettings) => void }) {
  const mode = permissionMode(settings.permissions);
  const current = MODES.find((m) => m.id === mode)!;
  const Icon = current.icon;
  // El Crítico siempre solo mira: su modo no cambia nada en este turno, así que no ocupa sitio con texto.
  const compact = mode === DEFAULT_MODE || critic;
  const tone = mode === "full" ? "text-role-critic hover:text-role-critic focus-visible:text-role-critic" : mode === "read" ? "text-fg" : "";
  return (
    // Entre 500 y 600 px, si el modelo ya está en su mínimo, la etiqueta se trunca antes que desbordar.
    <div className="min-w-8 shrink-[0.01]">
      <Popover
        side="top"
        align="left"
        anchored
        label="Permisos del agente"
        className="w-[280px]"
        trigger={(open) => (
          <button
            aria-label={`Permisos: ${current.label}`}
            data-tip={`Permisos: ${current.label}. ${critic ? "El Crítico siempre solo mira; se aplican a los diseñadores" : "Se aplican al enviar el próximo mensaje"}`}
            className={`${PILL} ${compact ? ICON_ONLY_600 : ICON_ONLY_500} ${open ? PILL_OPEN : ""} ${tone}`}
          >
            {/* Bajo 500 px siempre en icono (ojo / lápiz / candado) con su tono: el estado se distingue sin texto. */}
            <Icon size={14} aria-hidden className="shrink-0" />
            <span className={`min-w-0 truncate ${compact ? "@max-[600px]:hidden" : "@max-[500px]:hidden"}`}>
              <span className="@max-[600px]:hidden">{current.label}</span>
              <span className="@min-[600px]:hidden">{current.short}</span>
            </span>
            <ChevronDown size={13} aria-hidden className={`-mr-0.5 shrink-0 @max-[500px]:hidden ${compact ? "@max-[600px]:hidden" : ""}`} />
          </button>
        )}
      >
        {(close) => (
          <>
            <p className={TITLE}>Permisos</p>
            {MODES.map((m) => {
              const checked = m.id === mode;
              return (
                <button
                  key={m.id}
                  role="menuitemradio"
                  aria-checked={checked}
                  data-tip={m.title}
                  className={`${ROW} items-start py-2`}
                  onClick={() => {
                    onChange(withMode(settings, m.id));
                    close();
                  }}
                >
                  <m.icon size={14} aria-hidden className={`mt-px shrink-0 ${checked ? "text-accent-soft" : "text-muted"}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{m.label}</span>
                    <span className="block text-[11px] leading-snug text-muted">{m.hint}</span>
                  </span>
                  <Check size={14} aria-hidden className={`mt-px shrink-0 text-accent-soft ${checked ? "" : "invisible"}`} />
                </button>
              );
            })}
          </>
        )}
      </Popover>
    </div>
  );
}

// ── Plan ─────────────────────────────────────────────────────────────

/** El atajo (⇧Tab, chip del tooltip vía aria-keyshortcuts) solo alterna el plan con el mensaje vacío. */
const PLAN_HINT = "Atajo con el mensaje vacío";

/**
 * Conmutador del modo plan en la fila del compositor (también Mayús+Tab con el mensaje vacío). En Solo
 * lectura y con el Crítico sigue en su sitio, deshabilitado (la fila no salta). Apagado se queda en icono si
 * falta sitio; encendido dice "Plan". Bajo 500 px siempre en icono: encendido sobre fondo de acento, con
 * aria-pressed, data-tip y el placeholder «primero verás un plan…» (el estado no depende solo del color).
 */
export function PlanToggle({ on, available, onToggle }: { on: boolean; available: boolean; onToggle: () => void }) {
  const active = available && on;
  return (
    <button
      aria-pressed={active}
      aria-disabled={!available || undefined}
      aria-keyshortcuts={available ? "Shift+Tab" : undefined}
      aria-label="Modo plan"
      data-tip={
        !available
          ? "El plan solo sirve cuando el agente puede cambiar cosas"
          : active
            ? `Modo plan: propone un plan y espera tu aprobación. ${PLAN_HINT}`
            : `Modo plan: primero un plan que apruebas. ${PLAN_HINT}`
      }
      onClick={() => available && onToggle()}
      className={`${PILL} ${ICON_ONLY_500} ${
        !available
          ? "cursor-not-allowed opacity-50 hover:bg-transparent hover:text-muted"
          : active
            ? "bg-accent/15 text-accent-soft hover:bg-accent/25 hover:text-accent-soft focus-visible:text-accent-soft"
            : ""
      }`}
    >
      <ListChecks size={14} aria-hidden className="shrink-0" />
      <span className="@max-[500px]:hidden">Plan</span>
    </button>
  );
}

// ── Varios agentes ───────────────────────────────────────────────────

/**
 * Píldora «3 agentes» de la fila del compositor en modo grupo (spec 017): sustituye a Rol, Modelo y Plan.
 * Con `mode="variants"` dice «3 variantes» (spec 019). Siempre activa (`aria-pressed`); pulsarla vuelve a un
 * agente. Bajo 500 px solo `Users` + número (el nombre accesible lleva siempre el sustantivo).
 */
export function MultiPill({ count, mode, onExit }: { count: number; mode?: GroupMode; onExit: () => void }) {
  const label = multiPillLabel(count, mode);
  return (
    <button
      type="button"
      aria-pressed="true"
      aria-label={label}
      data-tip="Volver a un agente"
      onClick={onExit}
      className={`${PILL} bg-accent/15 text-accent-soft hover:bg-accent/25 hover:text-accent-soft focus-visible:text-accent-soft`}
    >
      <Users size={13} aria-hidden className="shrink-0" />
      <span className="whitespace-nowrap tabular-nums">
        {count}
        <span className="@max-[500px]:hidden"> {label.slice(String(count).length + 1)}</span>
      </span>
      <X size={12} aria-hidden className="-mr-0.5 shrink-0 @max-[500px]:hidden" />
    </button>
  );
}

/** Tarjeta del plan propuesto: aprobar (con comentario opcional) o descartar. */
export function PlanCard({ thread }: { thread: ChatThread }) {
  const [note, setNote] = useState("");
  const plan = thread.pendingPlan;
  if (!plan?.ready || thread.status === "running") return null;
  const role = ROLES.find((r) => r.id === plan.role)?.label ?? "El agente";
  return (
    <div role="group" aria-label="Plan pendiente de aprobación" className="mt-1 rounded-xl border border-accent/40 bg-accent/10 p-3 animate-fade-in motion-reduce:animate-none">
      <p className="flex items-center gap-1.5 text-[12px] font-semibold text-fg">
        <ListChecks size={14} className="text-accent-soft" />
        Plan de {role}
      </p>
      <p className="mt-0.5 text-[11px] leading-snug text-muted">
        Todavía no ha cambiado nada. Apruébalo para que lo ejecute{plan.rounds > 0 ? ` (con ${plan.rounds} ${plan.rounds === 1 ? "ronda" : "rondas"} de crítica)` : ""}.
      </p>
      <textarea
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Comentario para el agente (opcional)"
        aria-label="Comentario para el agente"
        className="mt-2 block w-full resize-none rounded-lg bg-field px-2.5 py-2 text-[12px] text-fg outline-none placeholder:text-muted focus:ring-2 focus:ring-accent/60"
      />
      <div className="mt-2 flex gap-1.5">
        <button
          onClick={() => decidePlan(thread.id, true, note)}
          className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg bg-accent text-[12px] font-medium text-white transition-[background-color,transform] duration-100 hover:bg-accent-hi active:scale-[0.97] motion-reduce:transition-none"
        >
          <Check size={14} />
          Aprobar y ejecutar
        </button>
        <button
          onClick={() => decidePlan(thread.id, false)}
          className="h-8 rounded-lg px-3 text-[12px] text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
        >
          Descartar
        </button>
      </div>
    </div>
  );
}
