/**
 * Tipos propios de la conversión Pen → Jav (formato 2.26, spec 064). No describen el JSON de entrada: ese es dato
 * hostil y se lee campo a campo con los lectores de `penShared.ts`, nunca con `as`. Aquí solo quedan los tipos
 * que producen esos lectores. La forma completa de los nodos de Pen está en la especificación oficial.
 */

/** `layout` de un frame. Ausente en un frame = `horizontal` (no `none`). */
export type PenLayoutMode = "none" | "horizontal" | "vertical";

/**
 * Tamaño ya interpretado (lo produce `penLayout.parsePenSizing`): número, `fit_content` o `fill_container`, con
 * respaldo opcional (`fill_container(540)`).
 */
export type PenSizingSpec =
  | { kind: "fixed"; value: number }
  | { kind: "fit_content" | "fill_container"; fallback?: number };

/** Variables del documento de Pen (si algún día viajan en el portapapeles; hoy no: `readPenVariables`). */
export type PenVariableType = "boolean" | "color" | "number" | "string";
export type PenVariableValue = string | number | boolean;
export interface PenVariable {
  type: PenVariableType;
  /** Valor único o lista con tema: gana la ÚLTIMA entrada cuyo tema se cumple. */
  values: { value: PenVariableValue; theme?: Readonly<Record<string, string>> }[];
}
