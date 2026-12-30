import { create } from "zustand";
import { useEditor } from "../../state/store.ts";

/** La × excluye la selección de esta bandeja, incluso al desmontar el chat. El ajuste de «+» sigue siendo global. */
export const useSelectionOmissions = create<ReadonlySet<string>>(() => new Set());

export function omitSelection(tray: string, omit: boolean) {
  const next = new Set(useSelectionOmissions.getState());
  if (omit) next.add(tray);
  else next.delete(tray);
  useSelectionOmissions.setState(next, true);
}

useEditor.subscribe((state, previous) => {
  if (!useSelectionOmissions.getState().size) return;
  const ids = state.selection;
  if (state.docId !== previous.docId || state.pageId !== previous.pageId ||
      (ids !== previous.selection && (ids.length !== previous.selection.length || ids.some((id, i) => id !== previous.selection[i])))) {
    useSelectionOmissions.setState(new Set(), true);
  }
});
