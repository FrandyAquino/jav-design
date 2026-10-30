import type { JavNode } from "../../../model/types.ts";
import { col, line, t } from "../parts.ts";
import { block, title } from "./analytics.ts";
import { at, dot, paint, plot, swatch } from "./plot.ts";

/**
 * Las tres piezas geográficas de Arc, estilizadas (sin 3D ni trazados no se pueden dibujar fieles):
 * Revenue Globe (esfera con meridianos y focos), Customer Galaxy (nube de puntos por segmento) y
 * Choropleth Explorer (mapa de baldosas con la escala del acento).
 */

const meridian = (id: string, width: number, size: number): JavNode => ({ id, type: "ellipse", name: "Meridiano", x: (size - width) / 2, y: 0, width, height: size, stroke: { color: "$arc.border-strong", width: 1 } });
const parallel = (id: string, y: number, size: number): JavNode => ({ id, type: "frame", name: "Paralelo", x: 0, y, width: size, height: 1, fill: "$arc.border-strong" });

const HUBS: [string, number, number, number, string][] = [
  ["Europa", 168, 92, 26, "$arc.series-1"],
  ["Norteamérica", 74, 104, 22, "$arc.series-2"],
  ["Latinoamérica", 108, 196, 14, "$arc.series-3"],
  ["Asia-Pacífico", 236, 142, 12, "$arc.series-4"],
];

const SIZE = 280;
const revenueGlobe = block("arc-block-revenue-globe", "RevenueGlobe", 640, [
  title("arc-block-revenue-globe-head", "Ingresos por región", "Últimos 30 días · 1,24 M€"),
  line("arc-block-revenue-globe-body", "$arc.space.8", [
    {
      id: "arc-block-revenue-globe-sphere",
      type: "frame",
      name: "Globo",
      width: SIZE,
      height: SIZE,
      layout: "none",
      radius: 999,
      clip: true,
      fill: paint({ type: "radial", stops: ["$arc.accent-subtle", "$arc.surface-muted"] }),
      stroke: { color: "$arc.border", width: 1 },
      children: [
        meridian("arc-block-revenue-globe-m1", 170, SIZE),
        meridian("arc-block-revenue-globe-m2", 64, SIZE),
        parallel("arc-block-revenue-globe-p1", 96, SIZE),
        parallel("arc-block-revenue-globe-p2", 184, SIZE),
        ...HUBS.map(([, x, y, size, color], i) => dot(`arc-block-revenue-globe-hub-${i}`, [x, y], color, size)),
      ],
    },
    col("arc-block-revenue-globe-legend", "$arc.space.3", HUBS.map(([name, , , , color], i) => swatch(`arc-block-revenue-globe-key-${i}`, color, name, ["42 %", "31 %", "16 %", "11 %"][i])), { width: "fill" }),
  ], { width: "fill" }),
]);

// Puntos deterministas alrededor de tres centros (sin aleatoriedad: el kit debe ser estable).
const CLUSTERS: [string, string, number, number][] = [["Empresa", "$arc.series-1", 130, 110], ["Pymes", "$arc.series-2", 330, 170], ["Startups", "$arc.series-3", 230, 60]];
const OFFSETS: [number, number, number][] = [[0, 0, 12], [-38, 22, 8], [34, -18, 9], [-20, -34, 6], [42, 30, 7], [-56, -6, 5], [14, 44, 6], [60, 4, 5]];

const customerGalaxy = block("arc-block-customer-galaxy", "CustomerGalaxy", 640, [
  title("arc-block-customer-galaxy-head", "Galaxia de clientes", "Cada punto es una cuenta; el tamaño, sus ingresos"),
  plot(
    "arc-block-customer-galaxy-space",
    560,
    260,
    CLUSTERS.flatMap(([name, color, cx, cy], c) => [
      ...OFFSETS.map(([dx, dy, size], i) => dot(`arc-block-customer-galaxy-${c}-${i}`, [cx + dx, cy + dy], color, size, "$arc.surface-muted")),
      at(`arc-block-customer-galaxy-label-${c}`, cx - 24, cy + 58, name, { color: "$arc.text-secondary" }),
    ]),
    { radius: "$arc.radius.panel", fill: "$arc.surface-muted", clip: true },
  ),
  line("arc-block-customer-galaxy-legend", "$arc.space.5", CLUSTERS.map(([name, color], i) => swatch(`arc-block-customer-galaxy-key-${i}`, color, name, ["212", "1.480", "3.920"][i])), { width: "fill" }),
]);

// Mapa de baldosas de España (aproximado): [abreviatura, columna, fila, nivel 0–4].
const TILES: [string, number, number, number][] = [
  ["GA", 0, 0, 1], ["AS", 1, 0, 2], ["CB", 2, 0, 1], ["PV", 3, 0, 3], ["NA", 4, 0, 1], ["CT", 6, 0, 4],
  ["CL", 1, 1, 2], ["LR", 3, 1, 0], ["AR", 5, 1, 1],
  ["EX", 0, 2, 0], ["MD", 2, 2, 4], ["CM", 3, 2, 1], ["VC", 5, 2, 3], ["IB", 6, 2, 2],
  ["AN", 1, 3, 3], ["MC", 4, 3, 1], ["CN", 0, 4, 2],
];
const LEVELS = ["$arc.track", "$arc.meter-4", "$arc.meter-3", "$arc.meter-2", "$arc.accent"];
const TILE = 52;

const choropleth = block("arc-block-choropleth-explorer", "ChoroplethExplorer", 640, [
  title("arc-block-choropleth-explorer-head", "Pedidos por comunidad", "Octubre 2026 · por cada 10.000 habitantes"),
  plot(
    "arc-block-choropleth-explorer-map",
    7 * (TILE + 6),
    5 * (TILE + 6),
    TILES.map(([abbr, c, r, level], i) => ({
      id: `arc-block-choropleth-explorer-tile-${i}`,
      type: "frame" as const,
      name: abbr,
      x: c * (TILE + 6),
      y: r * (TILE + 6),
      width: TILE,
      height: TILE,
      layout: "horizontal" as const,
      align: "center" as const,
      justify: "center" as const,
      radius: 12,
      fill: LEVELS[level],
      ...(abbr === "MD" ? { stroke: { color: "$arc.foreground", width: 2 } } : {}),
      children: [t(`arc-block-choropleth-explorer-tile-${i}-text`, abbr, { fontSize: "$arc.text.size.xs", fontWeight: "$arc.text.weight.medium", letterSpacing: 0, color: level >= 3 ? "$arc.accent-foreground" : "$arc.text-secondary" })],
    })),
  ),
  line("arc-block-choropleth-explorer-scale", 4, [
    t("arc-block-choropleth-explorer-low", "Menos", { fontSize: "$arc.text.size.xs", letterSpacing: 0, color: "$arc.text-muted" }),
    ...LEVELS.map((fill, i) => ({ id: `arc-block-choropleth-explorer-step-${i}`, type: "frame" as const, name: "Nivel", width: 28, height: 10, radius: 3, fill })),
    t("arc-block-choropleth-explorer-high", "Más · Madrid: 41,2", { fontSize: "$arc.text.size.xs", letterSpacing: 0, color: "$arc.text-muted" }),
  ]),
]);

export const ARC_GEO_BLOCKS = { revenueGlobe, customerGalaxy, choropleth };
