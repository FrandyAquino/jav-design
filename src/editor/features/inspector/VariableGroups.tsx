import { ChevronDown } from "lucide-react";
import { memo, useId, useState } from "react";
import type { Variable } from "../../../core/model/types.ts";
import { barWidth, groupMax, groupRows, groupSummary, scaleKind, varPath, type Entry, type VarGroup } from "./variableGroups.ts";
import { VariableCell } from "./VariableCell.tsx";
import { NameCell } from "./VariableTable.tsx";

/**
 * Variables sin tema agrupadas por prefijo (Pen ha4WG · Estado 9): cabecera plegable con recuento, y por fila nombre y
 * descripción, «Escala» (barra proporcional, «AVA» con el tracking o «Aa» con el peso) y el valor editable.
 */
export function VariableGroups({ rows }: { rows: Entry[] }) {
  return (
    <>
      {groupRows(rows).map((g) => (
        <GroupBlock key={g.id} group={g} />
      ))}
    </>
  );
}

function GroupBlock({ group }: { group: VarGroup }) {
  const [open, setOpen] = useState(true);
  const bodyId = useId();
  const max = groupMax(group.rows);
  const title = group.title || "Sin grupo";
  return (
    <section className="jav-var-group" aria-label={title} data-collapsed={!open || undefined}>
      <button type="button" className="jav-var-group-head" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
        <ChevronDown size={13} aria-hidden />
        <span className="jav-var-group-title">{title}</span>
        <span className="jav-var-group-summary">{groupSummary(group.rows, open)}</span>
      </button>
      {open && (
        <div id={bodyId} className="jav-var-group-body">
          {group.rows.map(([name, v]) => (
            <Row key={name} name={name} variable={v} group={group.key} max={max} />
          ))}
        </div>
      )}
    </section>
  );
}

const Row = memo(function Row({ name, variable, group, max }: { name: string; variable: Variable; group: string; max: number }) {
  const kind = scaleKind(group, variable.type);
  const value = typeof variable.value === "number" ? variable.value : null;
  return (
    <div className="jav-var-row group" data-variable-row={name}>
      <div className="jav-var-text">
        <NameCell name={name} variable={variable} label={varPath(name).label} row />
      </div>
      <div className="jav-var-scale" aria-hidden>
        {value !== null && kind === "bar" && <span className="jav-var-bar" style={{ width: barWidth(value, max) }} />}
        {/* Muestra exagerada al doble: a 13 px un tracking de 0,6 apenas se distingue del normal. */}
        {value !== null && kind === "tracking" && <span className="jav-var-sample" style={{ letterSpacing: value * 2 }}>AVA</span>}
        {value !== null && kind === "weight" && <span className="jav-var-sample" style={{ fontWeight: value }}>Aa</span>}
      </div>
      <div className="jav-var-cell">
        <VariableCell name={name} variable={variable} axis={null} mode={null} variant="row" />
      </div>
    </div>
  );
});
