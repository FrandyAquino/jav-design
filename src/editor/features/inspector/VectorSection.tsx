import { PenTool } from "lucide-react";
import type { JavNode } from "../../../core/model/types.ts";
import { isLocked } from "../../lib/doc.ts";
import { sendOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { Field, Grid, NumberInput, Section, Segmented, SelectInput } from "../../ui/fields.tsx";
import {
  ARROW_OPTIONS,
  CAP_OPTIONS,
  FILL_RULE_OPTIONS,
  FILL_RULE_TIP,
  JOIN_OPTIONS,
  VECTOR_COPY,
  VECTOR_TITLE,
  arrowBatch,
  arrowsNeedStroke,
  capBatch,
  fillRuleBatch,
  hasOpenSubpath,
  innerPercentOf,
  innerRadiusBatch,
  joinBatch,
  pathSummary,
  pointCountBatch,
  pointCountOf,
  type ShapeKind,
  type VectorBatch,
} from "./vectorModel.ts";

/**
 * Sección propia de un vector (spec 020 · D13), tras «Posición y tamaño»: lados o puntas, radio interior, regla de
 * relleno, remates y uniones. Cada cambio es un lote con el nombre de la sección («Polígono», «Estrella»,
 * «Trazado», «Extremos») y solo las claves que cambian.
 * `onEditPoints` entra al modo de edición (Enter); en polígono y estrella convierte antes en trazado.
 */
export function VectorSection({ id, node, onEditPoints }: { id: string; node: JavNode; onEditPoints: () => void }) {
  const kind = node.type as ShapeKind;
  const locked = useEditor((s) => (s.doc ? isLocked(s.doc, id) : false));
  const send = (b: VectorBatch | null) => b && sendOps([{ op: "update", id, props: b.props }], b.label);
  const isPath = kind === "path";
  const open = isPath && hasOpenSubpath(node.paths);
  const hint = isPath && open && arrowsNeedStroke(node) ? VECTOR_COPY.noStroke : null;

  return (
    <Section title={VECTOR_TITLE[kind]}>
      {kind === "polygon" && (
        <NumberInput label="Lados" title={VECTOR_COPY.sidesTip} value={pointCountOf(node)} min={3} max={60} onCommit={(v) => send(pointCountBatch(node, v))} />
      )}
      {kind === "star" && (
        <Grid>
          <NumberInput label="Puntas" title={VECTOR_COPY.sidesTip} value={pointCountOf(node)} min={3} max={60} onCommit={(v) => send(pointCountBatch(node, v))} />
          <NumberInput
            label="Radio interior"
            title={VECTOR_COPY.innerTip}
            value={innerPercentOf(node.innerRadius)}
            min={1}
            max={100}
            percent
            onCommit={(v) => send(innerRadiusBatch(node, v))}
          />
        </Grid>
      )}
      {isPath && (
        <>
          <p className="text-[11px] tabular-nums text-muted">{pathSummary(node.paths)}</p>
          <Segmented
            label="Regla de relleno"
            title={FILL_RULE_TIP}
            value={node.fillRule ?? "nonzero"}
            onChange={(v) => send(fillRuleBatch(v))}
            options={FILL_RULE_OPTIONS.map((o) => ({ value: o.value, label: o.label, title: FILL_RULE_TIP }))}
          />
        </>
      )}
      <button
        type="button"
        aria-keyshortcuts="Enter"
        aria-disabled={locked || undefined}
        data-tip={locked ? "La capa está bloqueada" : undefined}
        onClick={locked ? undefined : onEditPoints}
        className={`flex h-7 items-center justify-center gap-1.5 rounded-md bg-field text-[12px] text-fg transition-colors duration-150 motion-reduce:transition-none ${
          locked ? "cursor-not-allowed opacity-40" : "hover:bg-panel-hi"
        }`}
      >
        <PenTool size={13} aria-hidden /> Editar puntos
      </button>
      {!isPath && <p className="text-[11px] leading-snug text-muted">{VECTOR_COPY.editNote}</p>}

      {open && (
        <>
          <Field label="Inicio" title="Remate del primer punto del trazado">
            <div className="min-w-0 flex-1">
              <SelectInput label="Inicio" value={node.startArrow ?? "none"} options={ARROW_OPTIONS} onChange={(v) => send(arrowBatch("startArrow", v))} />
            </div>
          </Field>
          <Field label="Fin" title="Remate del último punto del trazado">
            <div className="min-w-0 flex-1">
              <SelectInput label="Fin" value={node.endArrow ?? "none"} options={ARROW_OPTIONS} onChange={(v) => send(arrowBatch("endArrow", v))} />
            </div>
          </Field>
          <Field label="Terminación" title="Cómo acaba el borde en los extremos abiertos">
            <div className="min-w-0 flex-1">
              <SelectInput label="Terminación" value={node.strokeCap ?? "butt"} options={CAP_OPTIONS} onChange={(v) => send(capBatch(v))} />
            </div>
          </Field>
        </>
      )}
      <Field label="Uniones" title="Cómo se unen los tramos del borde en las esquinas">
        <div className="min-w-0 flex-1">
          <SelectInput label="Uniones" value={node.strokeJoin ?? "miter"} options={JOIN_OPTIONS} onChange={(v) => send(joinBatch(v))} />
        </div>
      </Field>
      {hint && <p className="text-[11px] leading-snug text-muted">{hint}</p>}
    </Section>
  );
}
