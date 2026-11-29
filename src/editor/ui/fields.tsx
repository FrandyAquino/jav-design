import { Check, ChevronDown, type LucideIcon } from "lucide-react";
import { Children, useEffect, useState, type ReactNode } from "react";
import { resolveColor } from "../../core/render/resolve.ts";
import type { NumValue, Size, ThemeModes } from "../../core/model/types.ts";
import { useEditor } from "../state/store.ts";
import { Popover } from "./Popover.tsx";

/** Sección del Inspector. Sin contenido (p. ej. «Borde» o «Sombra» sin valor) queda solo la cabecera, sin hueco debajo. */
export function Section({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  const empty = Children.toArray(children).length === 0;
  return (
    <section className="border-b border-line px-4 py-3.5">
      <div className={`flex h-5 items-center justify-between gap-2 ${empty ? "" : "mb-2.5"}`}>
        <h3 className="min-w-0 truncate text-[12px] font-semibold text-fg" data-tip={title}>
          {title}
        </h3>
        {action}
      </div>
      {!empty && <div className="flex flex-col gap-2">{children}</div>}
    </section>
  );
}

export function Grid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-2">{children}</div>;
}

const inputClass =
  "h-7 w-full min-w-0 rounded-md border border-transparent bg-field px-2 text-[12px] text-fg outline-none transition-colors duration-150 hover:border-line focus:border-accent motion-reduce:transition-none";

/**
 * Confirmación de un borrador: `onCommit` puede devolver `false` si no aplicó nada (vacío, duplicado…); entonces
 * el borrador vuelve al guardado, porque `value` no cambia y el efecto de `useDraft` no lo repondría.
 */
export type DraftCommit = (v: string) => boolean | void;

/** Borrador tras salir del campo: el mismo si no cambió o se aplicó; el guardado si el commit se rechazó. */
export function draftAfterBlur(draft: string, value: string, onCommit: DraftCommit): string {
  if (draft === value) return draft;
  return onCommit(draft) === false ? value : draft;
}

/** Input con estado local que confirma al salir o con Enter. */
export function useDraft(value: string, onCommit: DraftCommit) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return {
    value: draft,
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onBlur: () => setDraft(draftAfterBlur(draft, value, onCommit)),
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !(e.currentTarget instanceof HTMLTextAreaElement && !e.metaKey)) e.currentTarget.blur();
      if (e.key === "Escape") {
        setDraft(value);
        requestAnimationFrame(() => (e.target as HTMLElement).blur());
      }
    },
  };
}

/** Campo con etiqueta corta a la izquierda: una letra (X, W, T) o una palabra (Gap, Opacidad); `title` va como tooltip. */
export function Field({ label, title, children }: { label: string; title?: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 items-center gap-1.5" data-tip={title}>
      <span className="min-w-4 shrink-0 text-[11px] text-muted">{label}</span>
      {children}
    </label>
  );
}

export function TextInput({
  value,
  onCommit,
  placeholder,
  "aria-label": ariaLabel,
}: {
  value: string;
  onCommit: DraftCommit;
  placeholder?: string;
  /** Nombre accesible cuando el campo no tiene etiqueta visible. */
  "aria-label"?: string;
}) {
  return <input className={inputClass} placeholder={placeholder} aria-label={ariaLabel} {...useDraft(value, onCommit)} />;
}

