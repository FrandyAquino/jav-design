import { Minus, PanelBottom, PanelLeft, PanelRight, PanelTop, Plus } from "lucide-react";
import { strokesOf } from "../../../core/model/paints.ts";
import { isVector } from "../../../core/model/vector.ts";
import { strokeSides } from "../../../core/render/style.ts";
import type { JavNode, StrokeSide, ThemeModes } from "../../../core/model/types.ts";
import { sendOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { ColorInput, Grid, NumberInput, Section, SelectInput, ToggleGroup, type ToggleOption } from "../../ui/fields.tsx";
import { EyeButton, IconButton } from "./InspectorControls.tsx";
import { FOCUS_ROW, useRemoveFocus } from "./removeFocus.ts";
import { VECTOR_COPY, vectorAlignBlocker } from "./vectorModel.ts";
import {
  STROKE_ALIGN_OPTIONS,
  STROKE_STYLE_OPTIONS,
  addStroke,
  addStrokeBlocker,
  removeStroke,
  setStrokeAlign,
  setStrokeColor,
  setStrokeSides,
  setStrokeStyle,
  setStrokeWidth,
  sidesBlocker,
  styleBlocker,
  toggleStroke,
  type StrokePatch,
} from "./strokeModel.ts";

const SIDE_OPTIONS: ToggleOption<StrokeSide>[] = [
  { value: "top", icon: PanelTop, label: "Borde superior" },
  { value: "right", icon: PanelRight, label: "Borde derecho" },
  { value: "bottom", icon: PanelBottom, label: "Borde inferior" },
  { value: "left", icon: PanelLeft, label: "Borde izquierdo" },
];

/**
 * «Borde» (spec 012 · D): varios bordes, de arriba abajo, con color, grosor, posición, estilo y lados.
 * Lee con `strokesOf` y escribe siempre la forma compacta (un borde = objeto), lote «Borde».
 */
export function StrokeSection({ id, node, modes }: { id: string; node: JavNode; modes: ThemeModes }) {
  const doc = useEditor((s) => s.doc)!;
  const strokes = strokesOf(node.stroke);
  const commit = (stroke: StrokePatch) => sendOps([{ op: "update", id, props: { stroke } }], "Borde");
  const full = addStrokeBlocker(node.stroke);
  const removal = useRemoveFocus(node.stroke);
  // Vectores (spec 020 · D13): trazado, polígono y estrella llevan el borde siempre centrado y sin lados.
  const vector = isVector(node);

  return (
    <Section
      title="Borde"
      action={
        <>
          <span role="status" aria-live="polite" className="sr-only">
            {removal.announcement}
          </span>
          <IconButton title="Añadir borde" focusRole="add" disabled={full} onClick={() => commit(addStroke(node.stroke, doc))}>
            <Plus size={12} aria-hidden />
          </IconButton>
        </>
      }
    >
      {strokes.map((s, i) => {
        const hidden = s.visible === false;
        const locked = vector ? VECTOR_COPY.sidesLocked : sidesBlocker(s);
        const n = strokes.length > 1 ? ` ${i + 1}` : "";
        return (
          <div key={i} {...{ [FOCUS_ROW]: i }} role="group" aria-label={`Borde${n}`} className={`flex flex-col gap-2 ${i > 0 ? "border-t border-line/60 pt-2" : ""}`}>
            <div className="flex min-w-0 items-center gap-1">
              <div className={`min-w-0 flex-1 transition-opacity duration-150 motion-reduce:transition-none ${hidden ? "opacity-50" : ""}`}>
                <ColorInput modes={modes} value={s.color} allowEmpty={false} onCommit={(v) => v && commit(setStrokeColor(node.stroke, i, v))} />
              </div>
              <EyeButton hidden={hidden} noun="borde" onClick={() => commit(toggleStroke(node.stroke, i))} />
              <IconButton
                title="Quitar borde"
                focusRole="remove"
                onClick={() => {
                  removal.arm(i, strokes.length, "Borde quitado");
                  commit(removeStroke(node.stroke, i));
                }}
              >
                <Minus size={12} aria-hidden />
              </IconButton>
            </div>
            <Grid>
              <NumberInput label="W" title="Grosor del borde" value={s.width} onCommit={(v) => v !== null && commit(setStrokeWidth(node.stroke, i, v))} />
              <SelectInput
                label="Posición del borde"
                value={vector ? "center" : (s.align ?? "inside")}
                options={STROKE_ALIGN_OPTIONS}
                blocker={vector ? vectorAlignBlocker : undefined}
                onChange={(v) => commit(setStrokeAlign(node.stroke, i, v))}
              />
            </Grid>
            <Grid>
              <SelectInput
                label="Estilo del borde"
                value={s.style ?? "solid"}
                options={STROKE_STYLE_OPTIONS}
                blocker={(v) => styleBlocker(strokes, i, v)}
                onChange={(v) => commit(setStrokeStyle(node.stroke, i, v))}
              />
              {/* Discontinuo: los lados siguen a la vista pero no se pueden tocar; el motivo sale en cada lado. */}
              <ToggleGroup
                label="Lados del borde"
                value={strokeSides(s)}
                options={SIDE_OPTIONS}
                disabled={locked}
                requiredTitle="Debe quedar un lado; para quitar el borde usa −"
                onChange={(sides) => commit(setStrokeSides(node.stroke, i, sides))}
              />
            </Grid>
          </div>
        );
      })}
    </Section>
  );
}
