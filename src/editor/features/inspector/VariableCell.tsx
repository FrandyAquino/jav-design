import { pickerHex } from "../../lib/color.ts";
import { Hash, Unlink } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { isSafeColor } from "../../../core/model/safe.ts";
import type { ThemeAxis, ThemeMode, Variable } from "../../../core/model/types.ts";
import { setVariables } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { aliasSuggestions, cellEdit, cellState, type AliasSuggestion } from "./variablesModel.ts";
import { unitOf } from "./variableGroups.ts";

const NONE_WORD: Record<Variable["type"], string> = { color: "de color", number: "numérica", string: "de texto" };

/**
 * Celda de valor de una variable en un modo (`mode` null = «Sin tema»): propia, heredada, alias o alias
 * roto. Clic o Enter la edita en el sitio; con `$` ofrece un combobox de alias. Guarda al salir o con Enter,
 * Esc deshace. Los errores no se envían: el campo queda en rojo y el mensaje sale bajo la celda.
 */
export function VariableCell(props: CellProps) {
  const docId = useEditor((s) => s.docId);
  // Otro documento puede tener la misma variable: su celda es otra, sin el borrador ni el color a medias de la anterior.
  return <Cell key={`${docId}/${props.name}/${props.mode?.id ?? ""}`} {...props} />;
}

interface CellProps {
  name: string;
  variable: Variable;
  axis: ThemeAxis | null;
  mode: ThemeMode | null;
  /** `row`: campo hundido de 28 px de la lista por grupos (Pen ha4WG · «Var Value»); el foco lo marca la fila. */
  variant?: "row";
}

