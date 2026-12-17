import { applyTheme, defaultModes } from "../../../core/render/theme.ts";
import { expandInstance } from "../../../core/render/resolve.ts";
import { slotHostId } from "../../../core/model/slots.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument, JavNode, ThemeModes } from "../../../core/model/types.ts";

/** Camino desde `nodes` hasta `id` (ambos incluidos) o `null`. */
function pathIn(nodes: readonly JavNode[], id: string): JavNode[] | null {
  for (const n of nodes) {
    if (n.id === id) return [n];
    if (n.children) {
      const sub = pathIn(n.children, id);
      if (sub) return [n, ...sub];
    }
  }
  return null;
}

// Tope de saltos instancia → slot → instancia: un documento corrupto con ciclos no cuelga el Inspector.
const MAX_HOPS = 32;

/**
 * Nodos cuyo `theme` hereda el último de `path` (sin el suyo), con el criterio de `modesAt`: bajo una instancia se
 * hereda del frame slot expandido (`inst/slot`, spec 030 · D4) o de la instancia; si no, de los antepasados.
 */
function inheritedPart(doc: JavDocument, path: JavNode[], hops: number): JavNode[] {
  let k = -1;
  for (let i = 0; i < path.length - 1; i++) if (path[i].type === "instance") k = i;
  if (k < 0) return path.slice(0, -1);
  const host = slotHostId(doc, path[k + 1].id);
  return [...effectiveChain(doc, host ?? path[k].id, hops + 1), ...path.slice(k + 1, -1)];
}

/** Nodos cuyo `theme` da los modos efectivos de `id` (incluido el suyo; una instancia, expandida), en orden. */
function effectiveChain(doc: JavDocument, id: string, hops = 0): JavNode[] {
  if (hops > MAX_HOPS) return [];
  for (const page of doc.pages) {
    const path = pathIn(page.children, id);
    if (!path) continue;
    const last = path[path.length - 1];
    return [...inheritedPart(doc, path, hops), last.type === "instance" ? (expandInstance(doc, last) ?? last) : last];
  }
  const slash = id.indexOf("/");
  if (slash <= 0) return [];
  const instId = id.slice(0, slash);
  const located = locate(doc, instId);
  if (!located || located.node.type !== "instance") return [];
  const outer = inheritedPart(doc, pathIn(located.page.children, instId) ?? [located.node], hops);
  const expanded = expandInstance(doc, located.node);
  if (!expanded) return [...outer, located.node];
  return [...outer, ...(pathIn([expanded], id) ?? [expanded])];
}

/** Nodos cuyo `theme` hereda `id` sin contar el suyo (lo que muestra «Heredado · X»). */
function inheritedChain(doc: JavDocument, id: string): JavNode[] {
  const located = locate(doc, id);
  if (located) {
    // Contenido de un slot: hereda del frame slot expandido (`inst/slot`), como se pinta (spec 030 · D4).
    const host = slotHostId(doc, id);
    const base = host ? effectiveChain(doc, host) : located.parent ? effectiveChain(doc, located.parent.id) : [];
    if (located.node.type !== "instance") return base;
    const comp = located.node.ref ? locate(doc, located.node.ref)?.node : undefined;
    return comp ? [...base, comp] : base;
  }
  const instId = id.split("/")[0];
  const inst = locate(doc, instId)?.node;
  if (!inst || inst.type !== "instance") return [];
  const expanded = expandInstance(doc, inst);
  if (!expanded) return [];
  const path = pathIn([expanded], id);
  // El padre dentro de la instancia expandida; sin él, la propia instancia.
  return path && path.length > 1 ? effectiveChain(doc, path[path.length - 2].id) : effectiveChain(doc, instId);
}

export interface InheritedTheme {
  /** Modos que hereda, sin su propio `theme`. */
  modes: ThemeModes;
  /** Por eje, el nodo más cercano que lo fija (en contexto de instancia/slot); sin entrada: lo da el documento. */
  from: Record<string, JavNode>;
}

/**
 * Modos que un nodo hereda sin contar su propio `theme` y de dónde sale cada eje, en un solo recorrido.
 * - Nodo de página: los modos de su padre (o los predeterminados en la raíz).
 * - Instancia: los de su padre más el `theme` de la raíz del componente, porque la instancia solo fija
 *   los ejes que da y el resto lo pone el componente.
 * - `instancia/hijo`: los modos efectivos de su padre dentro de la instancia expandida.
 */
export function inheritedTheme(doc: JavDocument, id: string): InheritedTheme {
  let modes = defaultModes(doc);
  const from: Record<string, JavNode> = {};
  for (const node of inheritedChain(doc, id)) {
    if (!node.theme) continue;
    modes = applyTheme(doc, modes, node.theme);
    for (const axis of Object.keys(node.theme)) if (modes[axis] === node.theme[axis]) from[axis] = node;
  }
  return { modes, from };
}

/** Solo los modos de `inheritedTheme` (lo que muestra «Heredado · X» en el Inspector). */
export function inheritedModes(doc: JavDocument, id: string): ThemeModes {
  return inheritedTheme(doc, id).modes;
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
