import { kitById, kitSections, presentArcRoots } from "./kits.ts";
import { collectIds, walk } from "../model/tree.ts";
import type { JavDocument } from "../model/types.ts";

export * from "./catalogLayout.ts";

/** Un Arc parcial todavía puede completarse. En los kits de una sección, cualquier id repetido impide añadirlo. */
export function kitInDocument(doc: JavDocument, kitId: string): boolean {
  const kit = kitById(kitId);
  if (!kit) return false;
  if (kit.id === "arc") {
    const present = presentArcRoots(doc);
    return kitSections(kit).every(section => present.has(section.kit.id));
  }
  const taken = collectIds(doc);
  let hit = false;
  walk([kit.kit], (n) => {
    if (taken.has(n.id)) hit = true;
  });
  return hit;
}
