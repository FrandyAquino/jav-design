import { applyTheme, defaultModes, modesAt } from "../../../core/render/theme.ts";
import { expandInstance } from "../../../core/render/resolve.ts";
import { slotHostId } from "../../../core/model/slots.ts";
import { locate, walk } from "../../../core/model/tree.ts";
import type { JavDocument, JavNode, ThemeModes } from "../../../core/model/types.ts";

/**
 * Modos que un nodo hereda sin contar su propio `theme` (lo que muestra «Heredado · X» en el Inspector).
 * - Nodo de página: los modos de su padre (o los predeterminados en la raíz).
 * - Instancia: los de su padre más el `theme` de la raíz del componente, porque la instancia solo fija
 *   los ejes que da y el resto lo pone el componente.
 * - `instancia/hijo`: los modos efectivos de su padre dentro de la instancia expandida.
 */
export function inheritedModes(doc: JavDocument, id: string): ThemeModes {
  const located = locate(doc, id);
  if (located) {
    // Contenido de un slot: hereda del frame slot expandido (`inst/slot`), como se pinta (spec 030 · D4).
    const host = slotHostId(doc, id);
    const base = host ? modesAt(doc, host) : located.parent ? modesAt(doc, located.parent.id) : defaultModes(doc);
    if (located.node.type !== "instance") return base;
    const comp = located.node.ref ? locate(doc, located.node.ref)?.node : undefined;
    return applyTheme(doc, base, comp?.theme);
  }
  const instId = id.split("/")[0];
  const inst = locate(doc, instId)?.node;
  if (!inst || inst.type !== "instance") return defaultModes(doc);
  const expanded = expandInstance(doc, inst);
  if (!expanded) return defaultModes(doc);
  let parent: JavNode | null = null;
  walk([expanded], (n) => {
    if (n.children?.some((c) => c.id === id)) parent = n;
  });
  return parent ? modesAt(doc, (parent as JavNode).id) : modesAt(doc, instId);
}

/**
 * `theme` resultante de elegir `mode` en `axis` (`null` = «Heredado»: quita el eje). Devuelve `null`
 * si no queda ningún eje, para que `update` quite la prop.
 */
export function nextTheme(current: Record<string, string> | undefined, axis: string, mode: string | null): Record<string, string> | null {
  const next: Record<string, string> = {};
  for (const key of Object.keys(current ?? {})) if (key !== axis) next[key] = current![key];
  if (mode !== null) next[axis] = mode;
  return Object.keys(next).length ? next : null;
}
