import { Check, ChevronDown, Eye, ImagePlus, ListChecks, LockOpen, PencilLine, Settings2, Users, X, type LucideIcon } from "lucide-react";
import { useState } from "react";
import type { AgentSettings } from "../../../core/agents/settings.ts";
import { ROLES, type ChatThread } from "../../../core/agents/chat.ts";
import { canUseAssets, DEFAULT_MODE, permissionMode, toggleAssets, withMode, type PermissionMode } from "./modes.ts";
import { multiPillLabel } from "./launchModel.ts";
import type { GroupMode } from "../../../core/agents/group.ts";
import { decidePlan } from "../../services/net.ts";
import { Popover } from "../../ui/Popover.tsx";
export { ModelPicker } from "./ModelPicker.tsx";

export const PILL =
  "flex h-8 max-w-full min-w-0 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[12px] text-muted transition-colors duration-(--jav-motion-feedback) motion-reduce:transition-none hover:bg-panel-hi hover:text-fg focus-visible:text-fg focus-visible:outline-offset-0 @max-[500px]:gap-1 @max-[500px]:px-2";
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
export function PermissionsPicker({ settings, critic, onChange, expanded = false }: { settings: AgentSettings; critic: boolean; onChange: (next: AgentSettings) => void; expanded?: boolean }) {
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
            className={`${PILL} ${expanded ? "jav-permissions-expanded" : compact ? ICON_ONLY_600 : ICON_ONLY_500} ${open ? PILL_OPEN : ""} ${tone}`}
          >
            {/* Bajo 500 px siempre en icono (ojo / lápiz / candado) con su tono: el estado se distingue sin texto. */}
            <Icon size={14} aria-hidden className="shrink-0" />
            {expanded ? <span className="min-w-0 truncate">{current.label}</span> : <span className={`min-w-0 truncate ${compact ? "@max-[600px]:hidden" : "@max-[500px]:hidden"}`}>
              <span className="@max-[600px]:hidden">{current.label}</span>
              <span className="@min-[600px]:hidden">{current.short}</span>
            </span>}
            <ChevronDown size={13} aria-hidden className={`-mr-0.5 shrink-0 ${expanded ? "" : `@max-[500px]:hidden ${compact ? "@max-[600px]:hidden" : ""}`}`} />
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

/** Opciones menos frecuentes agrupadas; los permisos siguen usando su selector y guardas existentes. */
export function ComposerOptions({ settings, critic, onChange, planAvailable, onPlanToggle }: {
  settings: AgentSettings;
  critic: boolean;
  onChange: (next: AgentSettings) => void;
  planAvailable: boolean;
  onPlanToggle: () => void;
}) {
  const permission = MODES.find(mode => mode.id === permissionMode(settings.permissions))!;
  const plan = planAvailable && settings.plan;
  return <Popover side="top" align="left" anchored role="dialog" label="Opciones del mensaje" className="jav-run-options w-[284px]"
    trigger={open => <button type="button" aria-label="Opciones del mensaje" data-plan={plan ? "on" : "off"} data-permission={permission.id}
      data-tip={`${permission.label} · ${plan ? "Plan activado" : "Sin plan previo"}. Se aplica al próximo mensaje.`}
      className={`jav-composer-options-trigger ${open ? "bg-panel-hi text-fg" : ""}`}>
      <Settings2 size={14} aria-hidden /><span>{plan ? "Plan activo" : "Opciones"}</span>
      {permission.id !== DEFAULT_MODE && <span className="jav-options-indicator" aria-label={permission.label} />}
    </button>}>
    {() => <>
      <div className="jav-chat-menu-heading"><span>Opciones del mensaje</span><p>Configura cómo trabajará el agente.</p></div>
      <div className="jav-run-option-row"><span>Permisos</span><PermissionsPicker settings={settings} critic={critic} onChange={onChange} expanded /></div>
      <div className="jav-run-option-row"><span>Plan previo</span><PlanToggle on={settings.plan} available={planAvailable} onToggle={onPlanToggle} showState /></div>
      <p className="jav-chat-menu-footnote">{!planAvailable ? "El plan requiere un agente con permiso para editar." : "Con el plan activado, revisas y apruebas antes de que el agente edite."}</p>
    </>}
  </Popover>;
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

/** El atajo (⇧Tab, chip del tooltip vía aria-keyshortcuts) solo alterna el plan con el mensaje vacío. */
const PLAN_HINT = "Atajo con el mensaje vacío";

/**
 * Conmutador del modo plan en la fila del compositor (también Mayús+Tab con el mensaje vacío). En Solo
 * lectura y con el Crítico sigue en su sitio, deshabilitado (la fila no salta). Apagado se queda en icono si
 * falta sitio; encendido dice "Plan". Bajo 500 px siempre en icono: encendido sobre fondo de acento, con
 * aria-pressed, data-tip y el placeholder «primero verás un plan…» (el estado no depende solo del color).
 */
export function PlanToggle({ on, available, onToggle, showState = false }: { on: boolean; available: boolean; onToggle: () => void; showState?: boolean }) {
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
      className={`${PILL} ${showState ? "" : ICON_ONLY_500} ${
        !available
          ? "cursor-not-allowed opacity-50 hover:bg-transparent hover:text-muted"
          : active
            ? "bg-accent/15 text-accent-soft hover:bg-accent/25 hover:text-accent-soft focus-visible:text-accent-soft"
            : ""
      }`}
    >
      <ListChecks size={14} aria-hidden className="shrink-0" />
      <span className={showState ? "" : "@max-[500px]:hidden"}>{showState ? active ? "Activado" : "Desactivado" : "Plan"}</span>
    </button>
  );
}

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

/**
 * Entrada visible al modo de varios agentes (spec 021): antes solo estaba en el menú «+», y nadie la encontraba.
 * Con una conversación abierta empieza una nueva (el grupo siempre lanza hilos nuevos) y abre el lanzador.
 */
export function MultiEntry({ onEnter }: { onEnter: () => void }) {
  return (
    <button
      type="button"
      aria-label="Varios agentes a la vez"
      data-tip="Varios agentes a la vez: repartir el trabajo o crear variantes"
      onClick={onEnter}
      className={PILL}
    >
      <Users size={13} aria-hidden className="shrink-0" />
      <span className="whitespace-nowrap @max-[300px]:hidden">Agentes</span>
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
