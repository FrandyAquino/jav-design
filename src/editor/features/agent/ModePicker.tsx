import { ChevronDown, Minus, Plus, RefreshCw } from "lucide-react";
import { MAX_REVIEW_ROUNDS, PICKABLE_ROLES, type AgentProvider } from "../../../core/agents/chat.ts";
import { PILL } from "./AgentSettings.tsx";
import { Popover } from "../../ui/Popover.tsx";
import type { Prefs } from "./prefs.ts";
import { reviewChoices, withReviewer } from "./reviewRoute.ts";
import { reviewBadge } from "./reviewBadge.ts";
import { MODE_LABEL, ROLE_SHORT, ROLE_STYLE, roleInfo } from "./roles.ts";

export function RolePicker({ prefs, setPrefs, provider, grouped, summary }: {
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  provider: AgentProvider;
  grouped: boolean;
  summary: string;
}) {
  const role = roleInfo(prefs.role);
  const settings = prefs.settings[provider];
  const reason = prefs.role === "critic" ? "No aplica al Crítico" : settings.permissions.level === "read" ? "No aplica en solo lectura" : null;
  const review = reason ? 0 : prefs.review;
  const badge = reviewBadge(review, reason);
  const choices = !grouped && review > 0 ? reviewChoices(provider) : [];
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
            // El chip se ve siempre (#61); su texto corto o largo depende del ancho, la etiqueta accesible no.
            aria-label={`Rol: ${role.label}. ${badge ? badge.label + ". " : ""}${summary}`}
            data-tip={summary}
            className={`${PILL} jav-role-trigger`}
            data-state={open ? "open" : "closed"}
          >
            <span className={`size-2 shrink-0 rounded-full ${ROLE_STYLE[prefs.role].dot}`} />
            <span className="whitespace-nowrap text-[12px]">{ROLE_SHORT[prefs.role]}</span>
            {badge && (
              <span aria-hidden className="jav-review-badge" data-review={review}>
                <RefreshCw size={10} />
                <span className="jav-review-short">{badge.short}</span>
                <span className="jav-review-long">{badge.long}</span>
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
            <div className="jav-am-row" aria-disabled={!!reason || undefined}>
              <span className="jav-am-text">
                <span>Crítica automática</span>
                <span>
                  {reason ?? (review === 0 ? "Desactivada" : `${review} ${review === 1 ? "ronda" : "rondas"} de revisión y corrección`)}
                </span>
              </span>
              <div className="jav-am-stepper">
                <button
                  aria-label="Menos rondas de crítica"
                  disabled={!!reason || prefs.review <= 0}
                  onClick={() => setPrefs({ review: prefs.review - 1 })}
                >
                  <Minus size={12} aria-hidden />
                </button>
                <span>{review}</span>
                <button
                  aria-label="Más rondas de crítica"
                  disabled={!!reason || prefs.review >= MAX_REVIEW_ROUNDS}
                  onClick={() => setPrefs({ review: prefs.review + 1 })}
                >
                  <Plus size={12} aria-hidden />
                </button>
              </div>
            </div>
            {choices.length > 0 && (
              <div role="group" aria-label="Proveedor de la revisión">
                {choices.map(({ value, label, hint }) => (
                  <button
                    key={value}
                    role="menuitemradio"
                    aria-label={label}
                    aria-checked={(settings.criticProvider ?? "other") === value}
                    className="jav-am-item"
                    onClick={() => setPrefs({ settings: withReviewer(prefs.settings, provider, value) })}
                  >
                    <span className="jav-am-text"><span>{label}</span><span>{hint}</span></span>
                    <span aria-hidden className="jav-am-radio" />
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </Popover>
    </div>
  );
}
