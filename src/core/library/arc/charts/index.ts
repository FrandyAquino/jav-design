import { ARC_ANALYTICS_1 } from "./analytics.ts";
import { ARC_ANALYTICS_2 } from "./analytics2.ts";
import { ARC_GEO_BLOCKS } from "./geo.ts";
import { ARC_CHARTS_1 } from "./charts.ts";
import { ARC_CHARTS_2 } from "./charts2.ts";

/**
 * Gráficas (componentes «Arc/…», ids arc-<id>) y bloques de analítica («Arc/Block/…», ids arc-block-<id>) de Arc.
 * Los bloques usan instancias de las gráficas: integra los componentes antes que los bloques.
 */
export const ARC_CHART_COMPONENTS = { ...ARC_CHARTS_1, ...ARC_CHARTS_2 };
export const ARC_ANALYTICS_BLOCKS = { ...ARC_ANALYTICS_1, ...ARC_ANALYTICS_2, ...ARC_GEO_BLOCKS };
