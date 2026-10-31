import { locate } from "../../../core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import { pageRoots } from "../../lib/doc.ts";
import type { ScreenRect } from "../../lib/dom.ts";

/** Tipos que contienen capas elegibles con el recuadro (spec 016 · D5). `string[]` para aceptar `group` cuando exista el tipo. */
const CONTAINER_TYPES: string[] = ["frame", "group"];

/**
 * Contenedor donde empieza un recuadro con ⌘ sobre `path` (de `idPath`, raíz → profundo): el primer `frame`
 * o `group` con hijos desde el más profundo, saltando ids internos de instancia (`a/b`) y la propia
 * instancia. `null` = la página.
 */
export function marqueeScope(doc: JavDocument, path: string[]): string | null {
  for (let i = path.length - 1; i >= 0; i--) {
    const id = path[i];
    if (id.includes("/")) continue;
    const node = locate(doc, id)?.node;
    if (node && CONTAINER_TYPES.includes(node.type) && (node.children?.length ?? 0) > 0) return id;
  }
  return null;
}

/** Hijos directos del ámbito (o raíces de la página) que el recuadro puede elegir: sin bloqueados. */
export function marqueeCandidates(doc: JavDocument, pageId: string, scope: string | null): JavNode[] {
  const kids = scope ? (locate(doc, scope)?.node.children ?? []) : pageRoots(doc, pageId);
  return kids.filter((n) => n.locked !== true);
}

const intersects = (a: ScreenRect, b: ScreenRect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** Ids de los candidatos cuyo rectángulo (en pantalla) interseca `r`. Sin rectángulo o con 0×0, fuera. */
export function hitIds(candidates: JavNode[], rectOf: (id: string) => ScreenRect | null, r: ScreenRect): string[] {
  return candidates
    .filter((n) => {
      const b = rectOf(n.id);
      return !!b && b.w > 0 && b.h > 0 && intersects(r, b);
    })
    .map((n) => n.id);
}
