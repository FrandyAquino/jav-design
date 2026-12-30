import { Suspense, lazy, useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { SquareDashed, TextAlignCenter, TextAlignEnd, TextAlignStart, Trash2 } from "lucide-react";
import type { BlendMode, NodeProps } from "../../../core/model/types.ts";
import { maskProblem } from "../../../core/operations/mask.ts";
import { maskKeys, applyAsMask } from "../../state/maskActions.ts";
import { nodeEl } from "../../lib/dom.ts";
import { locateInEditor } from "../../lib/documentLookup.ts";
import { deleteSelection } from "../../state/actions.ts";
import { commitSizeMany, updateMany } from "../../state/constraintActions.ts";
import { useEditor } from "../../state/store.ts";
import { ColorInput, Field, Grid, NumberInput, Section, Segmented, SelectInput } from "../../ui/fields.tsx";
import { AlignRow } from "./AlignRow.tsx";
import { BooleanRow, hasBooleanShapes } from "./BooleanRow.tsx";
import { opacityPatch } from "./appearanceModel.ts";
import { MIXED, MIXED_LABEL, multiState, placeholderOf, sharedNumber, sharedRadius, sharedValue, shown } from "./multiModel.ts";
import { BLEND_OPTIONS } from "./paintModel.ts";
import { formatRotation, parseRotation, rotationOf, rotationProp, stepRotation } from "./rotationInput.ts";
import { weightOptions } from "./textSectionModel.ts";

const SemanticsSection = lazy(() => import("./SemanticsSection.tsx"));

/**
 * «Usar como máscara» (spec 023): sin poder sigue enfocable (`aria-disabled`) y dice el motivo; activarlo no hace nada.
 * `h-8` como «Borrar selección», el botón a todo el ancho que tiene justo debajo.
 */
function UseMaskButton({ problem }: { problem: string | null }) {
  return (
    <button
      type="button"
      aria-keyshortcuts={maskKeys()}
      aria-disabled={problem ? true : undefined}
      data-tip={problem ?? undefined}
      onClick={() => {
        if (!problem) applyAsMask();
      }}
      className={`flex h-8 items-center justify-center gap-1.5 rounded-md bg-field text-[12px] text-fg transition-colors duration-150 motion-reduce:transition-none ${
        problem ? "cursor-not-allowed opacity-40" : "hover:bg-panel-hi"
      }`}
    >
      <SquareDashed size={13} aria-hidden /> Usar como máscara
    </button>
  );
}

const WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900];
type Align = NonNullable<NodeProps["textAlign"]>;

/**
 * Inspector con ≥ 2 capas (spec 016 · D7): lo común a todas con «Mixto» donde difieren. Cada cambio es un solo lote
 * «Editar selección» (un ⌘Z) y vaciar un campo no envía nada. Bordes, efectos y auto layout siguen siendo capa a capa.
 */
