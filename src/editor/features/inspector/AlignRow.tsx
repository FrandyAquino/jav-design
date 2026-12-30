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
import { type AlignMode, type DistributeAxis, alignBlocker } from "../../../core/operations/edit.ts";
import { locateInEditor } from "../../lib/documentLookup.ts";
import { alignInParentBlocker, alignSelection, distributeSelection } from "../../state/alignActions.ts";
import { useEditor } from "../../state/store.ts";
import { useDeferredSelection } from "../../state/deferredSelection.ts";

const ALIGN_ACTIONS: { mode: AlignMode; keys: string; label: string; Icon: LucideIcon }[] = [
  { mode: "left", keys: "Alt+A", label: "Alinear a la izquierda", Icon: AlignStartVertical },
  { mode: "hcenter", keys: "Alt+H", label: "Centrar horizontalmente", Icon: AlignCenterVertical },
  { mode: "right", keys: "Alt+D", label: "Alinear a la derecha", Icon: AlignEndVertical },
  { mode: "top", keys: "Alt+W", label: "Alinear arriba", Icon: AlignStartHorizontal },
  { mode: "vcenter", keys: "Alt+V", label: "Centrar verticalmente", Icon: AlignCenterHorizontal },
  { mode: "bottom", keys: "Alt+S", label: "Alinear abajo", Icon: AlignEndHorizontal },
];

const DISTRIBUTE_ACTIONS: { axis: DistributeAxis; label: string; Icon: LucideIcon }[] = [
  { axis: "h", label: "Distribuir horizontalmente", Icon: AlignHorizontalDistributeCenter },
  { axis: "v", label: "Distribuir verticalmente", Icon: AlignVerticalDistributeCenter },
];

const BTN =
    "grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors hover:bg-field hover:text-fg active:bg-panel-hi disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted";

const SEPARATOR = <span role="separator" aria-orientation="vertical" className="mx-1 h-4 w-px shrink-0 bg-line" />;

function AlignButtons({ blocker }: { blocker: string | null }) {
  return ALIGN_ACTIONS.map(({ mode, keys, label, Icon }) => (
    <Fragment key={mode}>
      {mode === "top" && SEPARATOR}
      <button type="button" aria-label={label} aria-keyshortcuts={keys} data-tip={blocker ?? label} disabled={!!blocker} onClick={() => alignSelection(mode)} className={BTN}>
        <Icon size={14} />
      </button>
    </Fragment>
  ));
}

/** Alinear una sola capa con su contenedor. Sin contenedor con el que alinearse no aparece. */
export function AlignInParentRow({ id }: { id: string }) {
  const blocked = useEditor((s) => !s.doc || alignInParentBlocker(s.doc, id) !== null);
  return blocked ? null : <div role="group" aria-label="Alinear con el contenedor" className="flex min-w-0 items-center gap-1"><AlignButtons blocker={null} /></div>;
}

/** Alinear y distribuir la selección múltiple (solo hermanos libres; ver `alignBlocker`). */
export function AlignRow() {
  const doc = useEditor((s) => s.doc);
  const selection = useDeferredSelection();
  const blocker = useMemo(() => (doc ? alignBlocker(doc, selection, locateInEditor) : "Sin documento"), [doc, selection]);
  const count = selection.filter((id) => !id.includes("/")).length;
  const reasonId = useId();
  // Motivo de «Distribuir» desactivado: en el tooltip y en `aria-describedby`, sin una línea que empuje el panel.
  const distributeReason = blocker ?? (count < 3 ? "Selecciona al menos tres capas para distribuir" : null);

  return (
    <div className="flex flex-col gap-1.5">
      <div role="group" aria-label="Alinear y distribuir" className="flex min-w-0 items-center gap-1">
        <AlignButtons blocker={blocker} />
        {SEPARATOR}
        {DISTRIBUTE_ACTIONS.map(({ axis, label, Icon }) => {
          return (
            <button
              key={axis}
              type="button"
              aria-label={label}
              aria-describedby={distributeReason ? reasonId : undefined}
              data-tip={distributeReason ?? label}
              disabled={!!distributeReason}
              onClick={() => distributeSelection(axis)}
              className={BTN}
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
