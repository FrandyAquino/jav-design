import { Check, ChevronDown, Eye, Hexagon, ImagePlus, ListChecks, LockOpen, PencilLine, Plug, Settings2, Sparkles, Users, X, type LucideIcon } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { CAPABILITIES, type AgentSettings, type ProviderCapabilities } from "../../../core/agents/settings.ts";
import { AGENT_NAMES, parseAgentNames, ROLES, type AgentProvider, type ChatThread } from "../../../core/agents/chat.ts";
import { canUseAssets, DEFAULT_MODE, permissionMode, toggleAssets, withMode, type PermissionMode } from "./modes.ts";
import { multiPillLabel } from "./launchModel.ts";
import { fitRung, MODEL_RUNGS, rowSlack, rungLabel, type ModelRung, type RungLabel } from "./modelLabel.ts";
import type { GroupMode } from "../../../core/agents/group.ts";
import { decidePlan } from "../../services/net.ts";
import { apiCapabilities, providerName } from "./apiProvidersModel.ts";
import { useEditor } from "../../state/store.ts";
import { Popover } from "../../ui/Popover.tsx";

const ApiProvidersDialog = lazy(() => import("./ApiProvidersDialog.tsx").then((m) => ({ default: m.ApiProvidersDialog })));

/** Capacidades del proveedor: las del servidor si ya llegaron; si no, el catálogo compartido. */
function useCapabilities(provider: AgentProvider): ProviderCapabilities {
  const fromServer = useEditor((s) => s.capabilities?.[provider]);
  // Proveedores por API (Sprint 7 · R3): sus «modelos» son los perfiles que manda el servidor con `providers`.
  const api = useEditor((s) => s.providers.find((p) => p.id === "api"));
  return provider === "api" ? apiCapabilities(api) : (fromServer ?? CAPABILITIES[provider]);
}

