import { MAX_CREATED_IMPORT_LANE } from "../operations/limits.ts";
import { isObj } from "./penShared.ts";

export const PEN_CONVERT_LIMITS = { maxDepth: 64, maxNodes: MAX_CREATED_IMPORT_LANE } as const;
export const PEN_CONVERT_ERRORS = {
  tooMany: `lo copiado supera el máximo de ${PEN_CONVERT_LIMITS.maxNodes} capas por pegado de Pen. Copia menos secciones.`,
  tooDeep: `lo copiado supera los ${PEN_CONVERT_LIMITS.maxDepth} niveles de anidamiento. No se pegó ninguna capa.`,
} as const;

/** Acota antes de medir o validar recursivamente. También cuentan los contenedores y los textos generados. */
export function checkPenTree(roots: readonly unknown[], validate?: (node: Record<string, unknown>) => void): number {
  let count = 0;
  function visit(list: readonly unknown[], depth: number) {
    count += list.length;
    if (count > PEN_CONVERT_LIMITS.maxNodes) throw new Error(PEN_CONVERT_ERRORS.tooMany);
    if (depth > PEN_CONVERT_LIMITS.maxDepth) throw new Error(PEN_CONVERT_ERRORS.tooDeep);
    for (const node of list) {
      if (!isObj(node)) {
        if (validate) throw new Error("Capa de Pen inválida.");
        continue;
      }
      validate?.(node);
      if (Array.isArray(node.children) && node.children.length) visit(node.children, depth + 1);
    }
  }
  visit(roots, 0);
  return count;
}
