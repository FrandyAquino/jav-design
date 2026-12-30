import { Check, ChevronDown, Pipette, type LucideIcon } from "lucide-react";
import { Children, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { typedColor } from "../../core/model/safe.ts";
import { isPaintableColor, pickerHex } from "../lib/color.ts";
import { resolveColor } from "../../core/render/resolve.ts";
import type { NumValue, Size, ThemeModes } from "../../core/model/types.ts";
import { EYEDROPPER_UNSUPPORTED, cancelEyedropper, currentScope, eyedropperNotice, eyedropperSupported, pickScreenColor } from "../state/eyedropper.ts";
import { sameScope } from "../lib/eyedropperModel.ts";
import { useEditor } from "../state/store.ts";
import { inUndoGesture, newUndoGesture, repeatedGesture } from "../state/undoGesture.ts";
import { Popover } from "./Popover.tsx";
import { activeScrub } from "./scrub.ts";
import { ScrubLabel } from "./ScrubLabel.tsx";
import { Switch as ArcSwitch } from "./arc/switch/switch.tsx";
import inputStyles from "./arc/input/input.module.css";
import ArcSegmentedControl from "./arc/segmented-control/segmented-control.tsx";
import { draftAfterBlur, nextDraft, type DraftCommit } from "./fieldDraft.ts";
import { numberCommit, numberEachCommit, parseNumberDraft, parseNumberExpr, stepDraft, type StepKey } from "./numberDraft.ts";
export { draftAfterBlur, type DraftCommit } from "./fieldDraft.ts";

/**
 * Sección del Inspector (Pen ha4WG · «Section Head»): chevron, título y acción a la derecha. Plegable; el estado es
 * local (no viaja al documento). Sin contenido (p. ej. «Borde» o «Sombra» sin valor) queda solo la cabecera.
 */
export function Section({
  title,
  children,
  action,
  summary,
  defaultOpen = true,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  /** Resumen a la derecha del título («100 % · radio 0», «Ninguno»): solo plegada o sin contenido, porque abierta ya se ven los valores. */
  summary?: ReactNode;
  /** Plegada al montarse (Pen ha4WG · Estado 6: Apariencia y Exportar empiezan plegadas). */
  defaultOpen?: boolean;
}) {
  const empty = Children.toArray(children).length === 0;
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  return (
    <section className="jav-panel-section" data-collapsed={!open || undefined} data-empty={empty || undefined}>
      <div className="jav-section-head">
        <h3 className="min-w-0 flex-1">
          <button type="button" aria-expanded={empty ? undefined : open} aria-controls={empty ? undefined : bodyId} disabled={empty}
            data-tip={title} onClick={() => setOpen(!open)} className="jav-section-toggle">
            <ChevronDown size={13} aria-hidden />
            <span className="min-w-0 truncate">{title}</span>
          </button>
        </h3>
        {summary !== undefined && (empty || !open) && <span className="jav-section-summary">{summary}</span>}
        {action}
      </div>
      {!empty && open && <div id={bodyId} className="jav-section-body">{children}</div>}
    </section>
  );
}

export function Grid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-2">{children}</div>;
}

const inputClass = `${inputStyles.input} jav-field motion-reduce:transition-none`;

/** ↑/↓ en un campo: texto a confirmar o `null` si ese valor no se ajusta (una `$variable`, vacío). */
export type DraftStep = (draft: string, key: StepKey, mods: { shift: boolean; alt: boolean }) => string | null;

/**
 * Input con estado local que confirma al salir o con Enter. `onCommit` puede devolver `false` si no aplicó nada
 * (vacío, inválido, sin cambios): entonces el borrador vuelve al guardado. Mientras el campo tiene el foco y la
 * persona ha escrito, un cambio externo del valor no pisa el texto (`nextDraft`). `step` activa ↑/↓, que confirman
 * como Enter.
 */
