import { SquaresExclude, SquaresIntersect, SquaresSubtract, SquaresUnite, type LucideIcon } from "lucide-react";
import { useMemo } from "react";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { SHAPE_TYPES, booleanProblem, type BooleanOperation } from "../../../core/operations/booleanCheck.ts";
import { useEditor } from "../../state/store.ts";
import { useDeferredSelection } from "../../state/deferredSelection.ts";
import { booleanSelection } from "../../state/vectorActions.ts";

const ACTIONS: { op: BooleanOperation; label: string; keys: string; Icon: LucideIcon }[] = [
  { op: "union", label: "Unir selección", keys: "Alt+Shift+U", Icon: SquaresUnite },
  { op: "subtract", label: "Restar selección", keys: "Alt+Shift+S", Icon: SquaresSubtract },
  { op: "intersect", label: "Intersecar selección", keys: "Alt+Shift+I", Icon: SquaresIntersect },
  { op: "exclude", label: "Excluir selección", keys: "Alt+Shift+X", Icon: SquaresExclude },
];

/** ¿Hay al menos dos formas en la selección? Sin ellas (solo textos, frames…) la fila no tiene sentido. */
export function hasBooleanShapes(doc: JavDocument, ids: readonly string[], locateNode: typeof locate = locate): boolean {
  let count = 0;
  for (const id of ids) if (SHAPE_TYPES.has(locateNode(doc, id)?.node.type ?? "") && ++count >= 2) return true;
  return false;
}

/**
 * «Combinar formas» (spec 020 · D13): las cuatro booleanas sobre la selección. Un botón que no aplica sigue
 * enfocable (`aria-disabled`) y dice el motivo exacto de `booleanProblem` en su tooltip; activarlo no hace nada.
 */
export function BooleanRow() {
  const doc = useEditor((s) => s.doc);
  const selection = useDeferredSelection();
  const problem = useMemo(() => (doc ? booleanProblem(doc, selection) : "Sin documento"), [doc, selection]);

  return (
    <div role="group" aria-label="Combinar formas" className="flex items-center gap-1">
      <span className="mr-1 text-[11px] text-muted">Combinar</span>
      {ACTIONS.map(({ op, label, keys, Icon }) => (
        <button
          key={op}
          type="button"
          aria-label={label}
          aria-keyshortcuts={keys}
          aria-disabled={problem ? true : undefined}
          data-tip={problem ?? label}
          onClick={() => {
            if (!problem) booleanSelection(op);
          }}
          className={`grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 motion-reduce:transition-none ${
            problem ? "cursor-not-allowed opacity-40" : "hover:bg-field hover:text-fg active:bg-panel-hi"
          }`}
        >
          <Icon size={14} aria-hidden />
        </button>
      ))}
    </div>
  );
}
