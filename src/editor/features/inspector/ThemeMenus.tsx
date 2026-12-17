import { Check, Layers2, MoreHorizontal } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { MAX_MODES, type VariablesPatch } from "../../../core/model/themes.ts";
import type { ThemeAxis, ThemeMode, Variable } from "../../../core/model/types.ts";
import { setVariables } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { Popover } from "../../ui/Popover.tsx";
import {
  addModePatch,
  changeAxisPatch,
  checkThemeName,
  deleteAxisPatch,
  deleteModePatch,
  makeDefaultModePatch,
  renameAxisPatch,
  renameModePatch,
} from "./variablesModel.ts";

const send = (patch: VariablesPatch) => setVariables(patch.variables ?? {}, patch.themes);

const itemClass =
  "flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] text-fg outline-none transition-colors duration-150 hover:bg-panel-hi focus-visible:bg-panel-hi motion-reduce:transition-none aria-disabled:cursor-not-allowed aria-disabled:text-muted aria-disabled:hover:bg-transparent";

function MenuItem({
  children,
  onSelect,
  disabledTip,
  tip,
  danger = false,
  checked,
}: {
  children: ReactNode;
  onSelect: () => void;
  /** Con valor, el elemento queda `aria-disabled` y este es su motivo. */
  disabledTip?: string;
  tip?: string;
  danger?: boolean;
  checked?: boolean;
}) {
  const disabled = disabledTip !== undefined;
  return (
    <button
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      data-tip={disabled ? disabledTip : tip}
      onClick={() => !disabled && onSelect()}
      className={`${itemClass} ${danger && !disabled ? "text-danger" : ""}`}
    >
      {children}
    </button>
  );
}

