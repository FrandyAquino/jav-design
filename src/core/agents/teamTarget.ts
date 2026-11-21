import { isDescendant, locate, walk } from "../model/tree.ts";
import { foldText } from "../model/text.ts";
import type { JavDocument } from "../model/types.ts";
import type { TeamTarget } from "./team.ts";
/** La selección y las menciones son datos; una ambigüedad nunca crea un destino sustituto. */
export function inferTeamTarget(
  doc: JavDocument,
  docId: string,
  selection: readonly string[],
  objective: string,
  pageId?: string,
): TeamTarget {
  const selected = new Set<string>(),
    mentioned = new Set<string>();
  for (const id of selection) {
    let found = locate(doc, id);
    while (found && found.node.type !== "frame")
      found = found.parent ? locate(doc, found.parent.id) : null;
    if (found && (!pageId || found.page.id === pageId))
      selected.add(found.node.id);
  }
  const words = (text: string) =>
    " " +
    foldText(text)
      .replace(/[^\p{L}\p{N}_-]+/gu, " ")
      .trim() +
    " ";
  const goal = words(objective);
  for (const page of doc.pages) {
    if (page.library || (pageId && page.id !== pageId)) continue;
    walk(page.children, (node) => {
      if (
        node.type !== "frame" ||
        node.reusable ||
        node.note ||
        node.visible === false
      )
        return;
      const name = node.name?.trim();
      if (
        objective.includes("`" + node.id + "`") ||
        (name && name.length >= 3 && goal.includes(words(name)))
      )
        mentioned.add(node.id);
    });
  }
  const candidates = selected.size ? selected : mentioned;
  const selectedFrame = selected.size === 1 ? locate(doc, [...selected][0])?.node : undefined;
  if (
    candidates.size !== 1 ||
    (selectedFrame && [...mentioned].some((id) => id !== selectedFrame.id && !isDescendant(selectedFrame, id)))
  )
    throw new Error(
      "El destino es ambiguo: selecciona o menciona un único frame.",
    );
  const frameId = [...candidates][0];
  return { docId, pageId: locate(doc, frameId)!.page.id, frameId };
}