function Cell({ name, variable, axis, mode, variant }: CellProps) {
  const doc = useEditor((s) => s.doc);
  const docId = useEditor((s) => s.docId);
  const modeId = axis && mode ? mode.id : null;
  const state = useMemo(() => (doc ? cellState(doc, name, modeId) : null), [doc, name, modeId]);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<{ message: string; draft: string } | null>(null);
  const [listOpen, setListOpen] = useState(true);
  const [active, setActive] = useState(0);
  const touched = useRef(false);
  // Evita guardar dos veces (Enter + blur al desmontar) o guardar tras Esc.
  const settled = useRef(false);
  /** Texto con el que se abrió la edición. */
  const entered = useRef("");
  // El selector nativo emite un cambio por tick al arrastrar: se pinta al momento y se guarda uno cada 120 ms como mucho.
  const [picking, setPicking] = useState<string | null>(null);
  const pickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pickFlush = useRef<() => void>(() => {});
  useEffect(() => () => {
    if (pickTimer.current) clearTimeout(pickTimer.current);
    pickFlush.current();
  }, []);
  const button = useRef<HTMLButtonElement>(null);
  const listId = useId();

  const type = variable.type;
  const label = mode && axis ? `$${name} en «${mode.name}»` : `Valor de $${name}`;
  // Las celdas de la derecha abren sus mensajes hacia la izquierda para no salirse del panel.
  const alignRight = !!axis && !!mode && axis.modes[0]?.id !== mode.id;

  const suggestions: AliasSuggestion[] | null = useMemo(
    () => (doc && editing && draft.trim().startsWith("$") ? aliasSuggestions(doc, name, type, draft) : null),
    [doc, editing, draft, name, type],
  );
  const showList = !!suggestions && listOpen && !error;

  // La vista previa se suelta cuando llega el valor guardado (sin parpadeo al color anterior).
  const resolvedKey = String(state?.resolved ?? "");
  useEffect(() => {
    if (!pickTimer.current) setPicking(null);
  }, [resolvedKey]);

  if (!doc || !state) return null;

  const send = (patch: { variables?: Record<string, Variable | null>; themes?: Parameters<typeof setVariables>[1] }) =>
    setVariables(patch.variables ?? {}, patch.themes, docId);

  const refocus = () => requestAnimationFrame(() => button.current?.focus());

  const start = () => {
    settled.current = false;
    touched.current = false;
    entered.current = state.kind === "inherited" ? "" : variable.type === "number" && state.kind === "own" ? state.display.replace(".", ",") : state.display;
    setDraft(entered.current);
    setError(null);
    setActive(0);
    setListOpen(true);
    setEditing(true);
  };

  const finish = (focusBack: boolean) => {
    settled.current = true;
    setEditing(false);
    setError(null);
    if (focusBack) refocus();
  };

  const commit = (raw: string, focusBack: boolean, typed = true) => {
    if (settled.current) return;
    // Sin haber escrito nada no hay cambio que guardar, aunque otra ventana haya guardado otro valor entretanto.
    if (typed && raw === entered.current) return finish(focusBack);
    // Un color espera hasta 120 ms: se aplica sobre la variable de ahora, no sobre la copia de cuando se eligió.
    const now = useEditor.getState();
    const live = now.docId === docId && now.doc ? now.doc : doc;
    if (!Object.hasOwn(live.variables, name) || (modeId && !live.themes?.some((a) => a.modes.some((m) => m.id === modeId)))) return finish(focusBack);
    const result = cellEdit(live, name, modeId, raw);
    if ("error" in result) {
      setError({ message: result.error, draft: raw });
      return;
    }
    if ("patch" in result) send(result.patch);
    finish(focusBack);
  };

  const pick = (s: AliasSuggestion) => {
    setDraft(`$${s.name}`);
    commit(`$${s.name}`, true);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const count = showList ? suggestions!.length : 0;
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && count > 0) {
      e.preventDefault();
      touched.current = true;
      setActive((i) => (e.key === "ArrowDown" ? (i + 1) % count : (i - 1 + count) % count));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const choice = count > 0 ? suggestions![Math.min(active, count - 1)] : undefined;
      const exact = suggestions?.some((s) => `$${s.name}` === draft.trim());
      if (choice && (touched.current || !exact)) pick(choice);
      else commit(draft, true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (showList) setListOpen(false);
      else finish(true);
    }
  };

  const onBlur = () => {
    if (settled.current) return;
    // El error ya se mostró para este texto: el campo se queda en rojo hasta que cambie.
    if (error && error.draft === draft) return;
    commit(draft, false);
  };

  const swatchColor = picking ?? (type === "color" && state.kind !== "broken" && typeof state.resolved === "string" && isSafeColor(state.resolved) ? state.resolved : null);
  const hex6 = picking ?? pickerHex(state.resolved) ?? "#000000";

  const pickColor = (value: string) => {
    setPicking(value);
    pickFlush.current = () => {
      pickFlush.current = () => {};
      pickTimer.current = null;
      settled.current = false;
      commit(value, false, false);
    };
    if (!pickTimer.current) pickTimer.current = setTimeout(() => pickFlush.current(), 120);
  };
  const muted = state.kind === "inherited";
  const numeric = type === "number" && (state.kind === "own" || state.kind === "inherited");

  const ring = error ? "ring-2 ring-danger/60" : variant === "row" ? "" : "focus-within:outline-focus";
  const unit = numeric ? unitOf(name) : "";
  const shownValue = numeric ? state.display.replace(".", ",") : state.display;
  const side = alignRight ? "right-0" : "left-0";
  const origin = alignRight ? "origin-top-right" : "origin-top-left";

  return (
    <div className="relative min-w-0" role="group" aria-label={label}>
      <div
        data-invalid={error ? true : undefined}
        className={variant === "row" ? `jav-var-value ${ring}` : `flex h-7 min-w-0 items-center gap-1.5 rounded-md bg-field px-1.5 transition-colors duration-150 group-hover:bg-panel-hi motion-reduce:transition-none ${ring}`}
      >
        {type === "color" && state.kind !== "broken" && (
          <label
            data-tip="Cambiar color"
            className="relative size-3.5 shrink-0 cursor-pointer overflow-hidden rounded-[4px] border border-line has-[:focus-visible]:outline-focus"
            style={{ background: swatchColor ?? "transparent" }}
          >
            <input
              type="color"
              aria-label={mode && axis ? `Color de $${name} en «${mode.name}»` : `Color de $${name}`}
              className="absolute inset-0 cursor-pointer opacity-0"
              value={hex6}
              onChange={(e) => pickColor(e.target.value)}
            />
          </label>
        )}
        {editing ? (
          <>
            <input
              autoFocus
              spellCheck={false}
              value={draft}
              placeholder={state.kind === "inherited" ? "Hereda" : undefined}
              role="combobox"
              aria-label={label}
              aria-autocomplete="list"
              aria-haspopup="listbox"
              aria-expanded={showList && suggestions!.length > 0}
              aria-controls={listId}
              aria-activedescendant={showList && suggestions!.length > 0 ? `${listId}-${Math.min(active, suggestions!.length - 1)}` : undefined}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${listId}-error` : undefined}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => {
                setDraft(e.target.value);
                setError(null);
                setListOpen(true);
                setActive(0);
                touched.current = false;
              }}
              onKeyDown={onKeyDown}
              onBlur={onBlur}
              className={`min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:font-sans placeholder:text-muted ${variant === "row" ? "" : "font-mono text-[11.5px]"} ${numeric ? "text-right" : ""}`}
            />
          </>
        ) : (
          <button
            ref={button}
            type="button"
            data-variable-value=""
            data-tip={state.tip}
            onClick={start}
            className="flex h-full min-w-0 flex-1 items-center gap-1 rounded-sm text-left outline-none focus-visible:outline-focus"
          >
            {state.kind === "broken" ? (
              <>
                <Unlink size={12} className="shrink-0 text-danger" aria-hidden />
                <span className="truncate font-mono text-[11.5px] text-danger">{state.display}</span>
              </>
            ) : state.kind === "alias" ? (
              <span className="truncate font-mono text-[11.5px] text-accent-soft">→ {state.target}</span>
            ) : (
              <>
                <span className={`min-w-0 flex-1 truncate tabular-nums ${variant === "row" ? "" : "font-mono text-[11.5px]"} ${muted ? "text-muted" : "text-fg"} ${numeric ? "text-right" : ""}`}>{shownValue}</span>
                {unit && <span className="jav-var-unit shrink-0 text-[11px] text-muted">{unit}</span>}
                {muted && <span className="sr-only">, heredado</span>}
              </>
            )}
          </button>
        )}
      </div>

      {editing && error && (
        <p id={`${listId}-error`} role="alert" className={`absolute top-full z-30 mt-1 w-[220px] animate-fade-in motion-reduce:animate-none rounded-md border border-line bg-panel px-2 py-1.5 text-[11px] text-danger shadow-lg shadow-black/40 ${side}`}>
          {error.message}
        </p>
      )}

      {showList && suggestions!.length > 0 && (
        <div
          id={listId}
          role="listbox"
          aria-label="Variables para alias"
          className={`absolute top-full z-30 mt-1 w-[220px] animate-pop-in rounded-xl border border-line bg-panel p-1 shadow-2xl shadow-black/50 motion-reduce:animate-none ${origin} ${side}`}
        >
          {suggestions!.map((s, i) => (
            <div
              key={s.name}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              // mousedown no debe quitar el foco del input: la elección se hace en click.
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(s)}
              className={`flex h-7 cursor-pointer items-center gap-2 rounded-md px-2 ${i === active ? "bg-panel-hi" : ""}`}
            >
              {type === "color" && typeof s.resolved === "string" && isSafeColor(s.resolved) ? (
                <span className="size-3 shrink-0 rounded-[3px] border border-line" style={{ background: s.resolved }} aria-hidden />
              ) : (
                <Hash size={12} className="shrink-0 text-muted" aria-hidden />
              )}
              <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-fg">{s.name}</span>
              <span className="max-w-[72px] shrink-0 truncate text-[11px] text-muted">{s.resolved === undefined ? "" : String(s.resolved)}</span>
            </div>
          ))}
        </div>
      )}
      {editing && showList && suggestions!.length === 0 && (
        <div role="status" className={`absolute top-full z-30 mt-1 w-[220px] rounded-xl border border-line bg-panel px-2.5 py-2 text-[11px] text-muted shadow-2xl shadow-black/50 ${side}`}>
          Ninguna variable {NONE_WORD[type]} coincide
        </div>
      )}
    </div>
  );
}
