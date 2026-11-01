/**
 * Menú `/` de skills sobre el compositor (spec 020 · D4, Experiencia 3). Solo pinta la vista de `slashModel.ts`:
 * el foco se queda en el área de texto (foco virtual con `aria-activedescendant`), así que el teclado lo lleva
 * quien monta el menú (`slashKeyAction`) y aquí solo hay ratón: pasar por encima marca la fila, clic elige.
 */
import { Check, Copy, WifiOff } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import type { SkillsState } from "../../state/store.ts";
import { SLASH_LOADING_DELAY, SLASH_TEXT, type SkillCatalog, type SlashOption, type SlashView } from "./slashModel.ts";

export interface SlashMenuProps {
  /** Id del `listbox`: el área de texto lo pone en `aria-controls` (ver `slashComboboxProps`). */
  id: string;
  /** `slashView(catalog, token.query)`; null mientras no hay ninguna lista conocida. */
  view: SlashView | null;
  connected: boolean;
  /** Índice en `view.options` de la fila activa (-1: ninguna). */
  active: number;
  /** Al pasar el puntero por una fila (también deshabilitadas: se leen). */
  onActiveChange: (index: number) => void;
  /** Clic en una fila que se puede elegir. */
  onPick: (option: SlashOption) => void;
}

/** Lista del store (`agent:skills`) en la forma del modelo. Memoízala por `skills` (el store la cambia entera). */
export function catalogOf(skills: SkillsState): SkillCatalog {
  return { skills: skills.list, dir: skills.dir, errors: skills.errors };
}

/** Atributos ARIA del área de texto mientras el menú existe (combobox con foco virtual). */
export function slashComboboxProps(open: boolean, listId: string, activeId: string | null) {
  return {
    role: "combobox" as const,
    "aria-autocomplete": "list" as const,
    "aria-expanded": open,
    "aria-controls": open ? listId : undefined,
    "aria-activedescendant": open && activeId ? activeId : undefined,
  };
}

const TITLE = "px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-muted";
const STATUS = "flex h-8 items-center gap-1.5 px-2.5 text-[11px] text-muted";

/** Que pulsar dentro del menú no le quite el foco al área de texto (si no, el menú se cerraría al perderlo). */
const keepFocus = (e: MouseEvent) => e.preventDefault();

/** Separa la ruta del pie («Tus skills: ~/…», «… Crea una en ~/…») para pintarla en mono. */
function splitFooter(text: string): [string, string] {
  const m = /^(.*?(?:: | en ))(\S.*)$/.exec(text);
  return m ? [m[1]!, m[2]!] : [text, ""];
}

export function SlashMenu({ id, view, connected, active, onActiveChange, onPick }: SlashMenuProps) {
  // «Cargando skills…» solo si la lista tarda más de 300 ms (evita un parpadeo).
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (view) return;
    const t = window.setTimeout(() => setLate(true), SLASH_LOADING_DELAY);
    return () => window.clearTimeout(t);
  }, [view]);

  const list = useRef<HTMLDivElement>(null);
  const activeId = view?.options[active]?.id ?? null;
  // La fila activa con flechas siempre a la vista (la lista hace scroll con muchas skills).
  useEffect(() => {
    if (!activeId) return;
    list.current?.querySelector<HTMLElement>(`#${CSS.escape(activeId)}`)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  const status = view ? "ready" : !connected ? "offline" : late ? "loading" : "wait";
  if (status === "wait") return null;

  let index = 0;
  return (
    <div
      onMouseDown={keepFocus}
      className="absolute right-0 bottom-full left-0 z-20 mb-2 flex animate-pop-in flex-col rounded-xl border border-line bg-panel p-1 shadow-lg shadow-black/40 origin-bottom-left motion-reduce:animate-none"
    >
      <div ref={list} id={id} role="listbox" aria-label={SLASH_TEXT.title} className="max-h-[min(320px,50vh)] min-w-0 overflow-y-auto">
        {status === "loading" && (
          <p role="status" className={STATUS}>
            {SLASH_TEXT.loading}
          </p>
        )}
        {status === "offline" && (
          <p role="status" className={STATUS}>
            <WifiOff size={12} aria-hidden className="shrink-0" />
            {SLASH_TEXT.offline}
          </p>
        )}
        {view?.empty && (
          <p role="status" className="px-2.5 py-2 text-[11px] leading-snug text-muted">
            {view.empty}
          </p>
        )}
        {view?.groups.map((group) => (
          <div key={group.source} role="group" aria-labelledby={`${id}-${group.source}`}>
            <p id={`${id}-${group.source}`} role="presentation" className={TITLE}>
              {group.title}
            </p>
            {group.options.map((option) => {
              const i = index++;
              const on = i === active;
              return (
                <div
                  key={option.id}
                  id={option.id}
                  role="option"
                  aria-selected={on}
                  aria-disabled={option.disabled ? true : undefined}
                  aria-description={option.disabled}
                  onMouseMove={() => !on && onActiveChange(i)}
                  onClick={() => !option.disabled && onPick(option)}
                  className={`flex h-8 min-w-0 items-center gap-2 rounded-lg px-2.5 transition-colors duration-150 motion-reduce:transition-none ${
                    option.disabled ? "cursor-not-allowed" : "cursor-default"
                  } ${on ? "bg-panel-hi" : ""}`}
                >
                  <span className={`shrink-0 font-mono text-[11.5px] text-fg ${option.disabled ? "opacity-50" : ""}`}>{option.label}</span>
                  {option.disabled ? (
                    // El motivo a opacidad completa: con `opacity-50` el rojo no llegaría a leerse.
                    <span data-tip={option.disabled} className="min-w-0 flex-1 truncate text-[11px] text-danger">
                      {option.disabled}
                    </span>
                  ) : (
                    <span data-tip={option.description || undefined} className="min-w-0 flex-1 truncate text-[11px] text-muted">
                      {option.description}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {view && <Footer text={view.footer.text} copyPath={view.footer.copyPath} />}
    </div>
  );
}

function Footer({ text, copyPath }: { text: string; copyPath: string | null }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(t);
  }, [copied]);
  const [lead, path] = splitFooter(text);
  const copy = async () => {
    if (!copyPath) return;
    try {
      await navigator.clipboard.writeText(copyPath);
      setCopied(true);
    } catch {
      // Sin permiso de portapapeles: el botón sigue igual y la ruta está a la vista para copiarla a mano.
    }
  };
  return (
    <div className="mt-1 flex min-w-0 items-center gap-2 border-t border-line px-2.5 pt-1.5 text-[11px] text-muted">
      <p data-tip={text} className="min-w-0 flex-1 truncate">
        {lead}
        {path && <span className="font-mono">{path}</span>}
      </p>
      {copyPath && (
        <button
          type="button"
          onClick={copy}
          // Tab con el menú abierto elige skill; el botón se alcanza con el puntero (la ruta ya se lee en el pie).
          tabIndex={-1}
          className="flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-muted-hi transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
        >
          {copied ? <Check size={12} aria-hidden className="text-ok" /> : <Copy size={12} aria-hidden />}
          <span>{copied ? SLASH_TEXT.copied : SLASH_TEXT.copy}</span>
        </button>
      )}
      <span role="status" className="sr-only">
        {copied ? SLASH_TEXT.copied : ""}
      </span>
    </div>
  );
}