export function MultiInspector({ ids: selected }: { ids: string[] }) {
  const doc = useEditor((s) => s.doc)!;
  const { ids, nodes, summary, sections } = useMemo(() => multiState(doc, selected), [doc, selected]);
  const set = (props: Partial<Record<keyof NodeProps, unknown>>) => updateMany(ids, props);

  const x = sharedValue(nodes, "x");
  const y = sharedValue(nodes, "y");
  const els = ids.map((id) => nodeEl(id));
  const measured = els.every(Boolean);
  const w = measured ? sharedNumber(els.map((el) => el!.offsetWidth)) : MIXED;
  const h = measured ? sharedNumber(els.map((el) => el!.offsetHeight)) : MIXED;
  const rotationRaw = sharedValue(nodes, "rotation");
  const rotation = rotationRaw === MIXED ? MIXED : rotationOf(rotationRaw);
  const opacity = sharedValue(nodes, "opacity");
  const radius = sharedRadius(nodes);
  const blend = sharedValue(nodes, "blendMode");
  const fill = sharedValue(nodes, "fill");
  const simpleFill = typeof fill === "string" ? fill : undefined;
  const fontSize = sharedValue(nodes, "fontSize");
  const fontWeight = sharedValue(nodes, "fontWeight");
  const weight = typeof fontWeight === "number" ? fontWeight : null;
  const color = sharedValue(nodes, "color");
  const align = sharedValue(nodes, "textAlign");

  const size = (axis: "width" | "height") => (v: unknown) => typeof v === "number" && commitSizeMany(ids, axis, v);

  return (
    <div className="animate-fade-in motion-reduce:animate-none">
      <Section title={`${ids.length} capas seleccionadas`}>
        <p className="-mt-1.5 line-clamp-2 break-words text-[11px] text-muted" title={summary}>
          {summary}
        </p>
        <AlignRow />
        {hasBooleanShapes(doc, ids, locateInEditor) && <BooleanRow />}
        <UseMaskButton problem={maskProblem(doc, selected, locateInEditor)} />
        <button
          type="button"
          className="flex h-8 items-center justify-center gap-1.5 rounded-md bg-field text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none"
          onClick={() => deleteSelection()}
        >
          <Trash2 size={13} /> Borrar selección
        </button>
      </Section>

      <Section title="Posición y tamaño">
        {sections.position && (
          <Grid>
            <NumberInput label="X" value={shown(x)} placeholder={placeholderOf(x)} onCommit={(v) => typeof v === "number" && set({ x: v })} />
            <NumberInput label="Y" value={shown(y)} placeholder={placeholderOf(y)} onCommit={(v) => typeof v === "number" && set({ y: v })} />
          </Grid>
        )}
        <Grid>
          <NumberInput label="W" value={shown(w)} placeholder={placeholderOf(w)} onCommit={size("width")} />
          <NumberInput label="H" value={shown(h)} placeholder={placeholderOf(h)} onCommit={size("height")} />
        </Grid>
        <RotationField value={rotation} onCommit={(deg) => set({ rotation: rotationProp(deg) })} />
      </Section>

      <Section title="Apariencia">
        <Grid>
          {sections.radius && (
            <NumberInput
              label="Radio"
              title="Radio de las cuatro esquinas"
              value={radius === MIXED || Array.isArray(radius) ? undefined : radius}
              placeholder={radius === MIXED ? MIXED_LABEL : "0"}
              onCommit={(v) => v !== null && set({ radius: v })}
            />
          )}
          <NumberInput
            label="Opacidad"
            title="Opacidad en %"
            value={opacity === MIXED ? undefined : Math.round((opacity ?? 1) * 100)}
            placeholder={placeholderOf(opacity)}
            onCommit={(v) => {
              if (typeof v !== "number") return;
              const next = opacityPatch(v);
              if (next !== undefined) set({ opacity: next });
            }}
          />
        </Grid>
        <Field label="Fusión" title="Modo de fusión con lo que hay debajo">
          <div className="min-w-0 flex-1">
            <SelectInput<BlendMode>
              label="Modo de fusión"
              value={blend === MIXED ? null : (blend ?? "normal")}
              placeholder={MIXED_LABEL}
              options={[...BLEND_OPTIONS]}
              onChange={(v) => set({ blendMode: v === "normal" ? null : v })}
            />
          </div>
        </Field>
      </Section>

      {sections.fill && (
        <Section
          title="Relleno"
          action={
            <button
              type="button"
              aria-label={`Quitar relleno de ${ids.length} capas`}
              onClick={() => set({ fill: null })}
              className="-mr-1 h-6 rounded-sm px-1 text-[11px] text-accent-soft transition-colors duration-150 hover:underline motion-reduce:transition-none"
            >
              Quitar relleno
            </button>
          }
        >
          <ColorInput
            value={simpleFill}
            placeholder={fill === MIXED || (fill !== undefined && simpleFill === undefined) ? MIXED_LABEL : "Sin relleno"}
            onCommit={(v) => v && set({ fill: v })}
          />
        </Section>
      )}

      {sections.text && (
        <Section title="Texto">
          <Grid>
            <NumberInput
              label="Tamaño"
              title="Tamaño de la fuente"
              value={shown(fontSize)}
              placeholder={placeholderOf(fontSize)}
              onCommit={(v) => v !== null && set({ fontSize: v })}
            />
            <Field label="Peso" title="Peso de la fuente">
              <div className="min-w-0 flex-1">
                <SelectInput
                  label="Peso de la fuente"
                  value={weight === null ? null : String(weight)}
                  placeholder={fontWeight === MIXED ? MIXED_LABEL : String(fontWeight ?? "")}
                  options={weightOptions(WEIGHTS, weight ?? Number.NaN)}
                  onChange={(v) => set({ fontWeight: Number(v) })}
                />
              </div>
            </Field>
          </Grid>
          <ColorInput value={shown(color)} placeholder={color === MIXED ? MIXED_LABEL : "Heredado"} onCommit={(v) => v && set({ color: v })} />
          <Segmented<Align>
            label={align === MIXED ? "Alineación del texto: mixta" : "Alineación del texto"}
            title={align === MIXED ? MIXED_LABEL : undefined}
            value={align === MIXED ? null : (align ?? "left")}
            onChange={(v) => set({ textAlign: v === "left" ? null : v })}
            options={[
              { value: "left", label: <TextAlignStart size={12} aria-hidden />, title: "Izquierda" },
              { value: "center", label: <TextAlignCenter size={12} aria-hidden />, title: "Centro" },
              { value: "right", label: <TextAlignEnd size={12} aria-hidden />, title: "Derecha" },
            ]}
          />
        </Section>
      )}

      <Suspense fallback={null}><SemanticsSection ids={ids} /></Suspense>

      <p className="px-4 py-3 text-[11px] text-muted">Bordes, efectos y auto layout se editan capa a capa.</p>
    </div>
  );
}

