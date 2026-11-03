import { ChevronDown } from "lucide-react";
import { useMemo } from "react";
import { useEditor } from "../../state/store.ts";
import { bindProp, createPropFromLayer } from "../../state/variantActions.ts";
import { Section, SelectInput } from "../../ui/fields.tsx";
import { NEW, NONE, propBindingModel, type BindRow } from "./propBindingModel.ts";
import { BTN_FOCUS, DISABLED, LabeledRow } from "./VariantsSection.tsx";

/**
 * Sección «Propiedad del componente» de una capa de un componente o variante (spec 031 · D12.4): qué propiedad
 * controla su visibilidad, su texto o qué componente pinta. «Nueva propiedad…» la crea con el valor de la capa.
 */
export function PropBindingSection({ id }: { id: string }) {
  const doc = useEditor((s) => s.doc);
  const model = useMemo(() => (doc ? propBindingModel(doc, id) : null), [doc, id]);
  if (!model) return null;
  return (
    <Section title={model.title}>
      {model.rows.map((row) => (
        <LabeledRow key={row.field} label={row.label}>
          {row.disabled ? <BlockedSelect label={row.label} reason={row.disabled} /> : <BindSelect layerId={id} row={row} />}
        </LabeledRow>
      ))}
    </Section>
  );
}

function BindSelect({ layerId, row }: { layerId: string; row: BindRow }) {
  return (
    <SelectInput
      label={row.label}
      value={row.value}
      options={row.options}
      // «Ninguna» se ve como valor heredado: la capa usa lo suyo.
      muted={row.value === NONE}
      blocker={(v) => (v === NEW ? row.newBlocker : null)}
      onChange={(v) => {
        if (v === NEW) createPropFromLayer(row.field, layerId);
        else bindProp(layerId, row.field, v === NONE ? null : v);
      }}
    />
  );
}

/** Selector no disponible con su motivo (anidada con cambios propios). */
function BlockedSelect({ label, reason }: { label: string; reason: string }) {
  return (
    <button
      type="button"
      aria-label={`${label}: Ninguna`}
      aria-disabled
      data-tip={reason}
      className={`flex h-7 w-full min-w-0 items-center justify-between gap-1 rounded-md bg-field px-2 text-left text-[12px] text-muted ${BTN_FOCUS} ${DISABLED}`}
    >
      <span className="min-w-0 truncate">Ninguna</span>
      <ChevronDown size={12} aria-hidden className="shrink-0 text-muted" />
    </button>
  );
}