export function useDraft(value: string, onCommit: DraftCommit, options?: { step?: DraftStep; stepCommit?: DraftCommit }) {
  const [draft, setDraftState] = useState(value);
  // Refs: el efecto y los manejadores leen siempre lo último sin depender del cierre de un render anterior.
  const draftRef = useRef(value);
  const baseRef = useRef(value);
  const focusedRef = useRef(false);
  const pendingRef = useRef<string | null>(null);
  // Los pasos seguidos de ↑/↓ de una misma visita al campo son un solo Deshacer; una pausa empieza otro.
  const gestureRef = useRef<string | null>(null);
  const setDraft = (next: string) => {
    draftRef.current = next;
    setDraftState(next);
  };
  useEffect(() => {
    const next = nextDraft({ draft: draftRef.current, base: baseRef.current, pending: pendingRef.current, value, focused: focusedRef.current });
    baseRef.current = next.base;
    pendingRef.current = next.pending;
    if (next.draft !== draftRef.current) setDraft(next.draft);
  }, [value]);
  return {
    value: draft,
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onFocus: () => {
      focusedRef.current = true;
      gestureRef.current = null;
      baseRef.current = draftRef.current;
    },
    onBlur: () => {
      focusedRef.current = false;
      // Lo último que se ve ya salió con ↑/↓: no se reenvía. Se muestra el guardado y su confirmación lo actualiza;
      // si el servidor acotó o rechazó el paso (opacidad > 100), el campo ya enseña lo que hay de verdad.
      if (pendingRef.current !== null && draftRef.current === pendingRef.current) {
        pendingRef.current = null;
        baseRef.current = value;
        setDraft(value);
        return;
      }
      const next = draftAfterBlur(draftRef.current, value, onCommit);
      if (next === value) baseRef.current = value;
      setDraft(next);
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !(e.currentTarget instanceof HTMLTextAreaElement && !e.metaKey)) e.currentTarget.blur();
      if (e.key === "Escape") {
        baseRef.current = value;
        pendingRef.current = null;
        setDraft(value);
        requestAnimationFrame(() => (e.target as HTMLElement).blur());
      }
      if ((e.key === "ArrowUp" || e.key === "ArrowDown") && options?.step) {
        const scrub = activeScrub();
        let stepped: string | null = draftRef.current;
        for (let i = 0; i < (scrub?.steps ?? 1) && stepped !== null; i++) stepped = options.step(stepped, e.key, { shift: e.shiftKey, alt: e.altKey });
        if (stepped === null) return;
        // ↑/↓ son del campo: ni mueven el cursor al extremo ni la capa en el canvas.
        e.preventDefault();
        e.stopPropagation();
        // En el límite (W en 0, 20 líneas) el paso no cambia lo que se ve: si eso ya está guardado o enviado, nada que
        // enviar; un borrador escrito a mano («0» y ↓) sí se confirma.
        if (stepped === draftRef.current && draftRef.current === baseRef.current) return;
        // El paso se confirma aunque vuelva al valor guardado (↑ y ↓ antes de la primera confirmación).
        const text = stepped;
        const accepted = inUndoGesture(scrub?.gesture ?? repeatedGesture((gestureRef.current ??= newUndoGesture())), () => (options.stepCommit ?? onCommit)(text)) !== false;
        const shown = accepted ? stepped : value;
        pendingRef.current = accepted ? stepped : null;
        baseRef.current = shown;
        setDraft(shown);
      }
    },
  };
}

/** Campo con etiqueta corta a la izquierda: una letra (X, W, T) o una palabra (Gap, Opacidad); `title` va como tooltip. */
export function Field({ label, title, scrub = false, children }: { label: string; title?: string; /** Campo numérico: arrastrar la etiqueta cambia el valor. */ scrub?: boolean; children: ReactNode }) {
  return (
    <label className="flex min-w-0 items-center gap-1.5" data-tip={title}>
      {scrub ? <ScrubLabel className="min-w-4 shrink-0 text-[11px] text-muted">{label}</ScrubLabel> : <span className="min-w-4 shrink-0 text-[11px] text-muted">{label}</span>}
      {children}
    </label>
  );
}

const PlainMark = ({ className, children }: { hidden?: boolean; className: string; children: ReactNode }) => <span aria-hidden className={className}>{children}</span>;

/**
 * Campo hundido con el prefijo dentro (Pen ha4WG · «Field»): letra (X, W), icono 12 o nada a la izquierda y sufijo
 * opcional («gap»). Prefijo y sufijo son decorativos: el control de dentro lleva su propio nombre accesible.
 */
export function BoxField({ prefix, icon: Icon, suffix, title, className = "", scrub = false, children }: {
  prefix?: string;
  icon?: LucideIcon;
  suffix?: string;
  title?: string;
  className?: string;
  /** Campo numérico: arrastrar el prefijo o el icono cambia el valor. */
  scrub?: boolean;
  children: ReactNode;
}) {
  const Mark = scrub ? ScrubLabel : PlainMark;
  return (
    <label className={`jav-box ${className}`} data-tip={title}>
      {Icon && <Mark hidden className="jav-box-icon"><Icon size={12} aria-hidden /></Mark>}
      {prefix && <Mark hidden className="jav-box-prefix">{prefix}</Mark>}
      {children}
      {suffix && <span aria-hidden className="jav-box-suffix">{suffix}</span>}
    </label>
  );
}

