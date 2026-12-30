import { ArrowDown, ArrowRight, BetweenHorizontalStart, BetweenVerticalStart, Minus, Square, SquareDashed } from "lucide-react";
import { useEffect, useRef } from "react";
import type { JavNode, NodeProps, NumValue, Overflow } from "../../../core/model/types.ts";
import { overflowOf, overflowPatch } from "../../../core/model/overflow.ts";
import { sendOps, updateNode } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { isMac } from "../../ui/tooltipModel.ts";
import { OVERFLOW_OPTIONS, inheritedOverflow, overflowNote } from "./overflowOptions.ts";
import { JUSTIFY_OPTIONS, alignOptions } from "./autoLayoutOptions.ts";
import { BoxField, NumberInput, Section, Segmented, SelectInput, Switch, useDraft } from "../../ui/fields.tsx";
import { parseNumberDraft, parseNumValueDraft, stepDraft } from "../../ui/numberDraft.ts";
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
  // «Quitar auto layout» se desmonta al llegar el documento: el foco pasa a la dirección elegida («Libre»).
  const refocus = useRef<Element | null>(null);
  useEffect(() => {
    const section = refocus.current;
    if (!section || layout !== "none") return;
    refocus.current = null;
    section.querySelector<HTMLElement>("[role=radio][aria-checked=true], .jav-section-toggle")?.focus();
  }, [layout]);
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
        <IconButton
          title="Quitar auto layout"
          onClick={() => {
            refocus.current = document.activeElement?.closest(".jav-panel-section") ?? null;
            commit({ layout: null });
          }}
        >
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
            <NumberInput box label="Gap" icon={layout === "vertical" ? BetweenHorizontalStart : BetweenVerticalStart} suffix="gap" title="Espacio entre hijos" value={node.gap} placeholder="0" clearable onCommit={(v) => commit({ gap: v })} />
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

function PaddingInput({ value, onCommit }: { value: NodeProps["padding"]; onCommit: (v: NodeProps["padding"] | null) => void | boolean }) {
  const text = value === undefined ? "" : Array.isArray(value) ? value.join(" ") : String(value);
  const draft = useDraft(
    text,
    (raw) => {
      // Valores separados por espacios o «, » con espacio (sin espacio, la coma es decimal: «1,5»). Una parte que no es un número completo ni una
      // `$variable`, o un número de partes distinto de 1, 2 o 4, se rechaza y el campo vuelve al guardado.
      const parts = raw.trim().split(/\s*,\s+|\s+/).filter(Boolean).map((part, _i, all) => parseNumValueDraft(part, all.length === 1 ? parseNumberDraft(text) : null));
      if (parts.length === 0) return onCommit(null);
      if (parts.some((p) => p === null)) return false;
      const ok = parts as NumValue[];
      if (ok.join(" ") === text) return false;
      if (ok.length === 1) return onCommit(ok[0]);
      if (ok.length === 2) return onCommit([ok[0], ok[1]]);
      if (ok.length === 4) return onCommit([ok[0], ok[1], ok[2], ok[3]]);
      return false;
    },
    // ↑/↓ solo con un valor único (compuesto: no hay un número que ajustar); padding nunca baja de 0.
    // El paso se envía aunque vuelva al guardado (↑ y ↓ antes de la primera confirmación).
    { step: (d, key, mods) => stepDraft(d, text, "0", key, mods, { min: 0 }), stepCommit: (v) => onCommit(Number(v)) },
  );
  const now = parseNumberDraft(draft.value);
  return (
    <BoxField scrub icon={SquareDashed} suffix="padding" title="Uno, dos o cuatro valores: 16 · 12 24 · 8 16 8 16">
      <input aria-label="Padding" placeholder="0" inputMode="decimal" {...(now !== null || draft.value.trim() === "" ? { role: "spinbutton", "aria-valuenow": now ?? 0, "aria-valuemin": 0 } : {})} {...draft} />
    </BoxField>
  );
}
