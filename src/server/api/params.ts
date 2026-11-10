/** Parámetros comunes de los métodos RPC que insertan capas (SVG, assets, webs), validados igual en todos. */

/** `x`/`y` opcional: número finito o nada. */
export function coordParam(v: unknown, name: "x" | "y"): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`"${name}" debe ser un número finito`);
  return v;
}

/** `docId` opcional: texto de hasta 128 caracteres (el documento lo resuelve después `DocStore`). */
export function docIdParam(v: unknown): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string" || v.length > 128) throw new Error('"docId" no es válido');
  return v;
}
