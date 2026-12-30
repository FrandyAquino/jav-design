/**
 * Colector de recursos del paquete React (U1). Mientras `withSrcMapper` ejecuta una exportación síncrona, cada fuente
 * de imagen que el render resuelve de verdad (`safeSrc` de style, paint y mask: ya con variables, modos, overrides e
 * herencia aplicados) y cada valor de imagen del tema pasan por el mapeador, que decide la ruta entregada y anota el
 * uso. Fuera de `withSrcMapper` no hay mapeador: el editor y las demás exportaciones no cambian.
 */
export interface SrcMapper {
  /** Fuente efectiva ya validada de una imagen pintada por `layer` (o `null` si no se sabe). Devuelve la ruta a emitir. */
  image(value: string, raw: string, layer: string | null): string;
  /** Valor literal de texto de una variable del tema (`--name`); el código generado no lo usa como recurso. */
  token(name: string, value: string): string;
  /** Familia tipográfica efectiva que se emite. */
  font(family: string): void;
}

let current: SrcMapper | null = null;
let layer: string | null = null;

export function withSrcMapper<T>(mapper: SrcMapper, run: () => T): T {
  if (current) throw new Error("withSrcMapper no admite anidarse");
  current = mapper;
  layer = null;
  try {
    return run();
  } finally {
    current = null;
    layer = null;
  }
}

/** Fija la capa que se está emitiendo durante `run` (solo con un mapeador activo). */
export function withSrcLayer<T>(id: string, run: () => T): T {
  if (!current) return run();
  const prev = layer;
  layer = id;
  try {
    return run();
  } finally {
    layer = prev;
  }
}

/** `raw`: el valor antes de resolver variables (`$nombre` o el literal). */
export const mapImageSrc = (value: string, raw: string): string => (current ? current.image(value, raw, layer) : value);
export const mapThemeImage = (name: string, value: string): string => (current ? current.token(name, value) : value);
export const noteFont = (family: string): void => { current?.font(family); };
