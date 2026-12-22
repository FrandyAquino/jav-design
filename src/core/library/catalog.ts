import { kitById, kitSections, presentArcRoots } from "./kits.ts";
import { collectIds, walk } from "../model/tree.ts";
import type { JavDocument } from "../model/types.ts";

export * from "./catalogLayout.ts";

/** Comparte el inventario del mismo documento entre todas las filas de Librerías. */
export function kitMatcher(doc: JavDocument) {
  const taken = collectIds(doc);
  return (kitId: string): boolean => {
    const kit = kitById(kitId);
    if (!kit) return false;
    if (kit.id === "arc") {
      // Un Arc parcial todavía puede completarse.
      const present = presentArcRoots(doc);
      return kitSections(kit).every(section => present.has(section.kit.id));
    }
    let hit = false;
    walk([kit.kit], n => {
      if (taken.has(n.id)) hit = true;
      if (hit) return false;
    });
    return hit;
  };
}

export function kitInDocument(doc: JavDocument, kitId: string): boolean {
  return kitMatcher(doc)(kitId);
}
