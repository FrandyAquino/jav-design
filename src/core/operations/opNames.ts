import type { Op } from "./ops.ts";

/**
 * Nombres de las ops de un lote, atados a la unión `Op` en los dos sentidos (una op nueva sin nombrar aquí, o un
 * nombre que ya no es una op, no compila). Los usan el esquema del MCP, las zonas de los agentes y el informe del lote.
 * Módulo sin código de `applyOps` para que quien solo necesita los nombres no lo arrastre.
 */
export type OpName = Op["op"];

export const OP_NAMES = [
  "insert",
  "update",
  "replace",
  "delete",
  "move",
  "duplicate",
  "repeat",
  "addPage",
  "renamePage",
  "updatePage",
  "movePage",
  "duplicatePage",
  "deletePage",
  "boolean",
  "setInstance",
] as const satisfies readonly OpName[];

/** Ops que cambian páginas (no nodos). */
export const PAGE_OP_NAMES = ["addPage", "renamePage", "updatePage", "movePage", "duplicatePage", "deletePage"] as const satisfies readonly OpName[];
export type PageOpName = (typeof PAGE_OP_NAMES)[number];

const allNamed: [OpName] extends [(typeof OP_NAMES)[number]] ? true : false = true;
void allNamed;
