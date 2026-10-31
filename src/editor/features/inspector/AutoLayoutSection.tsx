import { ArrowDown, ArrowRight, Square } from "lucide-react";
import type { JavNode, NodeProps, NumValue } from "../../../core/model/types.ts";
import { overflowOf, overflowPatch } from "../../../core/model/overflow.ts";
import { sendOps, updateNode } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { isMac } from "../../ui/tooltipModel.ts";
import { OVERFLOW_OPTIONS, inheritedOverflow, overflowNote } from "./overflowOptions.ts";
import { JUSTIFY_OPTIONS, alignOptions } from "./autoLayoutOptions.ts";
import { Field, Grid, NumberInput, Section, Segmented, SelectInput, Switch, TextInput } from "../../ui/fields.tsx";

/** «Auto layout» de un frame: dirección, gap, padding, alineación, envolver y desbordamiento. */
export function AutoLayoutSection({ id, node }: { id: string; node: JavNode }) {
  const commit = (props: Partial<Record<keyof NodeProps, unknown>>) => updateNode(id, props);
  const doc = useEditor((st) => st.doc);
  const layout = node.layout ?? "none";
  const note = overflowNote(node, isMac());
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
              options={alignOptions(layout, node.align)}
            />
            <SelectInput
              label="Justificar"
              value={node.justify ?? "start"}
              onChange={(v) => commit({ justify: v })}
              options={JUSTIFY_OPTIONS}
            />
          </Grid>
          <Switch label="Envolver" tip="Los hijos pasan a otra línea cuando no caben" checked={!!node.wrap} onChange={(v) => commit({ wrap: v || null })} />
        </>
      )}
      {layout === "none" && <PaddingInput value={node.padding} onCommit={(v) => commit({ padding: v })} />}
      <SelectInput
        label="Desbordar"
        value={overflowOf(node)}
        options={OVERFLOW_OPTIONS}
        // Un lote con nombre; `inherited` evita que «Sin recortar» en un hijo de instancia deje un recorte del componente.
        onChange={(mode) => doc && sendOps([{ op: "update", id, props: overflowPatch(mode, inheritedOverflow(doc, id)) }], "Desbordamiento")}
      />
      {note && (
        <p className="text-[11px] leading-snug text-muted">
          {note.parts.map((p, i) =>
            typeof p === "string" ? (
              p
            ) : (
              <kbd key={i} className="rounded border border-line px-1 font-mono text-[11px] text-muted-hi">
                {p.key}
              </kbd>
            ),
          )}
        </p>
      )}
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
