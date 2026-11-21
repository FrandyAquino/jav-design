import { kitById } from "./kits.ts";
import { collectIds, walk } from "../model/tree.ts";
import type { JavDocument } from "../model/types.ts";

export * from "./catalogLayout.ts";

/** El kit ya está si algún id de `kit.kit` existe en el documento (lo mismo que hace fallar `importKit`). */
export function kitInDocument(doc: JavDocument, kitId: string): boolean {
  const kit = kitById(kitId);
  if (!kit) return false;
  const taken = collectIds(doc);
  let hit = false;
  walk([kit.kit], (n) => {
    if (taken.has(n.id)) hit = true;
  });
  return hit;
}