export function TextInput({
  value,
  onCommit,
  placeholder,
  "aria-label": ariaLabel,
  large = false,
  icon,
}: {
  value: string;
  onCommit: DraftCommit;
  placeholder?: string;
  /** Nombre accesible cuando el campo no tiene etiqueta visible. */
  "aria-label"?: string;
  /** Campo de título (nombre de la página): 38 px y 16 px de texto (Pen · «Page Name Input»). */
  large?: boolean;
  /** Icono dentro del campo hundido (nombre de la capa: `#` de frame). */
  icon?: LucideIcon;
}) {
  const draft = useDraft(value, onCommit);
  if (icon) return <BoxField icon={icon}><input placeholder={placeholder} aria-label={ariaLabel} {...draft} /></BoxField>;
  return <input className={large ? `${inputClass} jav-field-large` : inputClass} placeholder={placeholder} aria-label={ariaLabel} {...draft} />;
}

export function TextArea({ value, onCommit, ariaLabel }: { value: string; onCommit: (v: string) => void; ariaLabel?: string }) {
  return <textarea aria-label={ariaLabel} className={`${inputClass} jav-field-text`} {...useDraft(value, onCommit)} />;
}

/** ↑/↓ de un campo numérico (`stepDraft`). */
const numberStep = (stored: string, fallback?: string, bounds?: { min?: number; max?: number }, percentField?: boolean): DraftStep => (draft, key, mods) =>
  stepDraft(draft, stored, fallback, key, mods, bounds, { percentField });

/** Atributos de `spinbutton`: `aria-valuenow` solo cuando lo mostrado es un número (no una `$variable`). */
const spinProps = (draft: string, min?: number) => {
  const now = parseNumberDraft(draft);
  return { role: "spinbutton", "aria-valuenow": now ?? undefined, "aria-valuetext": now === null && draft ? draft : undefined, "aria-valuemin": min };
};