/** Diálogo pequeño para renombrar. Enter guarda, Esc cancela, clic fuera cancela. Errores bajo el campo. */
function RenameDialog({
  label,
  initial,
  check,
  onSave,
  onClose,
  align,
}: {
  label: string;
  initial: string;
  check: (raw: string) => { name: string } | { error: string };
  onSave: (name: string) => void;
  onClose: () => void;
  align: "left" | "right";
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
    const onDown = (e: PointerEvent) => !root.current?.contains(e.target as Node) && close(false);
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, []);

  function close(focusBack: boolean) {
    if (done.current) return;
    done.current = true;
    onClose();
    if (focusBack) {
      const host = root.current?.parentElement;
      requestAnimationFrame(() => host?.querySelector<HTMLElement>("button[aria-haspopup]")?.focus());
    }
  }

  const save = () => {
    const result = check(value);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    if (result.name !== initial) onSave(result.name);
    close(true);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      save();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    }
  };

  return (
    <div
      ref={root}
      role="dialog"
      aria-label={label}
      className={`absolute top-full z-50 mt-1.5 w-[220px] animate-pop-in rounded-xl border border-line bg-panel p-2 shadow-2xl shadow-black/50 motion-reduce:animate-none ${
        align === "right" ? "right-0 origin-top-right" : "left-0 origin-top-left"
      }`}
    >
      <input
        ref={input}
        value={value}
        aria-label={label}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "rename-error" : undefined}
        spellCheck={false}
        onChange={(e) => {
          setValue(e.target.value);
          setError(null);
        }}
        onKeyDown={onKeyDown}
        className={`h-8 w-full rounded-lg bg-field px-2.5 text-[12px] text-fg outline-none focus:ring-2 ${error ? "ring-2 ring-danger/60 focus:ring-danger/60" : "focus:ring-accent/60"}`}
      />
      {error && (
        <p id="rename-error" role="alert" className="mt-1.5 px-0.5 text-[11px] text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

type AxisDialog = { kind: "axis" } | { kind: "mode"; id: string } | null;

/**
 * Botón «…» de la cabecera de un eje: Renombrar eje, Añadir modo, Borrar eje.
 * `autoRename` abre el diálogo de renombrar al montarse (eje recién creado).
 */
export function AxisMenu({ axis, autoRename = false, onAutoRename }: { axis: ThemeAxis; autoRename?: boolean; /** Avisa cuando el diálogo pedido con `autoRename` ya está abierto. */ onAutoRename?: () => void }) {
  const axes = useEditor((s) => s.doc?.themes);
  const [dialog, setDialog] = useState<AxisDialog>(autoRename ? { kind: "axis" } : null);
  const announced = useRef(false);
  useEffect(() => {
    if (!autoRename || announced.current) return;
    announced.current = true;
    onAutoRename?.();
  }, [autoRename, onAutoRename]);
  const first = axis.modes[0]?.name ?? "el primer modo";
  const full = axis.modes.length >= MAX_MODES;

  const addMode = () => {
    const added = addModePatch(axis);
    if (!added) return;
    send(added.patch);
    setDialog({ kind: "mode", id: added.modeId });
  };

  // El modo recién añadido llega con el siguiente documento: hasta entonces no hay diálogo.
  const dialogMode = dialog?.kind === "mode" ? axis.modes.find((m) => m.id === dialog.id) : undefined;

  return (
    <div className="relative min-w-0">
      <Popover
        align="right"
        className="min-w-[200px]"
        label={`Opciones del eje «${axis.name}»`}
        trigger={() => (
          <button
            type="button"
            aria-label={`Opciones del eje «${axis.name}»`}
            data-tip="Opciones del eje"
            className="grid size-6 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
          >
            <MoreHorizontal size={13} />
          </button>
        )}
      >
        {(close) => (
          <>
            <MenuItem
              onSelect={() => {
                close();
                setDialog({ kind: "axis" });
              }}
            >
              Renombrar eje
            </MenuItem>
            <MenuItem
              disabledTip={full ? `Máximo ${MAX_MODES} modos por eje` : undefined}
              onSelect={() => {
                close();
                addMode();
              }}
            >
              Añadir modo
            </MenuItem>
            <MenuItem
              danger
              tip={`Las variables se quedan con el valor de «${first}» y los frames vuelven a heredar. Se puede deshacer`}
              onSelect={() => {
                close();
                send(deleteAxisPatch(axis));
              }}
            >
              Borrar eje
            </MenuItem>
          </>
        )}
      </Popover>
      {dialog?.kind === "axis" && (
        <RenameDialog
          align="right"
          label="Renombrar eje"
          initial={axis.name}
          check={(raw) =>
            checkThemeName(
              "axis",
              raw,
              (axes ?? []).filter((a) => a.id !== axis.id).map((a) => a.name),
            )
          }
          onSave={(name) => send(renameAxisPatch(axis, name))}
          onClose={() => setDialog(null)}
        />
      )}
      {dialogMode && (
        <RenameDialog
          align="right"
          label="Renombrar modo"
          initial={dialogMode.name}
          check={(raw) =>
            checkThemeName(
              "mode",
              raw,
              axis.modes.filter((m) => m.id !== dialogMode.id).map((m) => m.name),
            )
          }
          onSave={(name) => send(renameModePatch(axis, dialogMode.id, name))}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

/**
 * Cabecera de columna de un modo: botón con el nombre (punto en el predeterminado) y su menú:
 * Renombrar modo, Usar como predeterminado, Borrar modo. `autoRename` abre el diálogo al montarse.
 */
export function ModeHeader({ axis, mode, index, autoRename = false }: { axis: ThemeAxis; mode: ThemeMode; index: number; autoRename?: boolean }) {
  const [renaming, setRenaming] = useState(autoRename);
  const isFirst = index === 0;
  const only = axis.modes.length <= 1;
  // Como las celdas: solo la primera columna abre hacia la derecha; las demás, hacia la izquierda, para
  // que el menú no quede cortado por el borde del panel (o del scroll horizontal).
  const align = isFirst ? "left" : "right";

  return (
    <div className="relative min-w-0">
      <Popover
        align={align}
        className="min-w-[210px]"
        label={`Opciones del modo «${mode.name}»`}
        trigger={() => (
          <button
            type="button"
            aria-label={`Opciones del modo «${mode.name}»${isFirst ? ", predeterminado" : ""}`}
            data-tip={isFirst ? "Predeterminado: lo usan los frames sin tema" : mode.name}
            className="flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-left text-[11px] font-medium text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
          >
            {isFirst && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-accent-soft" />}
            <span className="min-w-0 truncate">{mode.name}</span>
          </button>
        )}
      >
        {(close) => (
          <>
            <MenuItem
              onSelect={() => {
                close();
                setRenaming(true);
              }}
            >
              Renombrar modo
            </MenuItem>
            <MenuItem
              disabledTip={isFirst ? "Ya es el predeterminado" : undefined}
              onSelect={() => {
                close();
                send(makeDefaultModePatch(axis, mode.id));
              }}
            >
              Usar como predeterminado
            </MenuItem>
            <MenuItem
              danger
              disabledTip={only ? "Un eje necesita al menos un modo; borra el eje" : undefined}
              tip={isFirst ? `«${axis.modes[1]?.name ?? ""}» pasa a ser el predeterminado. Se puede deshacer` : "Se puede deshacer"}
              onSelect={() => {
                close();
                const patch = deleteModePatch(axis, mode.id);
                if (patch) send(patch);
              }}
            >
              Borrar modo
            </MenuItem>
          </>
        )}
      </Popover>
      {renaming && (
        <RenameDialog
          align={align}
          label="Renombrar modo"
          initial={mode.name}
          check={(raw) =>
            checkThemeName(
              "mode",
              raw,
              axis.modes.filter((m) => m.id !== mode.id).map((m) => m.name),
            )
          }
          onSave={(name) => send(renameModePatch(axis, mode.id, name))}
          onClose={() => setRenaming(false)}
        />
      )}
    </div>
  );
}

/**
 * «Cambiar tema de $x»: botón de acción de fila con un menú `menuitemradio` («Sin tema» y los ejes).
 * Elegir otro eje conserva `value` y descarta `values`. Sin ejes en el documento no se pinta.
 */
export function VariableAxisMenu({ name, variable }: { name: string; variable: Variable }) {
  const doc = useEditor((s) => s.doc);
  const axes = doc?.themes ?? [];
  if (!doc || axes.length === 0) return null;
  const current = variable.axis ?? null;

  const choose = (axisId: string | null) => {
    const patch = changeAxisPatch(doc, name, axisId);
    if (patch) send(patch);
  };

  return (
    <Popover
      align="left"
      className="min-w-[180px]"
      label={`Tema de $${name}`}
      trigger={() => (
        <button
          type="button"
          aria-label={`Cambiar tema de $${name}`}
          data-tip={`Cambiar tema de $${name}`}
          className="grid size-6 shrink-0 place-items-center rounded text-muted opacity-0 transition-[opacity,color,background-color] duration-150 motion-reduce:transition-none hover:bg-panel-hi hover:text-fg focus-visible:opacity-100 group-hover:opacity-100 aria-expanded:opacity-100"
        >
          <Layers2 size={11} />
        </button>
      )}
    >
      {(close) => (
        <>
          {[{ id: null, name: "Sin tema" }, ...axes.map((a) => ({ id: a.id as string | null, name: a.name }))].map((opt) => (
            <MenuItem
              key={opt.id ?? "none"}
              checked={current === opt.id}
              tip={opt.id !== null && current !== opt.id ? "Conserva el valor y descarta los de otros modos. Se puede deshacer" : undefined}
              onSelect={() => {
                close();
                choose(opt.id);
              }}
            >
              <span className="min-w-0 flex-1 truncate">{opt.name}</span>
              {current === opt.id && <Check size={12} className="shrink-0 text-accent-soft" aria-hidden />}
            </MenuItem>
          ))}
        </>
      )}
    </Popover>
  );
}
