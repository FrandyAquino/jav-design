import { Check, ChevronDown, Eye, ImagePlus, ListChecks, LockOpen, PencilLine, ShieldCheck, SlidersHorizontal, type LucideIcon } from "lucide-react";
import { useId, useState } from "react";
import type { AgentSettings } from "../../../core/agents/settings.ts";
import { ROLES, type ChatThread } from "../../../core/agents/chat.ts";
import { canUseAssets, DEFAULT_MODE, permissionMode, toggleAssets, withMode, type PermissionMode } from "./modes.ts";
import { decidePlan } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { planReviewRoute } from "./savedReview.ts";
import { Popover } from "../../ui/Popover.tsx";
export { ModelPicker } from "./ModelPicker.tsx";

export const PILL =
  "flex h-8 max-w-full min-w-0 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[12px] text-muted transition-colors duration-(--jav-motion-feedback) motion-reduce:transition-none hover:bg-panel-hi hover:text-fg focus-visible:text-fg focus-visible:outline-offset-0 @max-[500px]:gap-1 @max-[500px]:px-2";
/** Píldora reducida a su icono (32 × 32) por debajo de 600 o 500 px. Clases literales para que Tailwind las genere. */
const ICON_ONLY_600 = "@max-[600px]:w-8 @max-[600px]:justify-center @max-[600px]:gap-0 @max-[600px]:px-0!";
const ICON_ONLY_500 = "@max-[500px]:w-8 @max-[500px]:justify-center @max-[500px]:gap-0 @max-[500px]:px-0!";
const PILL_OPEN = "bg-panel-hi text-fg";

const EXPORTS_DIR = "~/.jav-design/exports";

