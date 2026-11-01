import { BadgeCheck, Star } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { PickAction } from "../../../core/agents/variants.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { Segmented } from "../../ui/fields.tsx";
import { memberAccessibleName, type GroupView } from "./groupModel.ts";
import {
  PICK_ACTION_OPTIONS,
  PICKING,
  defaultPick,
  judgeReasonLine,
  pickBlocker,
  pickButtonLabel,
  pickHelp,
  pickOptions,
  scoreLabel,
  sourceExists,
  type PickOption,
} from "./variantsModel.ts";

export interface VariantPickerProps {
  view: GroupView;
  /** Documento del grupo (null si el abierto es otro: ninguna fila se puede elegir). */
  doc: JavDocument | null;
  connected: boolean;
  /** Hilo abierto (preselección sin juicio). */
  activeThreadId: string | null;
  /** Qué hacer con las demás (recordado por quien monta la barra). */
  action: PickAction;
  onActionChange: (action: PickAction) => void;
  /** Envía `agent:pickVariant`; resuelve con `agent:picked` (cierra) y rechaza con `agent:error` (sigue abierto). */
  onPick: (groupId: string, zoneId: string, action: PickAction) => Promise<void>;
  close: () => void;
}

/**
 * Contenido del popover «Elegir variante» (spec 019 · «Selector de variante»). Se monta al abrir: la preselección
 * (recomendada > hilo abierto > primera terminada) se calcula una vez por apertura.
 */
export function VariantPicker({ view, doc, connected, activeThreadId, action, onActionChange, onPick, close }: VariantPickerProps) {
  const options = pickOptions(view, doc);
  const [selected, setSelected] = useState<string | null>(() => defaultPick(view, activeThreadId, options));
  const [pending, setPending] = useState(false);
  // `onPick` resuelve después de que el popover pueda haberse cerrado (Esc, clic fuera, otro hilo).
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const chosen = options.find((o) => o.zoneId === selected) ?? null;
  const judgement = view.variant?.judge?.judgement ?? null;
  const reason = chosen ? judgeReasonLine(judgement, chosen.name) : null;
  const help = pickHelp(action, view.variant?.sourceName ?? "", sourceExists(view, doc));
  const blocker = pending ? PICKING : (pickBlocker(view, connected) ?? (chosen ? chosen.disabled : "Elige una variante"));

  const focusIndex = Math.max(0, options.findIndex((o) => o.zoneId === selected));

  // Flechas recorren (sin marcar), Inicio/Fin a los extremos; Espacio o clic marcan.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
    const i = rows.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    const next =
      e.key === "ArrowDown" ? (i + 1) % rows.length : e.key === "ArrowUp" ? (i - 1 + rows.length) % rows.length : e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    rows[next]!.focus();
  };

  const mark = (o: PickOption) => {
    if (!o.disabled && !pending) setSelected(o.zoneId);
  };

  const confirm = async () => {
    if (blocker || !chosen) return;
    setPending(true);
    try {
      await onPick(view.id, chosen.zoneId, action);
      if (mounted.current) close();
    } catch {
      // El aviso de error lo pone quien envía; el selector sigue abierto para reintentar o elegir otra.
      if (mounted.current) setPending(false);
    }
  };

  return (
    <>
      <div className="flex flex-col gap-2 p-2">
        <div role="radiogroup" aria-label="Variante" onKeyDown={onKeyDown} className="flex flex-col gap-0.5">
          {options.map((o, i) => {
            const checked = o.zoneId === selected;
            return (
              <div
                key={o.zoneId}
                role="radio"
                aria-checked={checked}
                aria-disabled={o.disabled ? true : undefined}
                aria-label={memberAccessibleName(o)}
                data-tip={o.disabled ?? undefined}
                tabIndex={i === focusIndex ? 0 : -1}
                onClick={() => mark(o)}
                onKeyDown={(e) => {
                  if (e.key === " " || e.key === "Enter") {
                    e.preventDefault();
                    mark(o);
                  }
                }}
                className={`flex h-8 min-w-0 items-center gap-2 rounded-md px-2 text-[12px] transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${
                  o.disabled ? "cursor-not-allowed opacity-50" : "cursor-default hover:bg-field"
                } ${checked ? "bg-panel-hi" : ""}`}
              >
                <span aria-hidden className={`grid size-3.5 shrink-0 place-items-center rounded-full border ${checked ? "border-accent" : "border-muted-hi"}`}>
                  {checked && <span className="size-1.5 rounded-full bg-accent" />}
                </span>
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: o.colorVar }} />
                <span className="max-w-[80px] shrink-0 truncate font-medium text-fg">{o.name}</span>
                <span className="min-w-0 flex-1 truncate text-[11px] text-muted">{o.label}</span>
                {o.picked && <BadgeCheck size={11} aria-hidden className="shrink-0 text-accent-soft" />}
                {o.score !== undefined && <span className="shrink-0 text-[11px] text-muted-hi tabular-nums">{scoreLabel(o.score)}/10</span>}
                {o.recommended && <Star size={10} fill="currentColor" aria-hidden className="shrink-0 text-role-critic" />}
              </div>
            );
          })}
        </div>
        {reason && (
          <p data-tip={reason} className="line-clamp-2 px-0.5 text-[11px] leading-snug text-muted">
            {reason}
          </p>
        )}
        <Segmented label="Las demás" value={action} options={PICK_ACTION_OPTIONS} onChange={onActionChange} />
        <p className="px-0.5 text-[11px] leading-snug text-muted">{help}</p>
      </div>
      <div className="border-t border-line p-2">
        <button
          type="button"
          disabled={!!blocker}
          data-tip={blocker ?? (chosen ? chosen.zoneName : undefined)}
          onClick={confirm}
          className="flex h-8 w-full min-w-0 items-center justify-center rounded-md bg-accent px-3 text-[12px] font-medium text-white transition-colors duration-150 hover:bg-accent-hi disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-accent motion-reduce:transition-none"
        >
          <span className="truncate">{pending ? PICKING : chosen ? pickButtonLabel(chosen.zoneName) : "Usar esta variante"}</span>
        </button>
      </div>
    </>
  );
}
