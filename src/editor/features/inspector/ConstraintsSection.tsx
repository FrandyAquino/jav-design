import type { JavNode } from "../../../core/model/types.ts";
import { updateNode } from "../../services/net.ts";
import { Field, Grid, Section, SelectInput } from "../../ui/fields.tsx";
import { CONSTRAINT_X_OPTIONS, CONSTRAINT_Y_OPTIONS, constraintPatch } from "./layoutChildModel.ts";

/** «Restricciones» de una capa libre dentro de un frame: qué hace al redimensionar el frame en el editor (spec 015 · D5). */
export function ConstraintsSection({ id, node }: { id: string; node: JavNode }) {
  return (
    <Section title="Restricciones">
      <Grid>
        {/* Etiqueta de una letra como X/Y y W/H; el nombre completo va en el disparador (`label` del menú). */}
        <Field label="H">
          <div className="min-w-0 flex-1">
            <SelectInput
              label="Restricción horizontal"
              value={node.constraintX ?? "left"}
              options={CONSTRAINT_X_OPTIONS}
              onChange={(v) => updateNode(id, constraintPatch("x", v))}
            />
          </div>
        </Field>
        <Field label="V">
          <div className="min-w-0 flex-1">
            <SelectInput
              label="Restricción vertical"
              value={node.constraintY ?? "top"}
              options={CONSTRAINT_Y_OPTIONS}
              onChange={(v) => updateNode(id, constraintPatch("y", v))}
            />
          </div>
        </Field>
      </Grid>
      <p className="text-[11px] leading-snug text-muted">Al redimensionar el frame en el editor.</p>
    </Section>
  );
}
