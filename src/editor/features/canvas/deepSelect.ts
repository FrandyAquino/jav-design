import { preciseStack } from "./overviewHit.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { layerLabel, unlockedPath } from "../../lib/doc.ts";
import { findResolvedInEditor, locateInEditor } from "../../lib/documentLookup.ts";
import { idPath } from "../../lib/dom.ts";
import { useEditor } from "../../state/store.ts";
import { isMac } from "../../ui/tooltipModel.ts";

/**
 * Selección en el lienzo y capas bajo el cursor. Se trabaja con la pila de impactos del punto (`elementsFromPoint`, la
 * de encima primero), cada uno como ruta de ids desde la raíz. El clic normal elige por niveles, como en Figma
 * (`canvasNodes.pick`); con ⌘ (Ctrl fuera de Mac) va de una vez a la capa visible más profunda.
 *
 * - Ocultas: no se pintan (`display: none`), así que nunca están en la pila.
 * - Bloqueadas: se atraviesan. Si una capa bloqueada tapa a otra, el clic llega a la de debajo; si no hay nada
 *   elegible debajo, al contenedor elegible más cercano de la de encima.
 */

/** Máximo de capas en «Seleccionar capa» (el submenú desplaza su lista; los ancestros también cuentan). */
export const MAX_LAYERS_UNDER = 40;

/** Modificador de la selección por niveles: ⌘ en Mac (⌃clic es el clic derecho), Ctrl o ⌘ en los demás. */
export function isDeepModifier(e: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return e.metaKey || (e.ctrlKey && !isMac());
}

/**
 * ¿Este clic (o hover) va a la capa más profunda? Solo con ⌘ (Ctrl fuera de Mac); el clic normal elige por niveles.
 * Lo comparten pulsar, soltar, hover y clic derecho: el hover resalta siempre lo que elegiría el clic.
 */
export function isDeepPick(e: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return isDeepModifier(e);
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

/**
 * Ruta (ids desde la raíz) de lo que hay bajo el puntero para elegir: la etiqueta de un frame raíz manda; si no, la capa
 * visible de encima sin bloquear (`deepTargetPath`). La usan clic, hover, doble clic y clic derecho, para que el hover
 * resalte exactamente lo que el clic va a elegir.
 */
export function canvasTargetPath(doc: JavDocument, label: string | null, hits: readonly (readonly string[])[]): string[] {
  return label ? unlockedPath(doc, [label]) : deepTargetPath(doc, hits);
}

/** Parte de la ruta que existe en el documento: una capa que un agente aún está dibujando no se puede elegir. */
export function committedPath(doc: JavDocument, path: readonly string[]): string[] {
  // Los hijos de instancia (`inst/hijo`) no están en el árbol: se buscan en la instancia resuelta del documento.
  const end = path.findIndex((id) => !(id.includes("/") ? findResolvedInEditor(doc, id) : locateInEditor(doc, id)));
  return end < 0 ? [...path] : path.slice(0, end);
}

/** Capa bajo el puntero en los modos que no pasan por el gesto de selección (Dev y Responsive). */
export function pointedLayer(target: Element): string | null {
  const { doc, draftView } = useEditor.getState();
  const path = idPath(target);
  return (draftView && doc ? committedPath(doc, path) : path).at(-1) ?? null;
}

/** Pila de impactos del mundo en un punto de la ventana, la de encima primero (sin repetir rutas). */
export function hitPathsAt(x: number, y: number): string[][] {
  const out: string[][] = [];
  const seen = new Set<string>();
  const { doc, draftView } = useEditor.getState();
  for (const el of preciseStack(x, y)) {
    if (!el.closest("[data-jav-world]") || el.closest("[data-jav-ignore]")) continue;
    const path = draftView && doc ? committedPath(doc, idPath(el)) : idPath(el);
    const key = path.join("\u0000");
    if (!path.length || seen.has(key)) continue;
    seen.add(key);
    out.push(path);
  }
  return out;
}