/** Etiquetas cortas del esfuerzo en la píldora (el menú y el title usan la completa). */
const EFFORT_SHORT: Record<string, string> = { max: "Máx." };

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
 * El modelo nunca se trunca: lo que no cabe lo resuelve su escalera (`useModelFit`). 540 y 500 salen de medir el peor caso (spec 009 estimaba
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
 * La etiqueta nunca se trunca (spec 022 · D8): baja por la escalera medida de `useModelFit` — completa →
 * sin esfuerzo → corta («Sonnet») → solo el icono del proveedor —, con el nombre completo siempre en el
 * aria-label y el data-tip.
 *
 * `compact` (una fila del lanzador, spec 021): píldora `h-7 px-2 text-[11px]` sin esfuerzo (el menú sí lo
 * tiene) y chevron siempre visible; el menú no lleva límite de gasto (es por proveedor, no por fila) ni
 * nombres propios. Con el proveedor sin instalar, el modelo sale en `text-muted`.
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
  const pillEffort = compact ? null : effortShort;
  const wrap = useRef<HTMLDivElement>(null);
  const rung = useModelFit(wrap, compact ? Number.POSITIVE_INFINITY : MODEL_PILL_MAX);
  const shown = rungLabel(rung, model, pillEffort);
  const ProviderIcon = PROVIDER_ICON[provider];
  // Sin lista del servidor todavía, se da por instalado (como el resto del compositor).
  const missing = providers.find((p) => p.id === provider)?.available === false;
  const missingTip = missing ? (provider === "api" ? "Sin proveedores por API utilizables" : `${providerName(provider)} no está instalado`) : null;
  const [apiDialog, setApiDialog] = useState(false);
  const closeApiDialog = useCallback(() => {
    setApiDialog(false);
    // La entrada del menú ya no existe al cerrar: volver a la píldora estable que abrió ese menú.
    queueMicrotask(() => wrap.current?.querySelector<HTMLButtonElement>("button[data-rung]")?.focus());
  }, []);
  // Las filas del lanzador (compact) no ofrecen API: los grupos solo se lanzan con los CLI.
  const shownProviders = compact ? providers.filter((p) => p.id !== "api") : providers;
  const pill = compact ? PILL_COMPACT : `${PILL} max-w-[min(220px,100%)]`;

  return (
    // Lo único de la fila que se encoge. Bajo 520 px la container query esconde el esfuerzo (sigue en el
    // aria-label, el data-tip y el menú); lo que ella no sabe (largo del nombre, Detener + Enviar, otros chips)
    // lo decide la escalera. `relative`: ancla las réplicas invisibles con las que se mide cada peldaño.
    <div ref={wrap} className={`relative min-w-8 ${className}`}>
      <span aria-hidden className="pointer-events-none invisible absolute top-0 left-0 h-0 w-0 overflow-hidden">
        {MODEL_RUNGS.map((r) => {
          const l = rungLabel(r, model, pillEffort);
          // Peldaños que no aportan nada (sin esfuerzo, corta = completa) no se miden: se saltan.
          const skip = (r === "full" && !l.effort) || (r === "short" && l.model === model);
          return (
            <span key={r} data-rung={r} data-skip={skip || undefined} className={`${pill} ${l.icon && !compact ? ICON_RUNG : ""} w-max! max-w-none!`}>
              <PillContent label={l} Icon={ProviderIcon} compact={compact} />
            </span>
          );
        })}
      </span>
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
            data-rung={rung}
            className={`${pill} ${shown.icon && !compact ? ICON_RUNG : ""} ${open ? PILL_OPEN : compact ? (missing ? "text-muted" : "text-fg") : ""}`}
          >
            <PillContent label={shown} Icon={ProviderIcon} compact={compact} live />
          </button>
        )}
      >
        {(close) => (
          <>
            {shownProviders.map((p, i) => {
              const locked = lockedTo !== null && lockedTo !== p.id;
              const isApi = p.id === "api";
              const unavailable = (!p.available && !isApi) || locked;
              const reason = !p.available && !isApi
                ? `No instalado. Instala ${providerName(p.id)} y reinicia Jav Design.`
                : locked
                  ? "Cada conversación sigue con su agente; abre una nueva para cambiarlo"
                  : undefined;
              return (
                // Rejilla por proveedor: la columna de nombres mide lo que el más largo, así las pistas quedan alineadas.
                <div key={p.id} role="group" aria-label={p.label} className="grid grid-cols-[auto_minmax(0,1fr)_auto]">
                  {i > 0 && <div role="separator" className={`col-span-3 ${DIVIDER}`} />}
                  <p className={`col-span-3 flex items-center justify-between gap-2 ${TITLE}`}>
                    <span>{p.label}</span>
                    {!p.available && !isApi && <span className="font-normal">No instalado</span>}
                    {p.available && locked && <span className="truncate font-normal">Fijo en esta conversación</span>}
                  </p>
                  {(isApi ? p.models : (capabilities?.[p.id] ?? CAPABILITIES[p.id]).models).map((m) => {
                    const checked = provider === p.id && settings.model === m.id;
                    // Un perfil remoto sin clave se ve pero no se elige (el servidor lo rechazaría).
                    const noKey = isApi && "needsKey" in m && m.needsKey === true;
                    const off = unavailable || noKey;
                    return (
                      <button
                        key={m.id || "default"}
                        role="menuitemradio"
                        aria-checked={checked}
                        aria-disabled={off || undefined}
                        data-tip={reason ?? (noKey ? `${m.label}: añade su clave en Proveedores por API` : `${m.label}: ${m.hint}`)}
                        className={`col-span-3 grid h-7 grid-cols-subgrid items-center gap-x-2 ${ROW_STATES}`}
                        onClick={() => !off && onPickModel(p.id, m.id)}
                      >
                        <span className="whitespace-nowrap">{m.label}</span>
                        <span className="min-w-0 truncate text-[11px] text-muted">{m.hint}</span>
                        <Check size={14} aria-hidden className={`shrink-0 text-accent-soft ${checked ? "" : "invisible"}`} />
                      </button>
                    );
                  })}
                  {isApi && (
                    <button
                      role="menuitem"
                      data-tip="Añadir o editar Gemini, OpenRouter y servidores compatibles"
                      className={`col-span-3 ${ROW} h-7 text-muted-hi`}
                      onClick={() => {
                        close();
                        setApiDialog(true);
                      }}
                    >
                      <Settings2 size={13} aria-hidden className="shrink-0" />
                      {p.models.length ? "Configurar proveedores…" : "Añadir un proveedor por API…"}
                    </button>
                  )}
                </div>
              );
            })}
            {caps.efforts.length > 0 && <div role="separator" className={DIVIDER} />}
            {caps.efforts.length > 0 && <EffortControl
              caps={caps}
              value={settings.effort}
              onChange={(e) => {
                onChange({ ...settings, effort: e });
                close();
              }}
            />}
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
      {apiDialog && (
        <Suspense fallback={<span role="status" className="sr-only">Abriendo proveedores…</span>}>
        <ApiProvidersDialog
          onClose={closeApiDialog}
          onSaved={(id) => {
            if (lockedTo === null || lockedTo === "api") onPickModel("api", id);
          }}
        />
        </Suspense>
      )}
    </div>
  );
}