/**
 * «Rotación» con varias capas: mismo formato y parseo que el campo de una sola capa (`0°`, `45`, `-12.5°`);
 * con ángulos distintos sale vacío con «Mixto». Texto inválido o vacío no envía nada. ↑/↓ (±1°, Mayús ±15°)
 * solo con un ángulo común: con «Mixto» no hay de dónde partir.
 */
function RotationField({ value, onCommit }: { value: number | typeof MIXED; onCommit: (deg: number) => void }) {
  const mixed = value === MIXED;
  const shownText = mixed ? "" : formatRotation(value);
  const [draft, setDraft] = useState(shownText);
  useEffect(() => setDraft(shownText), [shownText]);

  const write = (deg: number) => {
    if (!mixed && deg === value) return;
    onCommit(deg);
  };
  const confirm = () => {
    if (draft === shownText) return;
    const parsed = parseRotation(draft);
    if (parsed === null) return setDraft(shownText);
    setDraft(formatRotation(parsed));
    write(parsed);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") e.currentTarget.blur();
    else if (e.key === "Escape") {
      setDraft(shownText);
      const el = e.currentTarget;
      requestAnimationFrame(() => el.blur());
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      // ↑/↓ son del campo: no mueven las capas en el canvas.
      e.preventDefault();
      e.stopPropagation();
      const base = parseRotation(draft) ?? (mixed ? null : value);
      if (base === null) return;
      const next = stepRotation(base, e.key, e.shiftKey);
      setDraft(formatRotation(next));
      write(next);
    }
  };

  return (
    <Field label="Rotación" title="Grados, en el sentido de las agujas del reloj. Cada capa gira sobre su centro">
      <input
        className="jav-field tabular-nums"
        inputMode="decimal"
        aria-label="Rotación"
        placeholder={mixed ? MIXED_LABEL : undefined}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={confirm}
        onKeyDown={onKeyDown}
      />
    </Field>
  );
}
