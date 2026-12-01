/**
 * Escalas canónicas de diseño para agentes: una sola fuente para prompts, guías, equipos y auditoría.
 * Cambiarlas aquí cambia lo que se pide, lo que se enseña y lo que se mide a la vez.
 */
export const SPACING_SCALE = [4, 8, 12, 16, 24, 32, 48, 64, 96, 128] as const;
export const TYPE_SCALE = [12, 14, 16, 20, 24, 32, 40, 56, 72] as const;

/** Texto «grande» de WCAG: 24 px normal o 18,66 px en negrita. */
export const LARGE_TEXT = { regular: 24, bold: 18.66 } as const;
/** Área táctil mínima en pantallas móviles. */
export const TOUCH_MIN = 44;

export const spacingScaleText = (sep = "/") => SPACING_SCALE.join(sep);
export const typeScaleText = (sep = "/") => TYPE_SCALE.join(sep);
