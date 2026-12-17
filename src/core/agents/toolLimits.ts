/**
 * Topes de los parámetros de las herramientas `jav_*`. Los leen el esquema del MCP (lo que el agente ve) y el RPC
 * (lo que se recorta o rechaza de verdad), así que un tope cambia en los dos a la vez.
 */

/**
 * Capturas y exportar imagen: escala y px de canvas alrededor del nodo; fuera de rango se recorta. `maxSide`: lado
 * máximo de la imagen en px; el editor baja la escala para no pasarlo.
 */
export const CAPTURE_LIMITS = { minScale: 0.25, maxScale: 3, defaultScale: 1, maxContext: 800, maxSide: 4000 } as const;

/**
 * Solo `jav_screenshot` (no exportar imagen): los modelos reducen las imágenes de más de ~1568 px por lado, así que
 * una captura mayor gasta contexto sin ganar detalle; el editor baja la escala y el texto lo dice. `layout*`: capas
 * medidas en el DOM que acompañan a la captura (profundidad desde el nodo, cuántas y caracteres del texto).
 */
export const AGENT_CAPTURE_LIMITS = { maxSide: 1568, minSide: 256, layoutItems: 40, layoutDepth: 2, layoutChars: 3000 } as const;

export const DESIGN_LIMITS = { jsonBytes: 64 * 1024, imageBase64: 4 * 1024 * 1024, ttlMs: 15 * 60_000, tickets: 128, assetBytes: 32 * 1024 * 1024 } as const;

/** Resolución de cada diapositiva de `jav_export_presentation` (el tope de diapositivas es `MAX_SLIDES`). */
export const SLIDE_LIMITS = { minScale: 1, maxScale: 3, defaultScale: 2 } as const;

/** Niveles de hijos de `jav_get_nodes`; fuera de rango se recorta (los agentes piden 12 o 20). */
export const NODE_DEPTH = { max: 10, default: 2 } as const;

/** Resultados de `jav_search_nodes`. */
export const MAX_SEARCH_RESULTS = 50;

/** `jav_list_fonts`: texto de búsqueda y familias de Google por respuesta. */
export const FONT_LIST_LIMITS = { maxQuery: 64, maxLimit: 50, defaultLimit: 20 } as const;

/** `jav_list_icons` (spec 033 · D12): texto de búsqueda e iconos por familia. */
export const ICON_LIST_LIMITS = { maxQuery: 64, maxLimit: 100, defaultLimit: 30 } as const;

/** Nodos por exportación de código con `ids` (spec 028 · D4). */
export const MAX_EXPORT_IDS = 50;

/** Páginas de resultados de `jav_stock_photo`. */
export const MAX_STOCK_PAGE = 100;

/**
 * `detail: "concise"` de `jav_get_nodes`/`jav_get_state`: caracteres de texto, nombre y color, nodos por respuesta
 * (los que no caben quedan como `childCount`) y raíces de la página que lista `jav_get_state`.
 */
export const CONCISE_LIMITS = { textChars: 80, nameChars: 64, colorChars: 40, maxNodes: 400, topLevel: 100 } as const;

/** Propuestas temporales: sin colas de navegador ni renders fuera de estos topes. */
export const PROPOSAL_PREVIEW_LIMITS = {
  ops: 500, inputBytes: 2 * 1024 * 1024, documentBytes: 24 * 1024 * 1024,
  documentNodes: 10_000, renderedNodes: 1500, depth: 32,
  htmlBytes: 8 * 1024 * 1024, imageBytes: 6 * 1024 * 1024,
  maxSide: 2048, pixels: 4_194_304, timeoutMs: 20_000, concurrency: 1,
} as const;
