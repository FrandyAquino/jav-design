/**
 * Colector de recursos del paquete React (U1). Mientras `withSrcMapper` ejecuta una exportación síncrona, y SOLO dentro
 * de la emisión de una capa (`withSrcLayer`), cada fuente de imagen que el render resuelve de verdad (`safeSrc` de
 * style, paint y mask: con variables, modos, overrides y herencia aplicados) —también la que descartaría— y cada
 * familia de texto pasan por el mapeador. La preparación global (proyección responsive del documento, índices de
 * fuentes) ocurre fuera de una capa y no se observa. Los literales del tema pasan siempre que haya colector. Sin
 * colector nada cambia: el editor y las demás exportaciones conservan su comportamiento.
 */
export interface SrcMapper {
  /** Fuente efectiva ya validada de una imagen pintada por `layer` (o `null` si no se sabe). Devuelve la ruta a emitir. */
  image(value: string, raw: string, layer: string): string;
  /**
   * Fuente que el render descartaría (variable rota, `attachment:`, `blob:`…): `value` es lo resuelto (o `undefined`).
   * Devuelve la ruta a emitir en su lugar.
   */
  rejected(value: string | undefined, raw: string, layer: string): string;
  /** Valor literal de texto de una variable del tema (`--name`); el código generado no lo usa como recurso. */
  token(name: string, value: string): string;
  /** Familia tipográfica efectiva que se emite. */
  font(family: string): void;
  /** Familias emitidas hasta ahora: el tema solo incrusta sus caras propias. */
  emittedFonts(): string[];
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
export const mapImageSrc = (value: string, raw: string): string => (current && layer !== null ? current.image(value, raw, layer) : value);
/** Fuente rechazada por el render: sin colector (o fuera de una capa) sigue rechazada (`undefined`). */
export const mapRejectedSrc = (value: string | undefined, raw: string): string | undefined =>
  current && layer !== null ? current.rejected(value, raw, layer) : undefined;
export const mapThemeImage = (name: string, value: string): string => (current ? current.token(name, value) : value);
export const noteFont = (family: string): void => { if (layer !== null) current?.font(family); };
/** Con colector, las familias emitidas (el tema solo incrusta esas caras); sin él, `undefined` = todas. */
export const emittedFontFamilies = (): string[] | undefined => current?.emittedFonts();
