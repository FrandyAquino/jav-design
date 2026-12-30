/** Topes y motivos de la conversión de Figma, aparte del conversor: el editor los usa sin cargar el catálogo de fuentes. */
export const FIG_CONVERT_LIMITS = {
  maxNodeChanges: 200_000,
  maxNodes: 20_000,
  maxPasteNodes: 2000,
  maxDepth: 64,
  maxPages: 50,
  maxPoints: 500_000,
  imageBudgetChars: 16_000_000,
  maxWarnings: 20,
  maxDocChars: 24 * 1024 * 1024,
} as const;

/** Motivos de error de la conversión (en minúscula, «Copy exacto»). */
export const FIG_CONVERT_ERRORS = {
  tooManyLayers: "tiene más de 200 000 capas",
  noPages: "no tiene páginas que importar",
  nothingToPaste: "no hay capas que pegar",
  tooManyPasteLayers: "tiene más de 2000 capas; copia menos a la vez o importa el archivo .fig",
} as const;
