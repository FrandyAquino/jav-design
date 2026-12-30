/** Familias genéricas: nunca coinciden con un `@font-face` web, así que no pueden pedir archivos de fuente. */
export const SYSTEM_FONT_STACK = "system-ui, sans-serif";
export const SYSTEM_FONT_NOTE = "Texto con fuentes genéricas del sistema para no descargar fuentes: tamaños, saltos de línea y desbordamiento de texto son aproximados (fidelidad tipográfica desconocida).";

/**
 * Regla que solo alcanza a la copia montada en el escenario (id único por vista): todo elemento y pseudoelemento usa
 * fuentes genéricas, también tablas, gráficos (atributo SVG) y texto en trazado. Se instala antes de montar.
 */
export function systemFontRule(rootToken: string): string {
  const scope = `[data-jav-stage] [data-jav-id="${rootToken}"]`;
  return `${scope}, ${scope} *, ${scope} *::before, ${scope} *::after { font-family: ${SYSTEM_FONT_STACK} !important; }`;
}
