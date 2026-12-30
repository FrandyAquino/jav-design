import { Check, Eye, ImagePlus, ListChecks, LockOpen, Minus, PencilLine, Plus, type LucideIcon } from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";
import type { AgentSettings } from "../../../core/agents/settings.ts";
import { MAX_REVIEW_ROUNDS, ROLES, type AgentProvider, type ChatThread } from "../../../core/agents/chat.ts";
import { canUseAssets, permissionMode, toggleAssets, withMode, type PermissionMode } from "./modes.ts";
import { decidePlan } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { planReviewRoute } from "./savedReview.ts";
import { reviewChoices, withReviewer } from "./reviewRoute.ts";
import type { Prefs } from "./prefs.ts";
export { ModelPicker } from "./ModelPicker.tsx";

const EXPORTS_DIR = "~/.jav-design/exports";

/** Los tres modos con nombre (como Codex o Claude Code). `chip`: lo que dice el chip del compositor si no es el de serie. */
export const MODES: { id: PermissionMode; label: string; hint: string; chip: string; title?: string; icon: LucideIcon }[] = [
  { id: "read", label: "Solo lectura", hint: "Mira el documento y hace capturas", chip: "Solo lectura", icon: Eye },
  { id: "edit", label: "Editar", hint: "Diseña en el documento activo", chip: "Editar", icon: PencilLine },
  {
    id: "full",
    label: "Acceso completo",
    hint: "Además crea y abre documentos, y exporta archivos",
    chip: "Acceso completo",
    title: `Acceso completo: además crea y abre documentos, y exporta archivos a ${EXPORTS_DIR}`,
    icon: LockOpen,
  },
];

export const modeOf = (settings: AgentSettings) => MODES.find((m) => m.id === permissionMode(settings.permissions))!;

/** Grupo de opciones: flechas, Inicio y Fin mueven el foco y eligen, como cualquier grupo de radio. */
function radioKeys(event: KeyboardEvent<HTMLElement>) {
  if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
  const at = items.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  event.preventDefault();
  event.stopPropagation();
  const back = event.key === "ArrowUp" || event.key === "ArrowLeft";
  const next = items[event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (at + (back ? -1 : 1) + items.length) % items.length]!;
  next.focus();
  next.click();
}

/** Permisos dentro del popover del modelo: tres opciones y la casilla de imágenes. No cierra el popover. */
export function PermissionsSection({ settings, critic, onChange }: { settings: AgentSettings; critic: boolean; onChange: (next: AgentSettings) => void }) {
  const mode = permissionMode(settings.permissions);
  return (
    <div role="group" aria-label="Permisos del agente" className="jav-am-section">
      <div className="jav-am-divider" role="separator" />
      <p className="jav-am-group">Permisos{critic ? " · el Crítico siempre solo mira" : ""}</p>
      <div role="radiogroup" aria-label="Qué puede cambiar el agente" onKeyDown={radioKeys}>
      {MODES.map((m) => {
        const checked = m.id === mode;
        return (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked || (m === MODES[0] && !MODES.some((other) => other.id === mode)) ? 0 : -1}
            data-tip={m.title}
            data-top
            data-current={checked || undefined}
            className="jav-am-item"
            onClick={() => onChange(withMode(settings, m.id))}
          >
            <m.icon size={14} aria-hidden className="jav-am-icon mt-px" data-tone={m.id === "full" ? "amber" : undefined} />
            <span className="jav-am-text">
              <span>{m.label}</span>
              <span>{m.hint}</span>
            </span>
            <span className="jav-am-check mt-px">{checked && <Check size={14} aria-hidden />}</span>
          </button>
        );
      })}
      </div>
      <AssetsPermissionRow settings={settings} onChange={onChange} />
    </div>
  );
}

const ASSETS_READ_ONLY = "En Solo lectura el agente no genera imágenes ni busca fotos";

/** Spec 034 · D12: casilla bajo los tres modos. En Solo lectura sigue en su sitio, desactivada con el motivo. */
function AssetsPermissionRow({ settings, onChange }: { settings: AgentSettings; onChange: (next: AgentSettings) => void }) {
  const available = canUseAssets(settings);
  const checked = available && settings.permissions.assets === true;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-disabled={available ? undefined : "true"}
      data-tip={available ? "Genera imágenes y busca fotos con tus proveedores; su texto sale hacia ellos." : ASSETS_READ_ONLY}
      className="jav-am-item"
      onClick={() => available && onChange(toggleAssets(settings))}
    >
      <ImagePlus size={14} aria-hidden className="jav-am-icon" />
      <span className="jav-am-text"><span>Imágenes con IA y fotos</span></span>
      <span aria-hidden className="jav-am-switch" />
    </button>
  );
}

