import { useMemo, useState } from "react";
import { updateMany } from "../../state/constraintActions.ts";
import { useEditor } from "../../state/store.ts";
import { Section, Segmented, SelectInput, TextInput } from "../../ui/fields.tsx";
import { altPatch, MAX_ALT, NONE, semanticOptions, semanticPatch, semanticsState, type AltMode, type SemanticChoice } from "./semanticsModel.ts";

const ALT_OPTIONS: { value: AltMode; label: string; title: string }[] = [
  { value: "unset", label: "Sin definir", title: "Sin alt: se exporta como hasta ahora (alt vacío en React, sin nombre en HTML). No es una decisión de accesibilidad verificada; nunca usa el nombre de la capa" },
  { value: "described", label: "Descrita", title: "Describe la imagen para lectores de pantalla" },
  { value: "decorative", label: "Decorativa", title: "Se oculta a los lectores de pantalla" },
];

/**
 * U12 · Accesibilidad: etiqueta estructural (`semantic`) y texto alternativo (`alt`) explícitos, para una o varias
 * capas, en un solo lote por cambio (un ⌘Z). Botón y enlace no se ofrecen (docs/specs/067-contrato-boton-enlace.md).
 */
export default function SemanticsSection({ ids: selected }: { ids: readonly string[] }) {
  const doc = useEditor((s) => s.doc)!;
  const docId = useEditor((s) => s.docId);
  const state = useMemo(() => semanticsState(doc, selected), [doc, selected]);
  const [draftMode, setDraftMode] = useState<{ key: string; mode: AltMode } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const key = `${docId}:${state.ids.join(",")}`;
  const altMode = draftMode?.key === key ? draftMode.mode : state.altMode;

  if (!state.ids.length) {
    if (selected.length !== 1) return null;
    return (
      <Section title="Accesibilidad" defaultOpen={false} summary="No disponible">
        <p className="text-[11px] leading-snug text-muted">Este tipo de capa no admite semántica ni texto alternativo.</p>
      </Section>
    );
  }

  // La selección puede cambiar entre el render y el clic: se escribe solo si sigue siendo el mismo documento.
  const write = (props: Record<string, unknown>) => {
    if (useEditor.getState().docId !== docId) {
      setNotice("El documento cambió. Vuelve a seleccionar la capa.");
      return false;
    }
    setNotice(null);
    updateMany(state.ids, props, "Accesibilidad");
    return true;
  };
  const summary = state.semantic === null ? "Mixto" : state.semantic === NONE ? undefined : state.semantic;

  return (
    <Section title="Accesibilidad" defaultOpen={false} summary={summary}>
      {state.options.length > 0 && (
        <SelectInput<SemanticChoice>
          label="Etiqueta"
          value={state.semantic}
          placeholder="Mixto"
          options={semanticOptions(state)}
          onChange={(v) => void write(semanticPatch(v))}
        />
      )}
      {state.alt && (
        <>
          <Segmented<AltMode>
            label="Texto alternativo"
            value={altMode}
            title={altMode === null ? "Mixto" : undefined}
            options={ALT_OPTIONS}
            onChange={(mode) => {
              if (mode === "described") { setDraftMode({ key, mode }); return; }
              setDraftMode(null);
              write(altPatch(mode, "")!);
            }}
          />
          {altMode === "described" && state.altMode !== "described" && (
            <p role="status" className="text-[11px] leading-snug text-muted">Escribe la descripción y pulsa Intro. Hasta entonces no cambia nada.</p>
          )}
          {altMode === "described" && (
            <TextInput
              aria-label="Texto alternativo"
              value={state.altMode === "described" ? state.altText ?? "" : ""}
              placeholder={state.altText === null ? "Mixto" : `Describe la imagen (máx. ${MAX_ALT})`}
              onCommit={(text) => {
                const patch = altPatch("described", text);
                if (!patch) { setNotice("Escribe una descripción o márcala como decorativa."); return false; }
                setDraftMode(null);
                return write(patch);
              }}
            />
          )}
        </>
      )}
      {state.inInstance && (
        <p className="text-[11px] leading-snug text-muted">En una instancia, «Sin etiqueta» y «Sin definir» quitan el cambio y vuelven al valor del componente.</p>
      )}
      {state.unsupported > 0 && (
        <p className="text-[11px] leading-snug text-muted">
          {state.unsupported === 1 ? "1 capa no admite" : `${state.unsupported} capas no admiten`} estos campos y no cambia.
        </p>
      )}
      {state.issues.length > 0 && (
        <ul className="flex flex-col gap-1 text-[11px] leading-snug text-muted-hi" aria-label="Avisos de accesibilidad">
          {state.issues.map((issue) => <li key={issue}><b className="font-semibold text-fg">Aviso:</b> {issue}</li>)}
        </ul>
      )}
      {notice && <p role="alert" className="text-[11px] leading-snug text-danger">{notice}</p>}
    </Section>
  );
}
