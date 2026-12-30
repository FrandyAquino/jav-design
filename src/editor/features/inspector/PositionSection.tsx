import { useLayoutEffect, useState } from "react";
import type { JavNode, NodeProps } from "../../../core/model/types.ts";
import { defaultSize } from "../../../core/render/style.ts";
import { locate } from "../../../core/model/tree.ts";
import { isAbsolute } from "../../lib/doc.ts";
import { nodeEl } from "../../lib/dom.ts";
import { updateNode } from "../../services/net.ts";
import { commitSize, flowPosition, setAbsolute } from "../../state/constraintActions.ts";
import { useEditor } from "../../state/store.ts";
import { BoxField, NumberInput, Section, SizeInput, Switch } from "../../ui/fields.tsx";
import { showAbsoluteSwitch } from "./layoutChildModel.ts";
import { AlignInParentRow } from "./AlignRow.tsx";
import { SizeLimitsRow } from "./SizeLimitsRow.tsx";
import { TransformRow } from "./TransformRow.tsx";
import { isShape } from "./vectorModel.ts";

const ABSOLUTE_TIP = "Fuera del flujo del auto layout: se coloca con X e Y y no empuja a las demás capas";
const GROUP_SIZE_TIP = "Cambiar el tamaño escala su contenido";
const FLOW_TIP = "En auto layout la posición la decide el contenedor. Activa «Posición absoluta» para moverla con X e Y";

/**
 * «Posición y tamaño» (Pen ha4WG · Estado 6): posición absoluta, X/Y, W/H con su modo, mín./máx. y rotación con voltear.
 * Un hijo de auto layout sin posición absoluta enseña su posición medida en solo lectura (atenuada), como el diseño.
 */
export function PositionSection({ id, node, source }: { id: string; node: JavNode; source: JavNode | undefined }) {
  const doc = useEditor((s) => s.doc)!;
  const located = locate(doc, id);
  const commit = (props: Partial<Record<keyof NodeProps, unknown>>) => updateNode(id, props);
  const el = nodeEl(id);
  const measuredW = el ? el.offsetWidth : 0;
  const measuredH = el ? el.offsetHeight : 0;
  const absolute = isAbsolute(doc, id);
  const switchable = showAbsoluteSwitch(doc, id);
  // Hijo de un grupo: sin «Llenar» (no hay caja que llenar).
  const inGroup = located?.parent?.type === "group";
  const isGroup = node.type === "group";
  const vector = isShape(node.type);
  const size = (axis: "width" | "height") => node[axis];
  const inFlow = !absolute && switchable;
  // Se mide tras el commit (el DOM ya refleja esta revisión) y con el mismo criterio que `setAbsolute`: el valor que se
  // ve es exactamente el que se guardará al activar «Posición absoluta».
  const [flow, setFlow] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const next = inFlow ? flowPosition(id) : null;
    setFlow((prev) => (prev?.x === next?.x && prev?.y === next?.y ? prev : next));
  }, [doc, id, inFlow]);

  return (
    <Section title="Posición y tamaño">
      {switchable && <Switch label="Posición absoluta" tip={ABSOLUTE_TIP} checked={source?.absolute === true} onChange={(v) => setAbsolute(id, v)} />}
      <AlignInParentRow id={id} />
      {absolute && (
        <div className="jav-box-row">
          <NumberInput box label="X" value={node.x ?? 0} onCommit={(v) => typeof v === "number" && commit({ x: v })} />
          <NumberInput box label="Y" value={node.y ?? 0} onCommit={(v) => typeof v === "number" && commit({ y: v })} />
        </div>
      )}
      {inFlow && flow && (
        <div className="jav-box-row">
          {(["x", "y"] as const).map((axis) => (
            <BoxField key={axis} prefix={axis.toUpperCase()} title={FLOW_TIP} className="jav-box-computed">
              <input readOnly aria-label={axis.toUpperCase()} aria-description={FLOW_TIP} value={flow[axis]} />
            </BoxField>
          ))}
        </div>
      )}
      {isGroup || vector ? (
        <>
          <div className="jav-box-row">
            {(["width", "height"] as const).map((axis) => (
              <NumberInput
                box
                key={axis}
                label={axis === "width" ? "W" : "H"}
                title={isGroup ? GROUP_SIZE_TIP : undefined}
                value={Math.round(vector && typeof size(axis) === "number" ? (size(axis) as number) : axis === "width" ? measuredW : measuredH)}
                onCommit={(v) => typeof v === "number" && commitSize(id, axis, v)}
              />
            ))}
          </div>
          {vector && <SizeLimitsRow id={id} node={node} />}
        </>
      ) : (
        <>
          <SizeInput box label="W" value={node.width ?? defaultSize(node, "width")} measured={measuredW} noFill={inGroup} onCommit={(v) => commitSize(id, "width", v)} />
          <SizeInput box label="H" value={node.height ?? defaultSize(node, "height")} measured={measuredH} noFill={inGroup} onCommit={(v) => commitSize(id, "height", v)} />
          <SizeLimitsRow id={id} node={node} />
        </>
      )}
      <TransformRow id={id} node={node} />
    </Section>
  );
}
