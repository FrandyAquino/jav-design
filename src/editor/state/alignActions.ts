import { numericBox, alignBlocker, alignOps, alignToParentOps, distributeOps, type AlignMode, type DistributeAxis } from "../../core/operations/edit.ts";
import type { JavDocument } from "../../core/model/types.ts";
import type { Op } from "../../core/operations/ops.ts";
import { locate } from "../../core/model/tree.ts";
import { containerRefOf } from "../../core/model/slots.ts";
import { isAbsolute, isLocked } from "../lib/doc.ts";
import { boundsOf, nodeEl } from "../lib/dom.ts";
import { sendOps, showError } from "../services/net.ts";
import { useEditor } from "./store.ts";
import { pushToast } from "./toasts.ts";

const FEW = "Selecciona al menos tres capas para distribuir";

/** Por qué una sola capa no se puede alinear con su contenedor, o null si se puede. */
export function alignInParentBlocker(doc: JavDocument, id: string): string | null {
  const found = id.includes("/") ? null : locate(doc, id);
  if (!found?.parent) return "Una capa suelta en la página no tiene contenedor con el que alinearse";
  if (found.parent.type === "group") return "Un grupo mide lo que mide su contenido: alinea varias de sus capas entre sí";
  if (!isAbsolute(doc, id)) return "Está en un auto layout: su posición la decide el layout";
  return isLocked(doc, id) ? "La capa está bloqueada" : null;
}

function run(label: string, blocker: string | null, build: (doc: JavDocument, ids: string[], bounds: ReturnType<typeof boundsOf>) => Op[]) {
  const { doc, selection, camera } = useEditor.getState();
  if (!doc) return;
  if (blocker) return void pushToast({ message: blocker, tone: "info", actions: [], duration: 3500, group: "align" });
  const ids = selection.filter((id) => !id.includes("/"));
  try {
    // Una capa bloqueada sirve de referencia, pero no se mueve.
    const ops = build(doc, ids, boundsOf(ids, camera.zoom)).filter((op) => op.op !== "update" || !isLocked(doc, op.id));
    if (ops.length) sendOps(ops, label);
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
  }
}

/** Alinear: varias capas entre sí; una sola, con su contenedor (como en Figma). */
export function alignSelection(mode: AlignMode): void {
  const { doc, selection } = useEditor.getState();
  if (!doc || !selection.length) return;
  if (selection.length > 1) return run("Alinear", alignBlocker(doc, selection), (d, ids, bounds) => {
    const locked = ids.filter((id) => isLocked(d, id));
    const fixed = locked.length === 1 ? (bounds[locked[0]!] ?? numericBox(d, locked[0]!)) : undefined;
    if (!fixed) return alignOps(d, ids, bounds, mode);
    // Una sola bloqueada manda: las demás se alinean con su caja.
    return ids.filter((id) => id !== locked[0]).flatMap((id) => {
      const box = bounds[id] ?? numericBox(d, id);
      return box ? alignToParentOps(d, id, box, fixed, mode) : [];
    });
  });
  const id = selection[0]!;
  run("Alinear", alignInParentBlocker(doc, id), (d, _ids, bounds) => {
    const box = nodeEl(containerRefOf(d, id) ?? "");
    return box ? alignToParentOps(d, id, bounds[id], { w: box.offsetWidth, h: box.offsetHeight }, mode) : [];
  });
}

export function distributeSelection(axis: DistributeAxis): void {
  const { doc, selection } = useEditor.getState();
  if (!doc || !selection.length) return;
  run("Distribuir", selection.length < 3 ? FEW : alignBlocker(doc, selection), (d, ids, bounds) => distributeOps(d, ids, bounds, axis));
}