/** `row`: lo que dice la fila «Permisos» de Opciones (Pen · «Item Sub»), una línea. */
const MODES: { id: PermissionMode; label: string; short: string; hint: string; row: string; title?: string; icon: LucideIcon }[] = [
  { id: "read", label: "Solo lectura", short: "Solo lectura", hint: "Mira el documento y hace capturas", row: "Solo mira el documento", icon: Eye },
  { id: "edit", label: "Editar", short: "Editar", hint: "Diseña en el documento activo", row: "Puede editar el documento", icon: PencilLine },
  {
    id: "full",
    label: "Acceso completo",
    short: "Completo",
    hint: "Además crea y abre documentos, y exporta archivos",
    row: "Edita, crea documentos y exporta",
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
        className="jav-agent-menu w-[280px]"
        trigger={(open) => (
          <button
            aria-label={`Permisos: ${current.label}`}
            data-tip={`Permisos: ${current.label}. ${critic ? "El Crítico siempre solo mira; se aplican a los diseñadores" : "Se aplican al enviar el próximo mensaje"}`}
            data-state={open ? "open" : "closed"}
            className={expanded ? "jav-permissions-expanded flex items-center" : `${PILL} ${compact ? ICON_ONLY_600 : ICON_ONLY_500} ${open ? PILL_OPEN : ""} ${tone}`}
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
            <p className="jav-am-group">Permisos</p>
            {MODES.map((m) => {
              const checked = m.id === mode;
              return (
                <button
                  key={m.id}
                  role="menuitemradio"
                  aria-checked={checked}
                  data-tip={m.title}
                  data-top
                  data-current={checked || undefined}
                  className="jav-am-item"
                  onClick={() => {
                    onChange(withMode(settings, m.id));
                    close();
                  }}
                >
                  <m.icon size={14} aria-hidden className="jav-am-icon mt-px" />
                  <span className="jav-am-text">
                    <span>{m.label}</span>
                    <span>{m.hint}</span>
                  </span>
                  <span className="jav-am-check mt-px">{checked && <Check size={14} aria-hidden />}</span>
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
  return <Popover side="top" align="left" anchored role="dialog" label="Opciones del mensaje" className="jav-agent-menu jav-run-options w-[292px]"
    trigger={open => <button type="button" aria-label="Opciones del mensaje" data-plan={plan ? "on" : "off"} data-permission={permission.id}
      data-tip={`${permission.label} · ${plan ? "Plan activado" : "Sin plan previo"}. Se aplica al próximo mensaje.`}
      data-state={open ? "open" : "closed"} className="jav-composer-options-trigger">
      <SlidersHorizontal size={12} aria-hidden /><span>{plan ? <>Plan<span className="jav-plan-long"> activo</span></> : "Opciones"}</span>
      {permission.id !== DEFAULT_MODE && <span className="jav-options-indicator" aria-label={permission.label} />}
    </button>}>
    {() => <>
      <div className="jav-am-head"><span>Opciones del mensaje</span><p>Configura cómo trabajará el agente.</p></div>
      {/* Pen · «Item Permisos» / «Item Plan previo»: icono, texto con estado y control a la derecha. */}
      <div className="jav-run-option-row">
        <ShieldCheck size={14} aria-hidden className="jav-am-icon mt-px" />
        <span className="jav-am-text"><span>Permisos</span><span>{permission.row}</span></span>
        <PermissionsPicker settings={settings} critic={critic} onChange={onChange} expanded />
      </div>
      <div className="jav-run-option-row">
        <ListChecks size={14} aria-hidden className="jav-am-icon mt-px" />
        <span className="jav-am-text"><span>Plan previo</span><span>{plan ? "Activado" : "Desactivado"}</span></span>
        <PlanToggle on={settings.plan} available={planAvailable} onToggle={onPlanToggle} showState />
      </div>
      <div className="jav-am-divider" role="separator" />
      <p className="jav-am-note">{!planAvailable ? "El plan requiere un agente con permiso para editar." : "Con el plan activado, revisas y apruebas los pasos antes de que el agente edite."}</p>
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
    <>
      <div className="jav-am-divider" role="separator" />
      <button
        role="menuitemcheckbox"
        aria-checked={checked}
        aria-disabled={available ? undefined : "true"}
        data-tip={available ? undefined : ASSETS_READ_ONLY}
        data-top
        className="jav-am-item"
        onClick={() => available && onChange(toggleAssets(settings))}
      >
        <ImagePlus size={14} aria-hidden className="jav-am-icon mt-px" />
        <span className="jav-am-text">
          <span>{ASSETS_LABEL}</span>
          <span>{ASSETS_HINT}</span>
        </span>
        <span aria-hidden className="jav-am-switch" />
      </button>
    </>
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
  // En «Opciones del mensaje» el estado ya se lee en la fila: aquí solo el interruptor (Pen · «Toggle»).
  if (showState) {
    return (
      <button
        type="button"
        aria-pressed={active}
        aria-disabled={!available || undefined}
        aria-keyshortcuts={available ? "Shift+Tab" : undefined}
        aria-label="Modo plan"
        data-tip={!available ? "El plan solo sirve cuando el agente puede cambiar cosas" : `${active ? "Desactivar" : "Activar"} el plan previo. ${PLAN_HINT}`}
        onClick={() => available && onToggle()}
        className="jav-plan-switch"
      >
        <span aria-hidden className="jav-am-switch" />
      </button>
    );
  }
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

/** Tarjeta del plan propuesto: aprobar (con comentario opcional) o descartar. */
export function PlanCard({ thread }: { thread: ChatThread }) {
  const [note, setNote] = useState("");
  const providers = useEditor(s => s.providers);
  const routeId = useId();
  const plan = thread.pendingPlan;
  const route = planReviewRoute(thread, providers);
  if (!plan || !route || thread.status === "running") return null;
  const role = ROLES.find((r) => r.id === plan.role)?.label ?? "El agente";
  return (
    <div role="group" aria-label="Plan pendiente de aprobación" className="mt-1 rounded-xl border border-accent/40 bg-accent/10 p-3 animate-fade-in motion-reduce:animate-none">
      <p className="flex items-center gap-1.5 text-[12px] font-semibold text-fg">
        <ListChecks size={14} className="text-accent-soft" />
        Plan de {role}
      </p>
      <p className="mt-0.5 text-[11px] leading-snug text-muted">
        {route.available
          ? `Todavía no ha cambiado nada. Apruébalo para que lo ejecute${plan.rounds > 0 ? ` (con ${plan.rounds} ${plan.rounds === 1 ? "ronda" : "rondas"} de crítica)` : ""}.`
          : "No se puede ejecutar este plan con los ajustes guardados."}
      </p>
      <p id={routeId} className="mt-1 text-[12px] text-fg [overflow-wrap:anywhere]">
        Al aprobar · {route.summary}
      </p>
      <textarea
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Comentario para el agente (opcional)"
        aria-label="Comentario para el agente"
        className="mt-2 block w-full resize-none rounded-lg bg-field px-2.5 py-2 text-[12px] text-fg outline-none placeholder:text-muted focus-visible:outline-focus"
      />
      <div className="mt-2 flex gap-1.5">
        <button
          aria-describedby={routeId}
          disabled={!route.available}
          onClick={() => decidePlan(thread.id, true, note)}
          className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg bg-accent text-[12px] font-medium text-white transition-[background-color,transform] duration-100 hover:bg-accent-hi active:scale-[0.97] disabled:opacity-50 motion-reduce:transition-none"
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
