/**
 * Texto de una línea para la UI y los prompts: sin control, sin marcas de dirección ni de ancho cero, sin «»
 * (van alrededor como delimitadores) y recortado.
 */
export function oneLine(raw: string, max: number): string {
  return raw
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ")
    .replace(/[«»]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

/** Clave para comparar o buscar nombres sin mayúsculas ni tildes: «Árbol » y «arbol» son la misma. */
export function foldText(s: string): string {
  return s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().trim();
}
