import { ChevronDown, Minus, Plus, RefreshCw } from "lucide-react";
import { MAX_REVIEW_ROUNDS, PICKABLE_ROLES } from "../../../core/agents/chat.ts";
import { PILL } from "./AgentSettings.tsx";
import { Popover } from "../../ui/Popover.tsx";
import type { Prefs } from "./prefs.ts";
import { MODE_LABEL, ROLE_SHORT, ROLE_STYLE, roleInfo } from "./roles.ts";

export function RolePicker({ prefs, setPrefs }: { prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void }) {
  const role = roleInfo(prefs.role);
  const review = prefs.role === "critic" ? 0 : prefs.review;
  const rounds = `Crítica automática: ${review} ${review === 1 ? "ronda" : "rondas"}`;
  // Ausente = la otra familia (el servidor cae al mismo proveedor si no está instalada).
  const crossCritic = prefs.settings[prefs.provider]?.criticProvider !== "same";
  return (
    <div className="shrink-0">
      <Popover
        side="top"
        align="left"
        anchored
        label="Modo del agente"
        className="jav-agent-menu jav-role-menu w-[290px] max-h-[min(440px,70vh)] overflow-y-auto"
        trigger={(open) => (
          <button
            // El chip de rondas y, bajo 360 px, el nombre del modo desaparecen de la píldora, pero no de aquí.
            aria-label={review > 0 ? `Rol: ${role.label}. ${rounds}` : `Rol: ${role.label}`}
            data-tip={review > 0 ? `Modo: ${role.label} · ${rounds}` : `Modo: ${role.label}`}
            className={`${PILL} jav-role-trigger`}
            data-state={open ? "open" : "closed"}
          >
            <span className={`size-2 shrink-0 rounded-full ${ROLE_STYLE[prefs.role].dot}`} />
            <span className="whitespace-nowrap text-[12px]">{ROLE_SHORT[prefs.role]}</span>
            {review > 0 && (
              <span aria-hidden className="flex shrink-0 items-center gap-0.5 rounded-full bg-panel-hi px-1.5 py-px text-[11px] font-medium text-muted-hi tabular-nums @max-[540px]:hidden">
                <RefreshCw size={10} />
                {review}
              </span>
            )}
            <ChevronDown size={13} aria-hidden className="-mr-0.5 shrink-0 @max-[500px]:hidden" />
          </button>
        )}
      >
        {(close) => (
          <>
            <div className="jav-am-head"><span>Modo de trabajo</span><p>Diseñar o revisar el documento.</p></div>
            {/* Pen · «Mode Cards»: el modo elegido en relieve con borde de acento y radio relleno. */}
            <div role="group" aria-label="Modo" className="jav-mode-cards">
              {PICKABLE_ROLES.map((r) => (
                <button
                  key={r.id}
                  role="menuitemradio"
                  aria-checked={prefs.role === r.id}
                  className="jav-mode-card"
                  onClick={() => {
                    setPrefs({ role: r.id });
                    close();
                  }}
                >
                  <span aria-hidden className="jav-mode-card-dot" style={{ ["--dot" as string]: r.id === "critic" ? "var(--shell-amber)" : "var(--shell-violet)" }} />
                  <span className="jav-am-text">
                    <span>{MODE_LABEL[r.id]?.label ?? r.label}</span>
                    <span>{MODE_LABEL[r.id]?.hint ?? r.description}</span>
                  </span>
                  <span aria-hidden className="jav-am-radio" />
                </button>
              ))}
            </div>
            <div className="jav-am-divider" role="separator" />
            <div className="jav-am-row" aria-disabled={prefs.role === "critic" || undefined}>
              <span className="jav-am-text">
                <span>Crítica automática</span>
                <span>
                  {prefs.role === "critic" ? "No aplica al Crítico" : review === 0 ? "Desactivada" : `${review} ${review === 1 ? "ronda" : "rondas"} de revisión y corrección`}
                </span>
              </span>
              <div className="jav-am-stepper">
                <button
                  aria-label="Menos rondas de crítica"
                  disabled={prefs.role === "critic" || prefs.review <= 0}
                  onClick={() => setPrefs({ review: prefs.review - 1 })}
                >
                  <Minus size={12} aria-hidden />
                </button>
                <span>{review}</span>
                <button
                  aria-label="Más rondas de crítica"
                  disabled={prefs.role === "critic" || prefs.review >= MAX_REVIEW_ROUNDS}
                  onClick={() => setPrefs({ review: prefs.review + 1 })}
                >
                  <Plus size={12} aria-hidden />
                </button>
              </div>
            </div>
            {prefs.provider !== "api" && prefs.role !== "critic" && review > 0 && (
              <button
                role="menuitemcheckbox"
                aria-checked={crossCritic}
                data-tip="Un juez tiende a favorecer a su propia familia de modelos. Sin el otro agente instalado, revisa el mismo."
                className="jav-am-item"
                data-top
                onClick={() => setPrefs({ settings: { ...prefs.settings, [prefs.provider]: { ...prefs.settings[prefs.provider], criticProvider: crossCritic ? "same" : "other" } } })}
              >
                <span className="jav-am-text">
                  <span>Crítico de la otra familia</span>
                  <span>{prefs.provider === "claude" ? "Codex revisa a Claude" : "Claude revisa a Codex"}</span>
                </span>
                <span aria-hidden className="jav-am-switch" />
              </button>
            )}
          </>
        )}
      </Popover>
    </div>
  );
}
