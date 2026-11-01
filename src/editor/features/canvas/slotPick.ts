import { containerRefOf, layoutParentOf, parseSlotRef, slotContent, slotHostId } from "../../../core/model/slots.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";

/**
 * Selección en el canvas con slots (spec 030 · D6). Puro: recibe la ruta de ids de `idPath` (DOM) y el documento.
 * En la ruta, el contenido de un slot cuelga de los internos de la instancia (`inst/…` → `inst/slot` → contenido);
 * para la persona, el contenido es hijo de la instancia.
 */

/** Instancia dueña de un contenido de slot (su padre real), o null si `id` no es contenido de un slot válido. */
function contentInstance(doc: JavDocument, id: string): string | null {
  if (id.includes("/")) return null;
  const host = slotHostId(doc, id);
  return host ? (locate(doc, id)?.parent?.id ?? null) : null;
}

/**
 * Ruta sin los internos `inst/…` que hay entre una instancia y el contenido de sus slots:
 * `[pantalla, card, card/body, contenido, hijo]` → `[pantalla, card, contenido, hijo]`. Sin slots, la misma ruta.
 */
export function collapseSlotPath(doc: JavDocument, path: readonly string[]): string[] {
  const out: string[] = [];
  for (const id of path) {
    const inst = out.length ? contentInstance(doc, id) : null;
    if (inst) {
      const at = out.lastIndexOf(inst);
      if (at >= 0) out.length = at + 1;
    }
    out.push(id);
  }
  return out;
}

/**
 * Clic en la zona vacía de un slot (lo más profundo bajo el puntero es el frame slot `inst/slot`) con la instancia,
 * uno de sus internos u otro de sus slots seleccionado: se elige el slot. Si no aplica, null (sigue `pick`).
 */
export function slotZonePick(doc: JavDocument, path: readonly string[], selection: readonly string[]): string | null {
  const deepest = path[path.length - 1];
  const slash = deepest ? deepest.indexOf("/") : -1;
  if (slash <= 0) return null;
  // Primero lo barato (va en cada `pointermove` del hover): ¿está elegida esa instancia o algo suyo?
  const inst = deepest.slice(0, slash);
  if (!selection.some((s) => s === inst || s.startsWith(`${inst}/`))) return null;
  return parseSlotRef(doc, deepest) ? deepest : null;
}

/**
 * Doble clic: baja un nivel desde `current` por la ruta sin internos (con la instancia elegida, el contenido de
 * primer nivel bajo el puntero). Con el frame slot elegido (`inst/slot`) baja a su contenido; en lo más
 * profundo de un slot se queda. Si `current` no está en la ruta, la primera capa (como siempre).
 */
export function doubleClickNext(doc: JavDocument, path: readonly string[], current: string | undefined): string {
  const collapsed = collapseSlotPath(doc, path);
  let p: readonly string[] = collapsed;
  let i = current ? collapsed.indexOf(current) : -1;
  if (i < 0 && current) {
    const j = path.indexOf(current);
    if (j >= 0) {
      p = path;
      i = j;
    }
  }
  if (i >= 0 && i + 1 < p.length) return p[i + 1];
  if (i >= 0 && current && parseSlotRef(doc, current)) return current;
  return p[0];
}

/** Contenedor para reordenar arrastrando (`inst/slot` o el padre) si su padre de layout tiene auto layout; si no, null. */
export function reorderParent(doc: JavDocument, id: string): { ref: string; horizontal: boolean } | null {
  const ref = containerRefOf(doc, id);
  if (!ref) return null;
  const layout = layoutParentOf(doc, id)?.layout ?? "none";
  if (layout !== "horizontal" && layout !== "vertical") return null;
  return { ref, horizontal: layout === "horizontal" };
}

/** Hermanos dentro de un contenedor de ops: el contenido de ese slot (en orden) o los hijos del nodo. */
export function containerChildren(doc: JavDocument, ref: string): JavNode[] {
  const slot = ref.includes("/") ? parseSlotRef(doc, ref) : null;
  if (slot) return slotContent(doc, slot.inst).bySlot.get(slot.slot.id) ?? [];
  return locate(doc, ref)?.node.children ?? [];
}

/**
 * Esc sobre el contenido de un slot: sube a la instancia (no al frame slot interno, que es su padre en el DOM).
 * Para lo demás devuelve `domParent` tal cual. Para `selectParent` (state/actions.ts).
 */
export function slotAwareParent(doc: JavDocument, id: string, domParent: string | null): string | null {
  return contentInstance(doc, id) ?? domParent;
}
