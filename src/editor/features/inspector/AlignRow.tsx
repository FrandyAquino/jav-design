import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  type LucideIcon,
} from "lucide-react";
import { Fragment, useId, useMemo } from "react";
import { type AlignMode, type DistributeAxis, alignBlocker, alignOps, distributeOps } from "../../../core/operations/edit.ts";
import type { Op } from "../../../core/operations/ops.ts";
import { boundsOf } from "../../lib/dom.ts";
import { locateInEditor } from "../../lib/documentLookup.ts";
import { sendOps, showError } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { useDeferredSelection } from "../../state/deferredSelection.ts";

const ALIGN_ACTIONS: { mode: AlignMode; label: string; Icon: LucideIcon }[] = [
  { mode: "left", label: "Alinear a la izquierda", Icon: AlignStartVertical },
  { mode: "hcenter", label: "Centrar horizontalmente", Icon: AlignCenterVertical },
  { mode: "right", label: "Alinear a la derecha", Icon: AlignEndVertical },
  { mode: "top", label: "Alinear arriba", Icon: AlignStartHorizontal },
  { mode: "vcenter", label: "Centrar verticalmente", Icon: AlignCenterHorizontal },
  { mode: "bottom", label: "Alinear abajo", Icon: AlignEndHorizontal },
];

const DISTRIBUTE_ACTIONS: { axis: DistributeAxis; label: string; Icon: LucideIcon }[] = [
  { axis: "h", label: "Distribuir horizontalmente", Icon: AlignHorizontalDistributeCenter },
  { axis: "v", label: "Distribuir verticalmente", Icon: AlignVerticalDistributeCenter },
];

/** Alinear y distribuir la selección múltiple (solo hermanos libres; ver `alignBlocker`). */
export function AlignRow() {
  const doc = useEditor((s) => s.doc);
  const selection = useDeferredSelection();
  const blocker = useMemo(() => (doc ? alignBlocker(doc, selection, locateInEditor) : "Sin documento"), [doc, selection]);
  const count = selection.filter((id) => !id.includes("/")).length;
  const reasonId = useId();
  // Motivo de «Distribuir» desactivado: en el tooltip y en `aria-describedby`, sin una línea que empuje el panel.
  const distributeReason = blocker ?? (count < 3 ? "Selecciona al menos tres capas para distribuir" : null);

  const run = (label: string, build: (d: NonNullable<typeof doc>, ids: string[], bounds: ReturnType<typeof boundsOf>) => Op[]) => {
    const { doc: current, selection: ids, camera } = useEditor.getState();
    if (!current) return;
    try {
      const ops = build(current, ids, boundsOf(ids.filter((id) => !id.includes("/")), camera.zoom));
      if (ops.length) sendOps(ops, label);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const btn =
    "grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors hover:bg-field hover:text-fg active:bg-panel-hi disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted";

  const separator = <span role="separator" aria-orientation="vertical" className="mx-1 h-4 w-px shrink-0 bg-line" />;

  return (
    <div className="flex flex-col gap-1.5">
      <div role="group" aria-label="Alinear y distribuir" className="flex min-w-0 items-center gap-1">
        {ALIGN_ACTIONS.map(({ mode, label, Icon }) => (
          <Fragment key={mode}>
            {mode === "top" && separator}
            <button
              type="button"
              aria-label={label}
              data-tip={blocker ?? label}
              disabled={!!blocker}
              onClick={() => run("Alinear", (d, ids, b) => alignOps(d, ids, b, mode))}
              className={btn}
            >
              <Icon size={14} />
            </button>
          </Fragment>
        ))}
        {separator}
        {DISTRIBUTE_ACTIONS.map(({ axis, label, Icon }) => {
          return (
            <button
              key={axis}
              type="button"
              aria-label={label}
              aria-describedby={distributeReason ? reasonId : undefined}
              data-tip={distributeReason ?? label}
              disabled={!!distributeReason}
              onClick={() => run("Distribuir", (d, ids, b) => distributeOps(d, ids, b, axis))}
              className={btn}
            >
              <Icon size={14} />
            </button>
          );
        })}
      </div>
      {blocker ? (
        <p id={reasonId} className="text-[11px] leading-snug text-muted">{blocker}.</p>
      ) : (
        distributeReason && (
          <span id={reasonId} className="sr-only">
            {distributeReason}
          </span>
        )
      )}
    </div>
  );
}
