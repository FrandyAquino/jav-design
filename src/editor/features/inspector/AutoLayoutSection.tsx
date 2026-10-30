import { ArrowDown, ArrowRight, Square } from "lucide-react";
import type { JavNode, NodeProps, NumValue } from "../../../core/model/types.ts";
import { updateNode } from "../../services/net.ts";
import { Field, Grid, NumberInput, Section, Segmented, SelectInput, Switch, TextInput } from "../../ui/fields.tsx";

/** «Auto layout» de un frame: dirección, gap, padding, alineación, envolver y recorte. */
export function AutoLayoutSection({ id, node }: { id: string; node: JavNode }) {
  const commit = (props: Partial<Record<keyof NodeProps, unknown>>) => updateNode(id, props);
  const layout = node.layout ?? "none";
  return (
    <Section title="Auto layout">
      <Segmented
        label="Dirección del auto layout"
        value={layout}
        onChange={(v) => commit({ layout: v === "none" ? null : v })}
        options={[
          { value: "none", label: <><Square size={12} aria-hidden className="shrink-0" /><span className="truncate">Libre</span></>, title: "Libre" },
          { value: "horizontal", label: <><ArrowRight size={12} aria-hidden className="shrink-0" /><span className="truncate">Horizontal</span></>, title: "Horizontal" },
          { value: "vertical", label: <><ArrowDown size={12} aria-hidden className="shrink-0" /><span className="truncate">Vertical</span></>, title: "Vertical" },
        ]}
      />
      {layout !== "none" && (
        <>
          <Grid>
            <NumberInput label="Gap" title="Espacio entre hijos" value={node.gap} placeholder="0" onCommit={(v) => commit({ gap: v })} />
            <PaddingInput value={node.padding} onCommit={(v) => commit({ padding: v })} />
          </Grid>
          <Grid>
            <SelectInput
              label="Alinear"
              value={node.align ?? "start"}
              onChange={(v) => commit({ align: v })}
              options={[
                { value: "start", label: "Alinear: inicio" },
                { value: "center", label: "Alinear: centro" },
                { value: "end", label: "Alinear: final" },
                { value: "stretch", label: "Alinear: estirar" },
              ]}
            />
            <SelectInput
              label="Justificar"
              value={node.justify ?? "start"}
              onChange={(v) => commit({ justify: v })}
              options={[
                { value: "start", label: "Justif.: inicio" },
                { value: "center", label: "Justif.: centro" },
                { value: "end", label: "Justif.: final" },
                { value: "between", label: "Justif.: separar" },
              ]}
            />
          </Grid>
          <Switch label="Envolver" tip="Los hijos pasan a otra línea cuando no caben" checked={!!node.wrap} onChange={(v) => commit({ wrap: v || null })} />
        </>
      )}
      {layout === "none" && <PaddingInput value={node.padding} onCommit={(v) => commit({ padding: v })} />}
      <Switch label="Recortar contenido" tip="Oculta lo que sobresale del frame" checked={!!node.clip} onChange={(v) => commit({ clip: v || null })} />
    </Section>
  );
}

function PaddingInput({ value, onCommit }: { value: NodeProps["padding"]; onCommit: (v: NodeProps["padding"] | null) => void }) {
  const text = value === undefined ? "" : Array.isArray(value) ? value.join(" ") : String(value);
  return (
      <Field label="Padding" title="Uno, dos o cuatro valores: 16 · 12 24 · 8 16 8 16">
        <TextInput
          value={text}
          placeholder="0"
          onCommit={(raw) => {
            const parts = raw.trim().split(/[\s,]+/).filter(Boolean).map((p): NumValue => (p.startsWith("$") ? p : Number.parseFloat(p)));
            if (parts.length === 0) return onCommit(null);
            if (parts.some((p) => typeof p === "number" && !Number.isFinite(p))) return;
            if (parts.length === 1) onCommit(parts[0]);
            else if (parts.length === 2) onCommit([parts[0], parts[1]]);
            else if (parts.length === 4) onCommit([parts[0], parts[1], parts[2], parts[3]]);
          }}
        />
      </Field>
  );
}
