import { Check, ListChecks, Lock, ShieldAlert, SlidersHorizontal } from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  CAPABILITIES,
  defaultSettings,
  parseSettings,
  type AgentSettings,
  type PermissionLevel,
  type ProviderCapabilities,
} from "../../core/agentSettings.ts";
import { ROLES, type AgentProvider, type ChatThread } from "../../core/chat.ts";
import { decidePlan } from "../lib/net.ts";
import { useEditor } from "../lib/store.ts";
import { Popover } from "./Popover.tsx";

/** Capacidades del proveedor: las del servidor si ya llegaron; si no, el catálogo compartido. */
export function useCapabilities(provider: AgentProvider): ProviderCapabilities {
  return useEditor((s) => s.capabilities?.[provider]) ?? CAPABILITIES[provider];
}

/** Ajustes guardados (localStorage) normalizados; si no son válidos, los de por defecto. */
export function normalizeSettings(provider: AgentProvider, raw: unknown, legacyModel?: string): AgentSettings {
  try {
    return parseSettings(provider, raw, legacyModel);
  } catch {
    return defaultSettings(provider);
  }
}

const LEVELS: { id: PermissionLevel; label: string; hint: string }[] = [
  { id: "read", label: "Solo mirar", hint: "Lee, mide y hace capturas; no cambia nada" },
  { id: "design", label: "Editar este documento", hint: "Diseña y ajusta variables en el documento activo" },
  { id: "documents", label: "Editar y crear documentos", hint: "Además puede crear y abrir otros documentos" },
];

/** Resumen corto para la píldora del modelo: "Opus 5.5 · Alto". */
export function settingsSummary(caps: ProviderCapabilities, settings: AgentSettings): string {
  const model = caps.models.find((m) => m.id === settings.model)?.label ?? "Modelo";
  const effort = settings.effort ? caps.efforts.find((e) => e.id === settings.effort)?.label : null;
  return effort ? `${model} · ${effort}` : model;
}

const SECTION_TITLE = "px-1 pb-1.5 text-[11px] font-medium text-muted";

/**
 * Panel de ajustes del agente (diálogo anclado al compositor): esfuerzo, planificar primero,
 * permisos y presupuesto. Se aplican al enviar el siguiente mensaje.
 */
