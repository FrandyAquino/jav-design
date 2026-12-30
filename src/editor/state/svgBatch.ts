import { newId } from "../../core/model/id.ts";
import { SvgImportError } from "../../core/model/svgXml.ts";
import { svgImportOp } from "../../core/operations/svgImport.ts";
import { baseName, errorPrefix, IMPORT_GAP, type SvgItem, type SvgPlan } from "./importFiles.ts";

/**
 * Convierte los SVG y los coloca en fila desde `at`. Puro salvo por los ids aleatorios. Lo que falla se
 * cuenta en `errors` y el resto sigue: nada del que falló llega a `ops`.
 */
export function planSvgBatch(items: readonly SvgItem[], at: { x: number; y: number }, taken: Set<string>): SvgPlan {
  const plan: SvgPlan = { ops: [], ids: [], warnings: [], errors: [], end: at.x };
  let x = at.x;
  for (const item of items) {
    try {
      const { op, warnings } = svgImportOp(item.text, { name: item.name ? baseName(item.name) : undefined, x: Math.round(x), y: Math.round(at.y) }, null);
      if (op.op !== "insert") continue;
      const id = newId(taken);
      const node = op.node as Record<string, unknown>;
      node.id = id;
      plan.ops.push(op);
      plan.ids.push(id);
      plan.warnings.push(...warnings);
      x += (typeof node.width === "number" ? node.width : 100) + IMPORT_GAP;
      plan.end = x;
    } catch (err) {
      if (!(err instanceof SvgImportError)) throw err;
      plan.errors.push(errorPrefix(item.name) + err.message);
    }
  }
  return plan;
}