export function TextArea({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  return <textarea rows={3} className={`${inputClass} h-auto resize-y py-1.5 leading-snug`} {...useDraft(value, onCommit)} />;
}

const parseNum = (raw: string): NumValue | null => {
  const t = raw.trim();
  if (t.startsWith("$")) return t;
  const n = Number.parseFloat(t);
  return Number.isFinite(n) ? n : null;
};

export function NumberInput({
  label,
  value,
  onCommit,
  placeholder,
  title,
}: {
  label: string;
  value: NumValue | undefined;
  onCommit: (v: NumValue | null) => void;
  placeholder?: string;
  title?: string;
}) {
  return (
    <Field label={label} title={title}>
      <input
        className={`${inputClass} tabular-nums`}
        placeholder={placeholder}
        {...useDraft(value === undefined ? "" : String(value), (v) => void onCommit(v.trim() === "" ? null : parseNum(v)))}
      />
    </Field>
  );
}

/** W/H con modo (fijo, llenar, ajustar). `noFill`: sin «Llenar» (hijo de un grupo: no hay caja que llenar; spec 016 · D7). */
export function SizeInput({
  label,
  value,
  measured,
  onCommit,
  noFill = false,
}: {
  label: string;
  value: Size | undefined;
  measured: number;
  onCommit: (v: Size) => void;
  noFill?: boolean;
}) {
  // Un «fill» que ya no se puede ofrecer se pinta como hug (así lo dibuja el grupo): el selector dice «Ajustar».
  const mode = value === "fill" ? (noFill ? "hug" : "fill") : value === "hug" ? "hug" : "fixed";
  const shown = typeof value === "number" ? String(value) : String(Math.round(measured));
  const draft = useDraft(shown, (v) => {
    const n = Number.parseFloat(v);
    if (Number.isFinite(n) && n >= 0) onCommit(n);
  });
  return (
    <Field label={label}>
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <input className={`${inputClass} tabular-nums ${mode !== "fixed" ? "text-muted" : ""}`} {...draft} />
        <div className="relative shrink-0">
          <select
            className="h-7 w-[64px] cursor-pointer appearance-none rounded-md border border-transparent bg-field pr-4 pl-1.5 text-[11px] text-muted-hi outline-none transition-colors duration-150 hover:border-line hover:text-fg focus:border-accent motion-reduce:transition-none"
            value={mode}
            data-tip={noFill ? "Modo de tamaño: fijo o ajustar al contenido" : "Modo de tamaño: fijo, llenar el contenedor o ajustar al contenido"}
            aria-label={`Modo de tamaño ${label}`}
            onChange={(e) => onCommit(e.target.value === "fixed" ? Math.round(measured) : (e.target.value as Size))}
          >
            <option value="fixed">Fijo</option>
            {!noFill && <option value="fill">Llenar</option>}
            <option value="hug">Ajustar</option>
          </select>
          <ChevronDown size={10} aria-hidden className="pointer-events-none absolute top-1/2 right-1.5 -translate-y-1/2 text-muted" />
        </div>
      </div>
    </Field>
  );
}

export function ColorInput({
  value,
  onCommit,
  allowEmpty = true,
  placeholder = "Sin color",
  modes,
}: {
  value: string | undefined;
  onCommit: (v: string | null) => void;
  allowEmpty?: boolean;
  placeholder?: string;
  /** Modos de tema del nodo: la muestra resuelve `$variable` en ellos (sin modos, los predeterminados). */
  modes?: ThemeModes;
}) {
  const doc = useEditor((s) => s.doc)!;
  const resolved = value ? resolveColor(doc, value, modes) : undefined;
  const isHex = !!resolved && /^#[0-9a-f]{6}$/i.test(resolved);
  const colorVars = Object.entries(doc.variables).filter(([, v]) => v.type === "color");
  const draft = useDraft(value ?? "", (v) => void onCommit(v.trim() || (allowEmpty ? null : "#000000")));
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <label className="relative size-7 shrink-0 cursor-pointer overflow-hidden rounded-md border border-line bg-checker has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent">
        {/* Damero debajo: un color con transparencia se ve como tal. */}
        {resolved ? <span aria-hidden className="absolute inset-0" style={{ background: resolved }} /> : <span className="absolute inset-0 grid place-items-center bg-field text-[11px] text-muted">∅</span>}
        <input
          type="color"
          aria-label="Elegir color"
          data-tip="Elegir color"
          className="absolute inset-0 cursor-pointer opacity-0"
          value={isHex ? resolved : "#5b4bff"}
          onChange={(e) => onCommit(e.target.value)}
        />
      </label>
      <input className={`${inputClass} font-mono text-[11px]`} placeholder={placeholder} {...draft} />
      {colorVars.length > 0 && (
        <select
          className="h-7 w-7 shrink-0 cursor-pointer appearance-none rounded-md border border-transparent bg-field text-center text-[12px] text-muted outline-none transition-colors duration-150 hover:border-line hover:text-fg focus:border-accent motion-reduce:transition-none"
          value=""
          data-tip="Usar variable"
          aria-label="Usar variable"
          onChange={(e) => e.target.value && onCommit(`$${e.target.value}`)}
        >
          <option value="">$</option>
          {colorVars.map(([name]) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

/**
 * Una opción entre varias: `radiogroup` con `radio` + `aria-checked` y tabindex itinerante (una sola parada de Tab;
 * ←/→ y ↑/↓ mueven y eligen, Inicio/Fin a los extremos). Las opciones de icono usan `title` como nombre y tooltip;
 * `label` puede mezclar icono 12 y texto (se separan con gap-1.5).
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  title,
}: {
  /** `null`: ninguna marcada (selección múltiple con valores distintos). */
  value: T | null;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange: (v: T) => void;
  /** Nombre del grupo para lectores de pantalla. */
  label?: string;
  /** Tooltip nativo del grupo (p. ej. «Mixto» cuando ninguna opción está marcada). */
  title?: string;
}) {
  const current = Math.max(0, options.findIndex((o) => o.value === value));
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    const next = e.key === "Home" ? 0 : e.key === "End" ? options.length - 1 : step ? (current + step + options.length) % options.length : -1;
    if (next < 0) return;
    e.preventDefault();
    e.stopPropagation();
    onChange(options[next].value);
    (e.currentTarget.children[next] as HTMLElement | undefined)?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} title={title} onKeyDown={onKeyDown} className="flex h-7 rounded-md bg-field p-0.5">
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          tabIndex={i === current ? 0 : -1}
          data-tip={o.title}
          aria-label={typeof o.label === "string" ? undefined : o.title}
          onClick={() => onChange(o.value)}
          className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[5px] text-[11px] transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${
            value === o.value ? "bg-panel-hi text-fg shadow-sm" : "text-muted hover:text-fg"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Lista desplegable del chrome: disparador con aspecto de campo y menú `Popover` con opciones `menuitemradio`
 * (check en la activa). Elegir cierra y confirma; Esc cierra sin cambiar. `label` nombra el menú.
 * `blocker(valor)` devuelve el motivo de una opción no disponible: sale `aria-disabled` + atenuada con el motivo
 * en `data-tip`, sigue enfocable con las flechas (para leer el motivo) y activarla no hace nada. La opción
 * actual nunca se bloquea. `onTriggerKeyDown` recibe las teclas del disparador (p. ej. ⌥↑/⌥↓ para reordenar).
 */
export function SelectInput<T extends string>({
  label,
  value,
  options,
  onChange,
  muted = false,
  blocker,
  onTriggerKeyDown,
  keyshortcuts,
  placeholder,
}: {
  label: string;
  /** `null`: sin valor (p. ej. «Mixto» en selección múltiple); el disparador muestra `placeholder` en `text-muted`. */
  value: T | null;
  /** `short`: texto del disparador si `label` no cabe a 320 px; el menú, el tooltip y el nombre accesible usan `label`. */
  options: readonly { value: T; label: string; short?: string }[];
  onChange: (v: T) => void;
  /** Texto del disparador en `text-muted`: el valor es heredado, no explícito. */
  muted?: boolean;
  blocker?: (v: T) => string | null | undefined;
  onTriggerKeyDown?: (e: React.KeyboardEvent<HTMLButtonElement>) => void;
  /** `aria-keyshortcuts` del disparador cuando `onTriggerKeyDown` hace algo. */
  keyshortcuts?: string;
  /** Texto del disparador cuando `value` es `null`. */
  placeholder?: string;
}) {
  const option = options.find((o) => o.value === value);
  const current = option?.label ?? value ?? placeholder ?? "";
  const dim = muted || value === null;
  // Una opción que ya empieza por el nombre del menú («Alinear: centro») no lo repite en el nombre accesible.
  const name = current.toLowerCase().startsWith(label.toLowerCase()) ? current : `${label}: ${current}`;
  return (
    <Popover
      align="left"
      label={label}
      className="w-full min-w-[150px]"
      trigger={() => (
        <button
          type="button"
          aria-label={name}
          aria-keyshortcuts={keyshortcuts}
          data-tip={current}
          onKeyDown={onTriggerKeyDown}
          className={`${dim ? inputClass.replace("text-fg", "text-muted") : inputClass} flex cursor-pointer items-center justify-between gap-1 text-left aria-expanded:border-accent`}
        >
          <span className="min-w-0 truncate">{option?.short ?? current}</span>
          <ChevronDown size={12} aria-hidden className="shrink-0 text-muted" />
        </button>
      )}
    >
      {(close) =>
        options.map((o) => {
          const on = o.value === value;
          const reason = on ? undefined : blocker?.(o.value) || undefined;
          return (
            <button
              key={o.value}
              type="button"
              role="menuitemradio"
              aria-checked={on}
              aria-disabled={reason ? true : undefined}
              aria-description={reason}
              data-tip={reason ?? o.label}
              onClick={() => {
                if (reason) return;
                close();
                if (!on) onChange(o.value);
              }}
              className={`flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${
                on ? "bg-panel-hi text-fg" : reason ? "cursor-not-allowed text-muted" : "text-fg hover:bg-field"
              }`}
            >
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
              {on && <Check size={12} aria-hidden className="shrink-0 text-accent-soft" />}
            </button>
          );
        })
      }
    </Popover>
  );
}

/**
 * Interruptor on/off: toda la fila es el control (`role="switch"` + `aria-checked`), texto a la izquierda y pista
 * a la derecha. Clic, Espacio o Enter alternan. `tip` explica qué hace (la capa lo enlaza como descripción).
 * La fila sobresale 6 px por cada lado (con el mismo padding) para que el anillo de foco no pegue al texto ni a la pista.
 */
export function Switch({ label, checked, onChange, tip, compact = false, shortcut }: { label: string; checked: boolean; onChange: (v: boolean) => void; tip?: string; compact?: boolean; shortcut?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-keyshortcuts={shortcut}
      aria-checked={checked}
      aria-label={compact ? label : undefined}
      data-tip={tip ?? (compact ? label : undefined)}
      onClick={() => onChange(!checked)}
      className={compact ? "group grid h-7 shrink-0 place-items-center rounded-md px-1 focus-visible:outline-2 focus-visible:outline-accent" : "group -mx-1.5 flex h-7 items-center justify-between gap-3 self-stretch rounded-md px-1.5 text-left text-[12px] text-muted transition-colors duration-150 hover:text-fg motion-reduce:transition-none"}
    >
      {!compact && <span className="min-w-0 truncate">{label}</span>}
      <span
        aria-hidden
        className={`relative h-4 w-7 shrink-0 rounded-full transition-colors duration-150 motion-reduce:transition-none ${
          checked ? "bg-accent" : "bg-field ring-1 ring-line ring-inset group-hover:ring-muted/40"
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 size-3 rounded-full transition-transform duration-150 ease-jav-out motion-reduce:transition-none ${
            checked ? "translate-x-3 bg-white" : "bg-muted-hi"
          }`}
        />
      </span>
    </button>
  );
}

export interface ToggleOption<T extends string> {
  value: T;
  icon: LucideIcon;
  /** Nombre accesible (aria-label) y tooltip. */
  label: string;
  /** Motivo por el que esta opción no se puede tocar. */
  disabled?: string | null;
}

/**
 * Grupo de conmutadores de icono con selección múltiple (p. ej. lados del borde). Cada botón lleva
 * `aria-pressed`; `required` impide apagar el último activo. Una opción bloqueada (por `required`, por su
 * `disabled` o por el `disabled` del grupo) queda `aria-disabled`, atenuada y con su motivo en `data-tip` y
 * `aria-description`: sigue enfocable y con tooltip, pero activarla no hace nada.
 */
export function ToggleGroup<T extends string>({
  label,
  value,
  options,
  onChange,
  requiredTitle,
  disabled,
}: {
  label: string;
  value: readonly T[];
  options: ToggleOption<T>[];
  onChange: (v: T[]) => void;
  /** Si se indica, al menos una opción debe quedar activa; es el motivo que se muestra en la última. */
  requiredTitle?: string;
  /** Motivo por el que todo el grupo no se puede tocar (se ve, pero no cambia). */
  disabled?: string | null;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      aria-disabled={disabled ? true : undefined}
      aria-description={disabled || undefined}
      className="flex h-7 min-w-0 items-center gap-0.5 rounded-md bg-field p-0.5"
    >
      {options.map((o) => {
        const on = value.includes(o.value);
        const reason = disabled || o.disabled || (on && requiredTitle && value.length === 1 ? requiredTitle : undefined);
        // Grupo u opción bloqueados se atenúan; el último lado obligatorio sigue con su color de activo.
        const dim = !!(disabled || o.disabled);
        const Icon = o.icon;
        return (
          <button
            key={o.value}
            type="button"
            aria-label={o.label}
            aria-pressed={on}
            aria-disabled={reason ? true : undefined}
            aria-description={reason || undefined}
            data-tip={reason ? `${o.label} · ${reason}` : o.label}
            onClick={() => {
              if (reason) return;
              onChange(on ? value.filter((v) => v !== o.value) : options.map((x) => x.value).filter((v) => v === o.value || value.includes(v)));
            }}
            className={`grid h-6 min-w-6 flex-1 place-items-center rounded-[5px] transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${
              on ? "bg-accent/15 text-accent-soft" : `text-muted ${reason ? "" : "hover:bg-panel-hi hover:text-muted-hi"}`
            } ${reason ? "cursor-not-allowed" : "cursor-pointer"} ${dim ? "opacity-40" : reason ? "opacity-70" : ""}`}
          >
            <Icon size={13} aria-hidden />
          </button>
        );
      })}
    </div>
  );
}