/** Tope de ancho de la píldora del compositor: el de su `max-w-[min(220px,100%)]` (la escalera lo aplica al medir). */
const MODEL_PILL_MAX = 220;
/** Peldaño de icono en el compositor: 32 × 32, como el resto de píldoras reducidas a icono. */
const ICON_RUNG = "w-8 justify-center gap-0 px-0!";
const PROVIDER_ICON: Record<AgentProvider, LucideIcon> = { claude: Sparkles, codex: Hexagon, api: Plug };

/**
 * Interior de la píldora en un peldaño. `live` es la de verdad: lleva `span[data-model]` siempre (en el
 * peldaño de icono, oculto con el nombre completo), que es lo que comprueba `ui-shots`. Sin `truncate`: la
 * escalera ya garantiza que cabe y, si un instante no cupiera, se recorta sin «…».
 */
function PillContent({ label, Icon, compact, live = false }: { label: RungLabel; Icon: LucideIcon; compact: boolean; live?: boolean }) {
  return (
    <>
      {label.icon && <Icon size={14} aria-hidden className="shrink-0" />}
      {(!label.icon || live) && (
        <span data-model={live || undefined} className={label.icon ? "hidden" : "min-w-0 overflow-hidden whitespace-nowrap"}>
          {label.model}
        </span>
      )}
      {label.effort && (
        <span aria-hidden className="-ml-0.5 shrink-0 whitespace-nowrap @max-[520px]:hidden">
          · {label.effort}
        </span>
      )}
      {(compact || !label.icon) && <ChevronDown size={compact ? 12 : 13} aria-hidden className="-mr-0.5 ml-auto shrink-0" />}
    </>
  );
}

/**
 * Peldaño de la escalera de la píldora (D8; sustituye a `useEffortFits`). Mide cada peldaño con su réplica
 * invisible (`[data-rung]`) y elige el más ancho que cabe en el sitio disponible: el ancho de la píldora más
 * el hueco libre de su fila (`rowSlack`), que no cambia al cambiar de peldaño, así que no oscila. Si el
 * envoltorio no se encoge (`shrink-0`, filas del lanzador) el sitio es su `max-width`. Se recalcula en cada
 * render (Detener, chips nuevos…) y con `ResizeObserver` (ancho del panel, la propia fila).
 */