export function SettingsButton({
  provider,
  settings,
  onChange,
}: {
  provider: AgentProvider;
  settings: AgentSettings;
  onChange: (next: AgentSettings) => void;
}) {
  const caps = useCapabilities(provider);
  const custom = settings.effort !== null || settings.plan || settings.permissions.level !== "design" || settings.permissions.export || settings.permissions.remoteImages || settings.budgetUsd !== null;
  const set = (patch: Partial<AgentSettings>) => onChange({ ...settings, ...patch });
  const setPerm = (patch: Partial<AgentSettings["permissions"]>) => onChange({ ...settings, permissions: { ...settings.permissions, ...patch } });

  return (
    <Popover
      side="top"
      align="right"
      anchored
      role="dialog"
      label="Ajustes del agente"
      className="w-[300px] max-h-[min(520px,75vh)] overflow-y-auto"
      trigger={(open) => (
        <button
          aria-label="Ajustes del agente: esfuerzo, plan y permisos"
          title="Esfuerzo, planificar primero y permisos"
          className={`relative grid size-8 shrink-0 place-items-center rounded-full text-muted transition-colors duration-150 motion-reduce:transition-none hover:bg-panel-hi hover:text-fg ${open ? "bg-panel-hi text-fg" : ""}`}
        >
          {settings.permissions.level === "read" ? <Lock size={15} /> : <SlidersHorizontal size={15} />}
          {custom && <span aria-hidden className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-accent-soft" />}
        </button>
      )}
    >
      {() => (
        <div className="flex flex-col gap-3 p-1">
          <Section title="Esfuerzo">
            <div role="radiogroup" aria-label="Esfuerzo" className="flex flex-wrap gap-1">
              {[{ id: null, label: "Auto" }, ...caps.efforts].map((e) => (
                <Chip key={e.id ?? "auto"} checked={settings.effort === e.id} onClick={() => set({ effort: e.id })}>
                  {e.label}
                </Chip>
              ))}
            </div>
            <p className="px-1 pt-1.5 text-[11px] leading-snug text-muted">Más esfuerzo da mejores resultados, pero tarda más y gasta más.</p>
          </Section>

          <Section title="Cómo trabaja">
            <Toggle
              checked={settings.plan}
              onChange={(plan) => set({ plan })}
              icon={<ListChecks size={14} />}
              label="Planificar primero"
              hint="Propone un plan sin tocar nada; lo ejecuta cuando lo apruebas"
              disabled={settings.permissions.level === "read"}
            />
          </Section>

          <Section title="Permisos">
            <div role="radiogroup" aria-label="Nivel de permisos" className="flex flex-col gap-0.5">
              {LEVELS.map((l) => (
                <button
                  key={l.id}
                  role="radio"
                  aria-checked={settings.permissions.level === l.id}
                  onClick={() => setPerm({ level: l.id })}
                  className={`flex items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors duration-150 motion-reduce:transition-none ${settings.permissions.level === l.id ? "bg-panel-hi" : "hover:bg-field"}`}
                >
                  <span className={`mt-[3px] grid size-3.5 shrink-0 place-items-center rounded-full border ${settings.permissions.level === l.id ? "border-accent-soft" : "border-muted"}`}>
                    {settings.permissions.level === l.id && <span className="size-1.5 rounded-full bg-accent-soft" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[12px] text-fg">{l.label}</span>
                    <span className="block text-[11px] leading-snug text-muted">{l.hint}</span>
                  </span>
                </button>
              ))}
            </div>
            <div className="mt-1.5 flex flex-col gap-0.5">
              <Toggle
                checked={settings.permissions.export}
                onChange={(v) => setPerm({ export: v })}
                label="Exportar a disco"
                hint="Solo dentro de ~/.jav-design/exports"
                disabled={settings.permissions.level === "read"}
              />
              <Toggle
                checked={settings.permissions.remoteImages}
                onChange={(v) => setPerm({ remoteImages: v })}
                icon={<ShieldAlert size={14} />}
                label="Imágenes remotas"
                hint="Permite URLs externas: un documento malicioso podría usarlas para sacar datos"
                warn
                disabled={settings.permissions.level === "read"}
              />
            </div>
          </Section>

          {caps.supportsBudget && (
            <Section title="Presupuesto por turno">
              <label className="flex h-8 items-center gap-2 rounded-lg bg-field px-2.5 focus-within:ring-2 focus-within:ring-accent/60">
                <span className="text-[12px] text-muted">USD</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0.05}
                  max={100}
                  step={0.5}
                  placeholder="Sin límite"
                  aria-label="Presupuesto máximo por turno en dólares"
                  value={settings.budgetUsd ?? ""}
                  onChange={(e) => {
                    const n = Number.parseFloat(e.target.value);
                    set({ budgetUsd: Number.isFinite(n) && n >= 0.05 ? Math.min(n, 100) : null });
                  }}
                  className="min-w-0 flex-1 bg-transparent text-[12px] text-fg tabular-nums outline-none placeholder:text-muted"
                />
              </label>
            </Section>
          )}

          <p className="px-1 text-[11px] leading-snug text-muted">Se aplican al enviar el próximo mensaje. Los permisos quitan herramientas al agente: no son solo instrucciones.</p>
        </div>
      )}
    </Popover>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className={SECTION_TITLE}>{title}</h3>
      {children}
    </section>
  );
}

function Chip({ checked, onClick, children }: { checked: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      role="radio"
      aria-checked={checked}
      onClick={onClick}
      className={`h-7 rounded-full px-2.5 text-[12px] transition-colors duration-150 motion-reduce:transition-none ${checked ? "bg-accent text-white" : "bg-field text-muted hover:bg-panel-hi hover:text-fg"}`}
    >
      {children}
    </button>
  );
}

function Toggle({
  checked,
  onChange,
  label,
  hint,
  icon,
  warn = false,
  disabled = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint: string;
  icon?: ReactNode;
  warn?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      title={disabled ? "No aplica con «Solo mirar»" : undefined}
      onClick={() => onChange(!checked)}
      className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors duration-150 hover:bg-field disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent motion-reduce:transition-none"
    >
      {icon && <span className={`mt-px shrink-0 ${warn && checked ? "text-danger" : "text-muted"}`}>{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block text-[12px] text-fg">{label}</span>
        <span className={`block text-[11px] leading-snug ${warn && checked ? "text-danger" : "text-muted"}`}>{hint}</span>
      </span>
      <span className={`mt-0.5 flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors duration-150 motion-reduce:transition-none ${checked ? (warn ? "bg-danger" : "bg-accent") : "bg-panel-hi"}`}>
        <span className={`size-3 rounded-full bg-white transition-transform duration-150 motion-reduce:transition-none ${checked ? "translate-x-3" : ""}`} />
      </span>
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
      <p className="mt-0.5 text-[11px] leading-snug text-muted">Todavía no ha cambiado nada. Apruébalo para que lo ejecute{plan.rounds > 0 ? ` (con ${plan.rounds} ${plan.rounds === 1 ? "ronda" : "rondas"} de crítica)` : ""}.</p>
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
          className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg bg-accent text-[12px] font-medium text-white transition-[opacity,transform] duration-100 hover:opacity-90 active:scale-[0.97] motion-reduce:transition-none"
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
