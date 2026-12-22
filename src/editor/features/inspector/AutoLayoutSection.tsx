import { ArrowDown, ArrowRight, BetweenHorizontalStart, BetweenVerticalStart, Minus, Square, SquareDashed } from "lucide-react";
import type { JavNode, NodeProps, NumValue, Overflow } from "../../../core/model/types.ts";
import { overflowOf, overflowPatch } from "../../../core/model/overflow.ts";
import { sendOps, updateNode } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { isMac } from "../../ui/tooltipModel.ts";
import { OVERFLOW_OPTIONS, inheritedOverflow, overflowNote } from "./overflowOptions.ts";
import { JUSTIFY_OPTIONS, alignOptions } from "./autoLayoutOptions.ts";
import { parseDecimal } from "../../ui/fieldDraft.ts";
import { BoxField, NumberInput, Section, Segmented, SelectInput, Switch, useDraft } from "../../ui/fields.tsx";
import { IconButton } from "./InspectorControls.tsx";

/** «Recortar» encendido sin scroll: el modo que pone el interruptor (el scroll se elige en el menú de debajo). */
const CLIP_ON: Overflow = "hidden";

/**
 * «Auto layout» de un frame (Pen ha4WG · Estado 6): dirección, gap y padding, alinear/justificar, envolver y recortar.
 * «Recortar» es el interruptor de desbordamiento; encendido, el menú de debajo permite pasar a scroll (spec 017).
 */
export function AutoLayoutSection({ id, node }: { id: string; node: JavNode }) {
  const commit = (props: Partial<Record<keyof NodeProps, unknown>>) => updateNode(id, props);
  const doc = useEditor((st) => st.doc);
  const layout = node.layout ?? "none";
  const note = overflowNote(node, isMac());
  const overflow = overflowOf(node);
  const setOverflow = (mode: Overflow) => doc && sendOps([{ op: "update", id, props: overflowPatch(mode, inheritedOverflow(doc, id)) }], "Desbordamiento");
  const clip = (
    <Switch label="Recortar" tip="Recorta lo que se sale del frame" checked={overflow !== "visible"} onChange={(v) => setOverflow(v ? CLIP_ON : "visible")} />
  );
  return (
    <Section
      title="Auto layout"
      action={layout !== "none" && (
        <IconButton title="Quitar auto layout" onClick={() => commit({ layout: null })}>
          <Minus size={12} aria-hidden />
        </IconButton>
      )}
    >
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
          <div className="jav-box-row">
            <NumberInput box label="Gap" icon={layout === "vertical" ? BetweenHorizontalStart : BetweenVerticalStart} suffix="gap" title="Espacio entre hijos" value={node.gap} placeholder="0" onCommit={(v) => commit({ gap: v })} />
            <PaddingInput value={node.padding} onCommit={(v) => commit({ padding: v })} />
          </div>
          <div className="jav-box-row">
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
          </div>
        </>
      )}
      {layout === "none" && <PaddingInput value={node.padding} onCommit={(v) => commit({ padding: v })} />}
      <div className="jav-switch-pair">
        {layout !== "none" && (
          <Switch label="Envolver" tip="Los hijos pasan a otra línea cuando no caben" checked={!!node.wrap} onChange={(v) => commit({ wrap: v || null })} />
        )}
        {clip}
      </div>
      {overflow !== "visible" && (
        <SelectInput
          label="Desbordar"
          value={overflow}
          options={OVERFLOW_OPTIONS.filter((o) => o.value !== "visible")}
          onChange={setOverflow}
        />
      )}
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
  const draft = useDraft(text, (raw) => {
    const parts = raw.trim().split(/[\s,]+/).filter(Boolean).map((p) => (p.startsWith("$") ? p : parseDecimal(p)));
    if (parts.length === 0) return onCommit(null);
    if (!parts.every((p): p is NumValue => p !== null)) return false;
    if (parts.length === 1) onCommit(parts[0]);
    else if (parts.length === 2) onCommit([parts[0], parts[1]]);
    else if (parts.length === 4) onCommit([parts[0], parts[1], parts[2], parts[3]]);
    else return false;
  });
  return (
    <BoxField icon={SquareDashed} suffix="padding" title="Uno, dos o cuatro valores: 16 · 12 24 · 8 16 8 16">
      <input aria-label="Padding" placeholder="0" {...draft} />
    </BoxField>
  );
}