/**
 * Revisión automática (opcional, apagada de serie): rondas 0…N y con qué proveedor. Nunca se enciende sola.
 * `reason`: por qué no aplica (Solo revisar, Solo lectura).
 */
export function ReviewSection({ prefs, setPrefs, provider, grouped, reason }: {
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  provider: AgentProvider;
  grouped: boolean;
  reason: string | null;
}) {
  const review = reason ? 0 : prefs.review;
  const choices = !grouped && review > 0 ? reviewChoices(provider) : [];
  const settings = prefs.settings[provider];
  return (
    <div role="group" aria-label="Revisión automática" className="jav-am-section">
      <div className="jav-am-divider" role="separator" />
      <div className="jav-am-row" aria-disabled={!!reason || undefined}>
        <span className="jav-am-text">
          <span>Revisión automática</span>
          <span>{reason ?? (review === 0 ? "Apagada: el Crítico no revisa" : `El Crítico revisa y se corrige ${review === 1 ? "1 vez" : `${review} veces`}`)}</span>
        </span>
        <div className="jav-am-stepper">
          <button type="button" aria-label="Menos rondas de revisión" disabled={!!reason || prefs.review <= 0} onClick={() => setPrefs({ review: prefs.review - 1 })}>
            <Minus size={12} aria-hidden />
          </button>
          <span aria-live="polite">{review}</span>
          <button type="button" aria-label="Más rondas de revisión" disabled={!!reason || prefs.review >= MAX_REVIEW_ROUNDS} onClick={() => setPrefs({ review: prefs.review + 1 })}>
            <Plus size={12} aria-hidden />
          </button>
        </div>
      </div>
      {choices.length > 0 && <div role="radiogroup" aria-label="Quién revisa" onKeyDown={radioKeys}>{choices.map(({ value, label, hint }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-label={label}
          aria-checked={(settings.criticProvider ?? "other") === value}
          tabIndex={(settings.criticProvider ?? "other") === value ? 0 : -1}
          className="jav-am-item"
          onClick={() => setPrefs({ settings: withReviewer(prefs.settings, provider, value) })}
        >
          <span className="jav-am-text"><span>{label}</span><span>{hint}</span></span>
          <span aria-hidden className="jav-am-radio" />
        </button>
      ))}</div>}
    </div>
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
    <div role="group" aria-label="Plan pendiente de aprobación" className="jav-plan-card">
      <p className="flex items-center gap-1.5 text-[13px] font-semibold text-fg">
        <ListChecks size={14} aria-hidden className="text-accent-soft" />
        Plan de {role}
      </p>
      <p className="text-[12px] leading-snug text-muted">
        {route.available
          ? `Todavía no ha cambiado nada. Apruébalo para que lo ejecute${plan.rounds > 0 ? ` (con ${plan.rounds} ${plan.rounds === 1 ? "ronda" : "rondas"} de revisión)` : ""}.`
          : "No se puede ejecutar este plan con los ajustes guardados."}
      </p>
      <p id={routeId} className="sr-only">Al aprobar · {route.summary}</p>
      <textarea
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Comentario para el agente (opcional)"
        aria-label="Comentario para el agente"
        className="block w-full resize-none rounded-lg bg-field px-2.5 py-2 text-[13px] text-fg outline-none placeholder:text-muted focus-visible:outline-focus"
      />
      <div className="flex gap-1.5">
        <button
          type="button"
          aria-describedby={routeId}
          disabled={!route.available}
          onClick={() => decidePlan(thread.id, true, note)}
          className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg bg-fg text-[12px] font-medium text-canvas transition-[opacity,transform] duration-100 hover:opacity-85 active:scale-[0.98] disabled:opacity-40 motion-reduce:transition-none"
        >
          <Check size={14} aria-hidden />
          Aprobar y ejecutar
        </button>
        <button
          type="button"
          onClick={() => decidePlan(thread.id, false)}
          className="h-8 rounded-lg px-3 text-[12px] text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
        >
          Descartar
        </button>
      </div>
    </div>
  );
}
