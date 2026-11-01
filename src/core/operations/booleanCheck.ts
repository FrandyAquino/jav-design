import { isFreeChild } from "../model/layout.ts";
import { containerRefOf, layoutParentOf } from "../model/slots.ts";
import { locate, type Located } from "../model/tree.ts";
import type { JavDocument } from "../model/types.ts";
import { MAX_BOOLEAN_OPERANDS } from "../model/vector.ts";

/**
 * Validación y nombres de las booleanas (spec 020 · D6), separados de `boolean.ts` para que el editor
 * pueda comprobar una selección sin arrastrar `clip.ts` (polygon-clipping) a su bundle.
 */

export type BooleanOperation = "union" | "subtract" | "intersect" | "exclude";

export const BOOLEAN_OPERATIONS: readonly BooleanOperation[] = ["union", "subtract", "intersect", "exclude"];

/** Nombre del resultado por defecto. */
export const BOOLEAN_NAMES: Readonly<Record<BooleanOperation, string>> = {
  union: "Unión",
  subtract: "Resta",
  intersect: "Intersección",
  exclude: "Exclusión",
};

export const SHAPE_TYPES: ReadonlySet<string> = new Set(["rect", "ellipse", "polygon", "star", "path"]);

export const uniqueIds = (ids: readonly string[]) => [...new Set(ids)];

/**
 * Motivo por el que no se pueden combinar `ids`, o null. Lo usan el menú contextual, la fila «Combinar»
 * del Inspector y la op `boolean`. Comprueba en este orden: número, instancias, existencia, tipos,
 * mismo contenedor, posición libre y bloqueo.
 */
export function booleanProblem(doc: JavDocument, ids: readonly string[]): string | null {
  const unique = uniqueIds(ids);
  if (unique.length < 2) return "Elige al menos dos formas";
  if (unique.length > MAX_BOOLEAN_OPERANDS) return `Como mucho ${MAX_BOOLEAN_OPERANDS} formas a la vez`;
  if (unique.some((id) => id.includes("/"))) return "Es parte de una instancia: desvincúlala para combinar formas";
  const found: Located[] = [];
  for (const id of unique) {
    const loc = locate(doc, id);
    if (!loc) return `No existe la capa "${id}"`;
    found.push(loc);
  }
  if (found.some((l) => !SHAPE_TYPES.has(l.node.type))) return "Solo formas: rectángulos, elipses, polígonos, estrellas y trazados";
  // Contenido de un slot (spec 030): el contenedor es `inst/slot` y el padre de layout, el frame slot.
  const container = (l: Located) => {
    const ref = containerRefOf(doc, l.node.id);
    return ref ? `n:${ref}` : `p:${l.page.id}`;
  };
  if (new Set(found.map(container)).size > 1) return "Elige capas del mismo contenedor";
  if (found.some((l) => !isFreeChild(l.node, l.parent?.type === "instance" ? layoutParentOf(doc, l.node.id) : l.parent))) {
    return "En un auto layout, las formas deben tener posición absoluta";
  }
  if (found.some((l) => l.node.locked)) return "Hay capas bloqueadas";
  return null;
}