function useModelFit(wrap: RefObject<HTMLDivElement | null>, pillMax: number): ModelRung {
  const [rung, setRung] = useState<ModelRung>("full");
  const check = useRef(() => {});
  check.current = () => {
    const root = wrap.current;
    const row = root?.parentElement;
    if (!root || !row) return;
    const widths = [...root.querySelectorAll<HTMLElement>("[data-rung]")]
      .filter((el) => el.tagName === "SPAN")
      .map((el) => (el.dataset.skip ? null : el.getBoundingClientRect().width));
    const rs = getComputedStyle(row);
    const rr = row.getBoundingClientRect();
    const content = { left: rr.left + (Number.parseFloat(rs.paddingLeft) || 0) + row.clientLeft, right: rr.left + row.clientLeft + row.clientWidth - (Number.parseFloat(rs.paddingRight) || 0) };
    const own = getComputedStyle(root);
    const max = resolveMaxWidth(own.maxWidth, content.right - content.left);
    const cap = Math.min(max, pillMax);
    const available = Number.parseFloat(own.flexShrink) === 0
      ? Math.min(cap, content.right - content.left)
      : Math.min(cap, root.getBoundingClientRect().width + rowSlack(flexItems(row), content, Number.parseFloat(rs.columnGap) || 0));
    const next = fitRung(widths, available);
    if (next !== rung) setRung(next);
  };
  useLayoutEffect(() => check.current());
  useLayoutEffect(() => {
    const row = wrap.current?.parentElement;
    if (!row || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => check.current());
    ro.observe(row);
    for (const el of row.children) ro.observe(el);
    return () => ro.disconnect();
  }, [wrap]);
  return rung;
}

/** Cajas de los elementos flex de una fila: atraviesa `display: contents` y salta los absolutos y ocultos. */
function flexItems(row: Element): DOMRect[] {
  const out: DOMRect[] = [];
  for (const el of row.children) {
    const cs = getComputedStyle(el);
    if (cs.display === "contents") out.push(...flexItems(el));
    else if (cs.display !== "none" && cs.position !== "absolute" && cs.position !== "fixed") out.push(el.getBoundingClientRect());
  }
  return out;
}

/** `max-width` calculado en px («none» = sin tope; los % sobre el ancho de contenido de la fila). */
function resolveMaxWidth(value: string, base: number): number {
  if (value.endsWith("%")) return (Number.parseFloat(value) / 100) * base;
  const px = Number.parseFloat(value);
  return Number.isFinite(px) ? px : Number.POSITIVE_INFINITY;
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
            <AssetsPermissionRow settings={settings} onChange={onChange} />
          </>
        )}
      </Popover>
    </div>
  );
}

const ASSETS_LABEL = "Imágenes con IA y fotos";
const ASSETS_HINT = "Genera imágenes y busca fotos con tus proveedores; su texto sale hacia ellos.";
const ASSETS_READ_ONLY = "En Solo lectura el agente no genera imágenes ni busca fotos";

/**
 * Spec 034 · D12: casilla bajo los tres modos. No cierra el menú (es una opción más, no un modo). En Solo lectura
 * sigue en su sitio, desactivada con el motivo.
 */
function AssetsPermissionRow({ settings, onChange }: { settings: AgentSettings; onChange: (next: AgentSettings) => void }) {
  const available = canUseAssets(settings);
  const checked = available && settings.permissions.assets === true;
  return (
    <div className="mt-1 border-t border-line pt-1">
      <button
        role="menuitemcheckbox"
        aria-checked={checked}
        aria-disabled={available ? undefined : "true"}
        data-tip={available ? undefined : ASSETS_READ_ONLY}
        className={`${ROW} items-start py-2`}
        onClick={() => available && onChange(toggleAssets(settings))}
      >
        <ImagePlus size={14} aria-hidden className={`mt-px shrink-0 ${checked ? "text-accent-soft" : "text-muted"}`} />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{ASSETS_LABEL}</span>
          <span className="block text-[11px] leading-snug text-muted">{ASSETS_HINT}</span>
        </span>
        <Check size={14} aria-hidden className={`mt-px shrink-0 text-accent-soft ${checked ? "" : "invisible"}`} />
      </button>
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
 * Píldora «3 agentes» de la fila del compositor en modo grupo (spec 021): sustituye a Rol, Modelo y Plan.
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
