import { Check, ChevronDown, Minus, Plus, RefreshCw } from "lucide-react";
import { MAX_REVIEW_ROUNDS, PICKABLE_ROLES } from "../../../core/agents/chat.ts";
import { PILL } from "./AgentSettings.tsx";
import { Popover } from "../../ui/Popover.tsx";
import { MENU_ITEM } from "./Composer.tsx";
import type { Prefs } from "./prefs.ts";
import { MODE_LABEL, ROLE_SHORT, ROLE_STYLE, roleInfo } from "./roles.ts";

export function RolePicker({ prefs, setPrefs }: { prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void }) {
  const role = roleInfo(prefs.role);
  const review = prefs.role === "critic" ? 0 : prefs.review;
  const rounds = `Crítica automática: ${review} ${review === 1 ? "ronda" : "rondas"}`;
  return (
    <div className="shrink-0">
      <Popover
        side="top"
        align="left"
        anchored
        label="Modo del agente"
        className="w-[280px] max-h-[min(440px,70vh)] overflow-y-auto"
        trigger={(open) => (
          <button
            // El chip de rondas y, bajo 360 px, el nombre del modo desaparecen de la píldora, pero no de aquí.
            aria-label={review > 0 ? `Rol: ${role.label}. ${rounds}` : `Rol: ${role.label}`}
            data-tip={review > 0 ? `Modo: ${role.label} · ${rounds}` : `Modo: ${role.label}`}
            className={`${PILL} @max-[360px]:w-8 @max-[360px]:justify-center @max-[360px]:gap-0 @max-[360px]:px-0! ${open ? "bg-panel-hi text-fg" : ""}`}
          >
            <span className={`size-2 shrink-0 rounded-full ${ROLE_STYLE[prefs.role].dot}`} />
            <span className="whitespace-nowrap @max-[600px]:hidden">{role.label}</span>
            <span className="text-[11px] font-medium whitespace-nowrap @min-[600px]:hidden @max-[360px]:hidden">{ROLE_SHORT[prefs.role]}</span>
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
            <p className="px-2.5 pt-1 pb-1 text-[11px] font-medium text-muted">Modo</p>
            {PICKABLE_ROLES.map((r) => (
              <button
                key={r.id}
                role="menuitemradio"
                aria-checked={prefs.role === r.id}
                className={MENU_ITEM}
                onClick={() => {
                  setPrefs({ role: r.id });
                  close();
                }}
              >
                <span className={`size-2 shrink-0 self-start mt-1.5 rounded-full ${ROLE_STYLE[r.id].dot}`} />
                <span className="min-w-0 flex-1">
                  <span className="block">{MODE_LABEL[r.id]?.label ?? r.label}</span>
                  <span className="block text-[11px] leading-snug text-muted">{MODE_LABEL[r.id]?.hint ?? r.description}</span>
                </span>
                {prefs.role === r.id && <Check size={14} className="shrink-0 text-accent-soft" />}
              </button>
            ))}
            <div className="mx-2 my-1 h-px bg-line" />
            <div className={`flex items-center gap-2 px-2.5 py-2 ${prefs.role === "critic" ? "opacity-40" : ""}`}>
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] text-fg">Crítica automática</span>
                <span className="block text-[11px] leading-snug text-muted">
                  {prefs.role === "critic" ? "No aplica al Crítico" : review === 0 ? "Desactivada" : `${review} ${review === 1 ? "ronda" : "rondas"} de revisión y corrección`}
                </span>
              </span>
              <div className="flex items-center rounded-full bg-field">
                <button
                  aria-label="Menos rondas de crítica"
                  disabled={prefs.role === "critic" || prefs.review <= 0}
                  onClick={() => setPrefs({ review: prefs.review - 1 })}
                  className="grid size-7 place-items-center rounded-full text-muted hover:text-fg disabled:opacity-40"
                >
                  <Minus size={12} />
                </button>
                <span className="w-4 text-center text-[12px] text-fg tabular-nums">{review}</span>
                <button
                  aria-label="Más rondas de crítica"
                  disabled={prefs.role === "critic" || prefs.review >= MAX_REVIEW_ROUNDS}
                  onClick={() => setPrefs({ review: prefs.review + 1 })}
                  className="grid size-7 place-items-center rounded-full text-muted hover:text-fg disabled:opacity-40"
                >
                  <Plus size={12} />
                </button>
              </div>
            </div>
          </>
        )}
      </Popover>
    </div>
  );
}