export function NumberInput({
  label,
  value,
  onCommit,
  placeholder,
  title,
  box = false,
  icon,
  suffix,
  clearable = false,
  min,
  max,
  percent = false,
  perLayer,
}: {
  label: string;
  value: NumValue | undefined;
  /** Devolver exactamente `false` si el valor no vale aquí (p. ej. ≤ 0): el campo vuelve al guardado. */
  onCommit: (v: NumValue | null) => unknown;
  placeholder?: string;
  title?: string;
  /** Campo hundido con `label` (o `icon`) dentro, como en Pen ha4WG · «Posición y tamaño». */
  box?: boolean;
  icon?: LucideIcon;
  /** Unidad o nombre corto a la derecha, dentro del campo («gap», «padding»). */
  suffix?: string;
  /** Vaciar el campo quita la propiedad (`onCommit(null)`); sin esto, el vacío se rechaza. */
  clearable?: boolean;
  /** Límites de ↑/↓ (lo que el consumidor acota igualmente al guardar, p. ej. opacidad 0–100). */
  min?: number;
  max?: number;
  /** El campo ya es un porcentaje (opacidad): un «%» final se descarta en vez de calcular sobre el valor actual. */
  percent?: boolean;
  /**
   * Varias capas con valores distintos (campo en «Mixto»): una operación relativa (`*2`, `+=8`) se calcula con el
   * valor de cada capa y `commit` recibe un número por capa, en el mismo orden, para guardarlos en un solo lote.
   */
  perLayer?: { current: readonly (number | null | undefined)[]; commit: (values: number[]) => unknown };
}) {
  const stored = value === undefined ? "" : String(value);
  const draft = useDraft(
    stored,
    (v) => {
      if (perLayer && stored === "") {
        const each = numberEachCommit(v, perLayer.current, { percentField: percent });
        if (each === false) return false;
        // Ya se aplicó con el valor de cada capa: se consume para que otro foco+blur no la repita sobre los nuevos.
        if (each) return perLayer.commit(each) === false ? false : "consumida";
      }
      // Texto que no es un número completo (o vacío sin `clearable`) se rechaza y el campo vuelve al guardado.
      // Admite aritmética (`120*2`, `*2`, `+=8`, `50%`) sobre el valor guardado; una `$variable` se conserva.
      const next = numberCommit(v, stored, clearable, { percentField: percent });
      return next !== undefined && onCommit(next) !== false;
    },
    { step: numberStep(stored, placeholder, { min, max }, percent), stepCommit: (v) => onCommit(Number(v)) !== false },
  );
  const spin = spinProps(draft.value, min);
  if (box) {
    return (
      <BoxField prefix={icon ? undefined : label} icon={icon} suffix={suffix} title={title} scrub>
        <input aria-label={label} placeholder={placeholder} inputMode="decimal" {...spin} {...draft} />
      </BoxField>
    );
  }
  return (
    <Field label={label} title={title} scrub>
      <input className={`${inputClass} tabular-nums`} placeholder={placeholder} inputMode="decimal" {...spin} {...draft} />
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
  box = false,
}: {
  label: string;
  value: Size | undefined;
  measured: number;
  onCommit: (v: Size) => void;
  noFill?: boolean;
  /** Campo y modo como dos cajas hundidas (Pen ha4WG · «W 941 | Fijo»). */
  box?: boolean;
}) {
  // Un «fill» que ya no se puede ofrecer se pinta como hug (así lo dibuja el grupo): el selector dice «Ajustar».
  const mode = value === "fill" ? (noFill ? "hug" : "fill") : value === "hug" ? "hug" : "fixed";
  const shown = typeof value === "number" ? String(value) : String(Math.round(measured));
  // ↑/↓ en «Llenar»/«Ajustar» parten de la medida mostrada y confirman un número fijo, como escribirlo a mano.
  const draft = useDraft(
    shown,
    (v) => {
      const n = parseNumberExpr(v, Number(shown));
      if (n === null || n < 0 || String(n) === shown) return false;
      onCommit(n);
    },
    {
      step: numberStep(shown, undefined, { min: 0 }),
      stepCommit: (v) => {
        onCommit(Number(v));
      },
    },
  );
  const spin = spinProps(draft.value, 0);
  const tip = noFill ? "Modo de tamaño: fijo o ajustar al contenido" : "Modo de tamaño: fijo, llenar el contenedor o ajustar al contenido";
  const modeOptions = (
    <>
      <option value="fixed">Fijo</option>
      {!noFill && <option value="fill">Llenar</option>}
      <option value="hug">Ajustar</option>
    </>
  );
  const changeMode = (next: string) => onCommit(next === "fixed" ? Math.round(measured) : (next as Size));
  if (box) {
    return (
      <div className="flex min-w-0 items-center gap-1.5">
        <BoxField scrub prefix={label} className={mode !== "fixed" ? "jav-box-computed" : ""}>
          <input aria-label={label} inputMode="decimal" {...spin} {...draft} />
        </BoxField>
        <label className="jav-box jav-box-select" data-tip={tip}>
          <select value={mode} aria-label={`Modo de tamaño ${label}`} onChange={(e) => changeMode(e.target.value)}>
            {modeOptions}
          </select>
          <ChevronDown size={12} aria-hidden className="jav-box-icon" />
        </label>
      </div>
    );
  }
  return (
    <Field label={label} scrub>
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <input className={`${inputClass} tabular-nums ${mode !== "fixed" ? "text-muted" : ""}`} inputMode="decimal" {...spin} {...draft} />
        <div className="relative shrink-0">
          <select
            className="h-7 w-[64px] cursor-pointer appearance-none rounded-md border border-transparent bg-field pr-4 pl-1.5 text-[11px] text-muted-hi outline-none transition-colors duration-150 hover:border-line hover:text-fg focus-visible:border-focus motion-reduce:transition-none"
            value={mode}
            data-tip={tip}
            aria-label={`Modo de tamaño ${label}`}
            onChange={(e) => changeMode(e.target.value)}
          >
            {modeOptions}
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
  binding,
  bindingLostNotice = "Lo que se estaba pintando cambió mientras se elegía el color: no se pintó nada.",
}: {
  value: string | undefined;
  onCommit: (v: string | null) => void;
  allowEmpty?: boolean;
  placeholder?: string;
  /** Modos de tema del nodo: la muestra resuelve `$variable` en ellos (sin modos, los predeterminados). */
  modes?: ThemeModes;
  /**
   * Identidad de lo que edita este campo más allá de la selección (p. ej. la parada de un degradado, que se
   * direcciona por índice). Si cambia mientras el cuentagotas está abierto, se cancela con aviso y no se pinta.
   */
  binding?: string;
  bindingLostNotice?: string;
}) {
  const doc = useEditor((s) => s.doc)!;
  const resolved = value ? resolveColor(doc, value, modes) : undefined;
  const hex = pickerHex(resolved);
  const colorVars = Object.entries(doc.variables).filter(([, v]) => v.type === "color");
  const draft = useDraft(value ?? "", (v) => {
    const color = typedColor(v);
    if (color && !isPaintableColor(color)) return false;
    onCommit(color || (allowEmpty ? null : "#000000"));
  });
  // El cuentagotas termina mucho después del clic: confirma con el `onCommit` de AHORA (que parte del valor actual del
  // campo, no del de entonces) y solo si este campo sigue montado en el mismo documento, página y selección.
  const latestCommit = useRef(onCommit);
  latestCommit.current = onCommit;
  const picking = useRef(false);
  const latestBinding = useRef(binding);
  const pickBinding = useRef<string | undefined>(undefined);
  useEffect(() => () => {
    if (picking.current) cancelEyedropper();
    picking.current = false;
  }, []);
  useEffect(() => {
    latestBinding.current = binding;
    if (picking.current && pickBinding.current !== binding) {
      cancelEyedropper();
      eyedropperNotice(bindingLostNotice);
    }
  }, [binding, bindingLostNotice]);
  const pipette = async () => {
    const scope = currentScope();
    picking.current = true;
    pickBinding.current = latestBinding.current;
    const hex = await pickScreenColor(scope);
    picking.current = false;
    // Defensa: el aviso ya salió al cambiar, pero un color que llegue a la vez no debe pintar otra parada.
    if (hex && sameScope(scope, currentScope()) && pickBinding.current === latestBinding.current) latestCommit.current(hex);
  };
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <label className="relative size-7 shrink-0 cursor-pointer overflow-hidden rounded-md border border-line bg-checker has-[:focus-visible]:outline-focus">
        {/* Damero debajo: un color con transparencia se ve como tal. */}
        {resolved ? <span aria-hidden className="absolute inset-0" style={{ background: resolved }} /> : <span className="absolute inset-0 grid place-items-center bg-field text-[11px] text-muted">∅</span>}
        <input
          type="color"
          aria-label="Elegir color"
          data-tip="Elegir color"
          className="absolute inset-0 cursor-pointer opacity-0"
          value={hex ?? "#5b4bff"}
          onChange={(e) => onCommit(e.target.value)}
        />
      </label>
      <input aria-label="Color: hexadecimal o variable" className={`${inputClass} font-mono text-[11px]`} placeholder={placeholder} {...draft} />
      {/* Cuentagotas: el color de cualquier punto de la pantalla va a ESTE campo (no a la selección entera). */}
      <button
        type="button"
        aria-label="Cuentagotas"
        aria-disabled={eyedropperSupported() ? undefined : true}
        data-tip={eyedropperSupported() ? "Cuentagotas (Esc cancela)" : EYEDROPPER_UNSUPPORTED}
        onClick={() => void pipette()}
        className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted outline-none transition-colors duration-150 hover:bg-field hover:text-fg focus-visible:outline-focus aria-disabled:cursor-not-allowed aria-disabled:opacity-50 motion-reduce:transition-none"
      >
        <Pipette size={13} aria-hidden />
      </button>
      {colorVars.length > 0 && (
        <select
          className="h-7 w-7 shrink-0 cursor-pointer appearance-none rounded-md border border-transparent bg-field text-center text-[12px] text-muted outline-none transition-colors duration-150 hover:border-line hover:text-fg focus-visible:border-focus motion-reduce:transition-none"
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
  size,
}: {
  /** `null`: ninguna marcada (selección múltiple con valores distintos). */
  value: T | null;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange: (v: T) => void;
  /** Nombre del grupo para lectores de pantalla. */
  label?: string;
  /** Tooltip nativo del grupo (p. ej. «Mixto» cuando ninguna opción está marcada). */
  title?: string;
  /** `sm`: 24 px y texto de 11 (Pen ha4WG · «Theme Segmented»); por defecto 26 px y 12. */
  size?: "sm";
}) {
  return <ArcSegmentedControl options={options} value={value} onValueChange={(next) => onChange(next as T)} label={label} title={title} fullWidth semantics="radiogroup"
    className={size === "sm" ? "jav-segmented jav-segmented-sm" : "jav-segmented"} />;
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
          className={`${dim ? inputClass.replace("text-fg", "text-muted") : inputClass} flex cursor-pointer items-center justify-between gap-1 text-left aria-expanded:border-focus`}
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
export function Switch({ label, checked, onChange, tip, compact = false }: { label: string; checked: boolean; onChange: (v: boolean) => void; tip?: string; compact?: boolean }) {
  return <ArcSwitch checked={checked} onCheckedChange={onChange} label={compact ? undefined : label}
    aria-label={label} data-tip={tip ?? (compact ? label : undefined)}
    className={compact ? "jav-switch-compact" : "jav-switch-row"}
    onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); onChange(!checked); } }} />;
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
