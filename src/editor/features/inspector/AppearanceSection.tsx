import { SquareRoundCorner } from "lucide-react";
import { useState } from "react";
import type { BlendMode, JavNode, NodeProps } from "../../../core/model/types.ts";
import { sendOps, updateNode } from "../../services/net.ts";
import { Field, Grid, NumberInput, Section, SelectInput } from "../../ui/fields.tsx";
import { CORNER_FIELDS, cornersOf, independent, joinCorners, opacityPatch, setCorner, sharedRadius } from "./appearanceModel.ts";
import { LinkField } from "./LinkField.tsx";
import { BLEND_OPTIONS } from "./paintModel.ts";
import { hasRadius, isShape } from "./vectorModel.ts";

/**
 * «Apariencia» (spec 012 · F): radio (común o por esquina), opacidad, modo de fusión y enlace del frame. En un grupo,
 * solo opacidad y fusión (spec 016 · D7).
 * Las esquinas independientes se recuerdan mientras el nodo esté seleccionado (el Inspector se monta por id):
 * igualar las cuatro compacta `radius` a un número sin cerrar los cuatro campos.
 */
export function AppearanceSection({ id, node }: { id: string; node: JavNode }) {
  const commit = (props: Partial<Record<keyof NodeProps, unknown>>) => updateNode(id, props);
  // Un grupo no tiene caja propia (spec 016 · D7): solo opacidad y fusión.
  // Vectores: «Radio» solo en polígono y estrella (un solo valor); un trazado libre no tiene esquinas (spec 020 · D13).
  const vector = isShape(node.type);
  const rounded = vector ? hasRadius(node.type) : node.type !== "text" && node.type !== "icon" && node.type !== "ellipse" && node.type !== "group";
  const [split, setSplit] = useState(() => !vector && independent(node.radius));
  const corners = cornersOf(node.radius);

  const toggleSplit = () => {
    if (split) {
      // Apagar: un solo radio, el de la esquina superior izquierda (si había esquinas distintas).
      const joined = joinCorners(node.radius);
      if (Array.isArray(node.radius)) commit({ radius: joined });
    }
    setSplit(!split);
  };

  const radius = sharedRadius(node.radius);
  // Plegada por defecto (Pen ha4WG · Estado 6): el resumen dice lo esencial sin abrirla.
  const summary = `${Math.round((node.opacity ?? 1) * 100)} %${rounded ? ` · radio ${radius === undefined && node.radius !== undefined ? "mixto" : (radius ?? 0)}` : ""}`;
  return (
    <Section title="Apariencia" defaultOpen={false} summary={summary}>
      <Grid>
        {rounded && (
          <div className="flex min-w-0 items-center gap-1">
            <div className="min-w-0 flex-1">
              <NumberInput
                label="Radio"
                title={split ? "Radio de las cuatro esquinas" : "Radio de esquina"}
                value={sharedRadius(node.radius)}
                placeholder={sharedRadius(node.radius) === undefined && node.radius !== undefined ? "Mixto" : "0"}
                clearable
                onCommit={(v) => commit({ radius: v })}
              />
            </div>
            {!vector && (
            <button
              type="button"
              aria-label="Esquinas independientes"
              aria-pressed={split}
              data-tip="Esquinas independientes"
              onClick={toggleSplit}
              className={`grid size-6 shrink-0 place-items-center rounded-md transition-colors duration-150 motion-reduce:transition-none ${
                split ? "bg-accent/15 text-accent-soft" : "text-muted hover:bg-panel-hi hover:text-fg"
              }`}
            >
              <SquareRoundCorner size={12} aria-hidden />
            </button>
            )}
          </div>
        )}
        <NumberInput
          label="Opacidad"
          title="Opacidad en %"
          value={Math.round((node.opacity ?? 1) * 100)}
          min={0}
          max={100}
          percent
          onCommit={(v) => {
            if (typeof v !== "number") return;
            const next = opacityPatch(v);
            if (next !== undefined) commit({ opacity: next });
          }}
        />
      </Grid>
      {rounded && !vector && split && (
        <div role="group" aria-label="Radio por esquina" className="grid grid-cols-2 gap-2">
          {CORNER_FIELDS.map((f) => (
            <NumberInput
              key={f.label}
              label={f.label}
              title={f.title}
              value={corners[f.index]}
              placeholder="0"
              clearable
              onCommit={(v) => commit({ radius: setCorner(node.radius, f.index, v) })}
            />
          ))}
        </div>
      )}
      <Field label="Fusión" title="Modo de fusión con lo que hay debajo">
        <div className="min-w-0 flex-1">
          <SelectInput<BlendMode>
            label="Modo de fusión"
            value={node.blendMode ?? "normal"}
            options={[...BLEND_OPTIONS]}
            onChange={(v) => sendOps([{ op: "update", id, props: { blendMode: v === "normal" ? null : v } }], "Fusión")}
          />
        </div>
      </Field>
      {node.type === "frame" && <LinkField value={node.href} onCommit={(href) => sendOps([{ op: "update", id, props: { href } }], "Enlace")} />}
    </Section>
  );
}
