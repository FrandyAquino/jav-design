import polygonClipping from "polygon-clipping";

/**
 * Adaptador de la librería de recorte de polígonos (spec 020 · D6). Es el único archivo que la importa:
 * cambiar de librería (p. ej. a clipper2-js) solo toca este módulo. Formato GeoJSON: un anillo es una
 * lista de puntos `[x, y]` (la librería lo cierra repitiendo el primero al final); un polígono es su
 * contorno exterior seguido de sus agujeros; un multipolígono, varios polígonos disjuntos.
 */

export type ClipPair = [number, number];
export type ClipRing = ClipPair[];
export type ClipPolygon = ClipRing[];
export type ClipMultiPolygon = ClipPolygon[];

export type ClipOp = "union" | "intersection" | "xor" | "difference";

/**
 * `op` sobre `a` y los demás operandos, en orden (`difference` = `a` menos todos los demás). Con dos
 * operandos es `clip(op, a, b)`; admite más para no encadenar llamadas (mismo resultado que plegarlas).
 * Lanza si la librería falla (geometría degenerada que no sabe tratar): quien llama da el mensaje.
 */
export function clip(op: ClipOp, a: ClipMultiPolygon, ...rest: ClipMultiPolygon[]): ClipMultiPolygon {
  switch (op) {
    case "union":
      return polygonClipping.union(a, ...rest);
    case "intersection":
      return polygonClipping.intersection(a, ...rest);
    case "xor":
      return polygonClipping.xor(a, ...rest);
    case "difference":
      return polygonClipping.difference(a, ...rest);
  }
}
