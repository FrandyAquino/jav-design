import { preciseStack } from "./overviewHit.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { layerLabel, unlockedPath } from "../../lib/doc.ts";
import { findResolvedInEditor, locateInEditor } from "../../lib/documentLookup.ts";
import { idPath } from "../../lib/dom.ts";
import { isMac } from "../../ui/tooltipModel.ts";

/**
 * Selección profunda (el clic normal) y capas bajo el cursor. Se trabaja con la pila de impactos del punto
 * (`elementsFromPoint`, la de encima primero), cada uno como ruta de ids desde la raíz.
 *
 * - Ocultas: no se pintan (`display: none`), así que nunca están en la pila.
 * - Bloqueadas: se atraviesan. Si una capa bloqueada tapa a otra, ⌘clic elige la de debajo; si no hay nada
 *   elegible debajo, el contenedor elegible más cercano de la de encima (como un clic normal).
 */

/** Máximo de capas en «Seleccionar capa» (el submenú desplaza su lista; los ancestros también cuentan). */
export const MAX_LAYERS_UNDER = 40;

/** Modificador de la selección por niveles: ⌘ en Mac (⌃clic es el clic derecho), Ctrl o ⌘ en los demás. */
export function isDeepModifier(e: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return e.metaKey || (e.ctrlKey && !isMac());
}

/**
 * El clic normal elige de una vez la capa más profunda bajo el cursor; con ⌘ (Ctrl fuera de Mac) se vuelve a la
 * selección por niveles, un nivel por clic. Lo comparten pulsar, soltar, hover y clic derecho.
 */
export function isDeepPick(e: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return !isDeepModifier(e);
}

/** Ruta hasta la capa visible y sin bloquear más profunda bajo el cursor (vacía si no hay ninguna). */
export function deepTargetPath(doc: JavDocument, hits: readonly (readonly string[])[]): string[] {
  for (const hit of hits) {
    const open = unlockedPath(doc, [...hit]);
    if (open.length && open.length === hit.length) return open;
  }
  for (const hit of hits) {
    const open = unlockedPath(doc, [...hit]);
    if (open.length) return open;
  }
  return [];
}

export interface LayerUnder {
  id: string;
  name: string;
  /** Profundidad desde la raíz de la página (0 = raíz): sangría del submenú. */
  depth: number;
}

/**
 * Todas las capas elegibles bajo el cursor, en árbol: cada contenedor antes que sus hijos y, entre hermanos,
 * primero la que se pinta encima. Sin bloqueadas ni lo que haya dentro de ellas.
 */
export function layersUnder(doc: JavDocument, hits: readonly (readonly string[])[], limit = MAX_LAYERS_UNDER): { layers: LayerUnder[]; more: number } {
  interface Branch { id: string; children: Branch[] }
  const roots: Branch[] = [];
  const index = new Map<string, Branch>();
  for (const hit of hits) {
    let level = roots;
    for (const id of unlockedPath(doc, [...hit])) {
      let branch = index.get(id);
      if (!branch) {
        branch = { id, children: [] };
        index.set(id, branch);
        level.push(branch);
      }
      level = branch.children;
    }
  }
  const out: LayerUnder[] = [];
  const visit = (branches: Branch[], depth: number) => {
    for (const b of branches) {
      if (out.length >= limit) return;
      out.push({ id: b.id, name: nameOf(doc, b.id), depth });
      visit(b.children, depth + 1);
    }
  };
  visit(roots, 0);
  // Las que no caben se cuentan: el menú lo dice en vez de cortar en silencio.
  return { layers: out, more: index.size - out.length };
}

/** Nombres de la ruta de una capa, de la raíz a la capa. */
export function routeNames(doc: JavDocument, path: readonly string[]): string[] {
  return path.map((id) => nameOf(doc, id));
}

/** Ruta corta para la pastilla: la raíz, «…» y las tres últimas si es más larga que cinco. */
export function compactRoute(names: readonly string[]): string[] {
  return names.length <= 5 ? [...names] : [names[0]!, "…", ...names.slice(-3)];
}

function nameOf(doc: JavDocument, id: string): string {
  // Los hijos de instancia (`inst/hijo`) no están en el árbol: se leen de la instancia resuelta.
  const node = locateInEditor(doc, id)?.node ?? findResolvedInEditor(doc, id);
  return node ? layerLabel(node) : id;
}

/** Pila de impactos del mundo en un punto de la ventana, la de encima primero (sin repetir rutas). */
export function hitPathsAt(x: number, y: number): string[][] {
  const out: string[][] = [];
  const seen = new Set<string>();
  for (const el of preciseStack(x, y)) {
    if (!el.closest("[data-jav-world]") || el.closest("[data-jav-ignore]")) continue;
    const path = idPath(el);
    const key = path.join("\u0000");
    if (!path.length || seen.has(key)) continue;
    seen.add(key);
    out.push(path);
  }
  return out;
}
