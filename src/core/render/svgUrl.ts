/**
 * `url()` de un SVG generado por Jav (sin red). En base64 y no con `%`: es la única forma que admiten las copias
 * compartidas, el sitio estático y las portadas de Inicio (`validateShareHtml`). El SVG debe ser ASCII.
 */
export const svgUrl = (svg: string): string => `url("data:image/svg+xml;base64,${btoa(svg)}")`;
