import { Plus, X } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { useEditor } from "../../state/store.ts";
import { addAxis, addValue, addVariant, removeAxis, removeValue, renameAxis, renameValue, setVariantValues } from "../../state/variantActions.ts";
import { Section, SelectInput, TextInput } from "../../ui/fields.tsx";
import { variantsSectionModel, type AxisBlock } from "./variantsSectionModel.ts";

export const BTN_FOCUS = "outline-none focus-visible:outline-2 focus-visible:outline-accent";
export const DISABLED = "cursor-not-allowed opacity-40";

/** Botón de icono de 24 px (quitar, añadir); con `blocker`, `aria-disabled` y el motivo como tooltip. */
export function IconAction({
  label,
  blocker,
  onClick,
  children,
}: {
  label: string;
  blocker?: string | null;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={blocker ? true : undefined}
      data-tip={blocker ?? label}
      onClick={() => !blocker && onClick()}
      className={`grid size-6 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 motion-reduce:transition-none ${BTN_FOCUS} ${blocker ? DISABLED : "hover:bg-panel-hi hover:text-fg"}`}
    >
      {children}
    </button>
  );
}

/** Acción de texto 11 px `text-accent-soft` («Añadir valor»); con `blocker`, desactivada con su motivo. */
export function TextAction({ children, blocker, onClick }: { children: ReactNode; blocker?: string | null; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-disabled={blocker ? true : undefined}
      data-tip={blocker ?? undefined}
      onClick={() => !blocker && onClick()}
      className={`self-start rounded-sm text-[11px] text-accent-soft ${BTN_FOCUS} ${blocker ? DISABLED : "hover:underline"}`}
    >
      {children}
    </button>
  );
}

/** Botón de campo `h-7 bg-field` con icono 13 («Añadir variante»). */
export function FieldButton({ children, blocker, onClick }: { children: ReactNode; blocker?: string | null; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-disabled={blocker ? true : undefined}
      data-tip={blocker ?? undefined}
      onClick={() => !blocker && onClick()}
      className={`flex h-7 items-center justify-center gap-1.5 rounded-md bg-field text-[12px] text-fg transition-colors duration-150 motion-reduce:transition-none ${BTN_FOCUS} ${blocker ? DISABLED : "hover:bg-panel-hi"}`}
    >
      {children}
    </button>
  );
}

/** Fila con etiqueta de ancho fijo (72 px, `truncate`) para que los controles de varias filas queden alineados. */
export function LabeledRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="w-[72px] shrink-0 truncate text-[11px] text-muted" data-tip={label}>
        {label}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

const Note = ({ children }: { children: ReactNode }) => <p className="text-[11px] leading-snug text-muted">{children}</p>;

/**
 * Sección «Variantes» / «Variante» del Inspector (spec 031 · D12.2). Decide sola si se pinta
 * (`variantsSectionModel`): componente suelto, conjunto (ejes y valores) o variante (un selector por eje).
 */
export function VariantsSection({ id }: { id: string }) {
  const doc = useEditor((s) => s.doc);
  const model = useMemo(() => (doc ? variantsSectionModel(doc, id) : null), [doc, id]);
  if (!model) return null;

  if (model.kind === "standalone") {
    return (
      <Section title={model.title}>
        <Note>{model.note}</Note>
        <FieldButton blocker={model.addBlocker} onClick={() => addVariant(id)}>
          <Plus size={13} aria-hidden /> Añadir variante
        </FieldButton>
      </Section>
    );
  }

  if (model.kind === "variant") {
    return (
      <Section title={model.title}>
        {model.rows.map((row) => (
          <LabeledRow key={row.axisId} label={row.name}>
            <SelectInput
              label={row.name}
              value={row.value}
              placeholder="Sin valor"
              options={row.options}
              blocker={(v) => row.blockers[v]}
              onChange={(v) => setVariantValues(id, { [row.axisId]: v })}
            />
          </LabeledRow>
        ))}
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-[11px] text-muted" data-tip={model.note}>
            {model.note}
          </span>
          <TextAction onClick={() => useEditor.getState().setSelection([model.setId])}>Seleccionar conjunto</TextAction>
        </div>
        <Note>{model.propsNote}</Note>
      </Section>
    );
  }

  return (
    <Section title={model.title}>
      {model.emptyNote && <Note>{model.emptyNote}</Note>}
      {model.axes.map((axis) => (
        <AxisView key={axis.id} setId={id} axis={axis} />
      ))}
      <TextAction blocker={model.addAxisBlocker} onClick={() => addAxis(id)}>
        Añadir propiedad de variante
      </TextAction>
      <FieldButton blocker={model.addVariantBlocker} onClick={() => addVariant(id)}>
        <Plus size={13} aria-hidden /> Añadir variante
      </FieldButton>
    </Section>
  );
}

function AxisView({ setId, axis }: { setId: string; axis: AxisBlock }) {
  return (
    <div role="group" aria-label={axis.name} className="flex min-w-0 flex-col gap-1">
      <div className="flex h-7 min-w-0 items-center gap-1">
        {/* Rechazado (vacío, igual o duplicado): `renameAxis` devuelve false y el campo vuelve al guardado. */}
        <TextInput value={axis.name} aria-label={`Nombre de «${axis.name}»`} onCommit={(v) => renameAxis(setId, axis.id, v)} />
        <IconAction label={`Quitar «${axis.name}»`} blocker={axis.removeBlocker} onClick={() => removeAxis(setId, axis.id)}>
          <X size={12} aria-hidden />
        </IconAction>
      </div>
      <ul aria-label={`Valores de «${axis.name}»`} className="ml-1 flex flex-col gap-1 border-l border-line pl-2">
        {axis.values.map((row) => (
          <li key={row.value} className="flex h-7 min-w-0 items-center gap-1">
            <TextInput value={row.value} aria-label={`Valor «${row.value}» de «${axis.name}»`} onCommit={(v) => renameValue(setId, axis.id, row.value, v)} />
            <IconAction label={`Quitar «${row.value}»`} blocker={row.removeBlocker} onClick={() => removeValue(setId, axis.id, row.value)}>
              <X size={12} aria-hidden />
            </IconAction>
          </li>
        ))}
        <li>
          <TextAction blocker={axis.addValueBlocker} onClick={() => addValue(setId, axis.id)}>
            Añadir valor
          </TextAction>
        </li>
      </ul>
    </div>
  );
}
