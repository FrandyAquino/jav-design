import type { JavNode } from "../../../model/types.ts";
import { col, line, medium, small, t } from "../parts.ts";
import { at, axis, box, miles, card, columns, conic, delta, dot, figure, hline, plot, polyline, readout, ring, scale, spacer, swatch, type Pt } from "./plot.ts";

/**
 * Gráficas de Arc (1/2): Line Chart, Bar Chart, Donut Chart, Streamgraph, Brush Chart, Waffle Chart, Slope Chart,
 * Sparkline, Gauge, Activity Heatmap y Animated Counter, en reposo (sin cursor, sin animación).
 * Las líneas son segmentos girados; los anillos, degradados angulares con hueco (ver plot.ts).
 */

const MONTHS = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

/** Ticks del eje de valores a la derecha de una gráfica (`.gutter` de Arc: 52 px). */
const gutter = (id: string, h: number, ticks: [number, string][], max: number, min = 0): JavNode =>
  plot(id, 52, h, ticks.map(([v, l], i) => at(`${id}-${i}`, 10, h - ((v - min) / (max - min)) * h - 6, l)), { name: "Eje" });

/** Rejilla horizontal para los mismos ticks. */
const gridLines = (id: string, w: number, h: number, ticks: number[], max: number, min = 0): JavNode[] =>
  ticks.map((v, i) => hline(`${id}-${i}`, Math.min(h - 1, h - ((v - min) / (max - min)) * h), w, v === min ? "$arc.border-strong" : "$arc.border"));

// Line Chart: dos series (este año y el anterior) sobre doce meses.
const LC_W = 460;
const LC_H = 200;
const LC_A = [42, 44, 47, 46, 51, 55, 58, 57, 62, 66, 71, 74];
const LC_B = [31, 33, 34, 36, 35, 38, 41, 43, 42, 45, 47, 50];
const lcA = scale(LC_A, LC_W, LC_H, 20, 80, 0);
const lcB = scale(LC_B, LC_W, LC_H, 20, 80, 0);
const lineChart = card("arc-line-chart", "Arc/LineChart", 560, [
  readout("arc-line-chart-head", "Ingresos recurrentes", "74.200 €", "Diciembre · +48 % frente a 2024"),
  line("arc-line-chart-legend", "$arc.space.4", [swatch("arc-line-chart-legend-a", "$arc.series-1", "2025", undefined, "dash"), swatch("arc-line-chart-legend-b", "$arc.series-3", "2024", undefined, "dash")]),
  col("arc-line-chart-chart", 8, [
    line("arc-line-chart-row", 0, [
      plot("arc-line-chart-plot", LC_W, LC_H, [
        ...gridLines("arc-line-chart-grid", LC_W, LC_H, [20, 40, 60, 80], 80, 20),
        ...polyline("arc-line-chart-b", lcB, "$arc.series-3", 2),
        ...polyline("arc-line-chart-a", lcA, "$arc.series-1", 2),
        dot("arc-line-chart-a-end", lcA[11], "$arc.series-1"),
        dot("arc-line-chart-b-end", lcB[11], "$arc.series-3"),
      ]),
      gutter("arc-line-chart-ticks", LC_H, [[20, "20 k"], [40, "40 k"], [60, "60 k"], [80, "80 k"]], 80, 20),
    ], { align: "start" }),
    axis("arc-line-chart-axis", ["Ene", "Mar", "May", "Jul", "Sep", "Dic"], { width: LC_W }),
  ]),
]);

// Bar Chart: doce días con la media discontinua; la última barra en el acento (la más reciente).
const BC = [1010, 760, 690, 1120, 1240, 980, 1050, 1180, 1320, 870, 790, 1260];
const BC_W = 460;
const BC_H = 180;
const BC_MAX = 1500;
const BC_MEAN = Math.round(BC.reduce((a, b) => a + b, 0) / BC.length);
const barChart = card("arc-bar-chart", "Arc/BarChart", 560, [
  readout("arc-bar-chart-head", "Sesiones diarias", miles(BC_MEAN), "Media de los últimos 12 días", "de media"),
  col("arc-bar-chart-chart", 8, [
    line("arc-bar-chart-row", 0, [
      plot("arc-bar-chart-plot", BC_W, BC_H, [
        ...gridLines("arc-bar-chart-grid", BC_W, BC_H, [0, 500, 1000, 1500], BC_MAX),
        { ...columns("arc-bar-chart-bars", BC, BC_H, (i) => (i === BC.length - 1 ? "$arc.accent" : "$arc.meter-2"), { gap: 8, max: BC_MAX, radius: [4, 4, 0, 0], width: BC_W }), x: 0, y: 0 },
        { id: "arc-bar-chart-mean", type: "frame", name: "Media", x: 0, y: Math.round(BC_H - (BC_MEAN / BC_MAX) * BC_H), width: BC_W, height: 1, stroke: { color: "$arc.text-secondary", width: 1, style: "dashed" } },
      ]),
      plot("arc-bar-chart-ticks", 52, BC_H, [
        at("arc-bar-chart-tick-0", 10, BC_H - 6, "0"),
        at("arc-bar-chart-tick-1", 10, BC_H - (500 / BC_MAX) * BC_H - 6, "500"),
        at("arc-bar-chart-tick-mean", 10, BC_H - (BC_MEAN / BC_MAX) * BC_H - 6, miles(BC_MEAN), { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" }),
        at("arc-bar-chart-tick-3", 10, -6 + 6, "1.500"),
      ], { name: "Eje" }),
    ], { align: "start" }),
    line("arc-bar-chart-axis", 8, ["X", "J", "V", "S", "D", "L", "M", "X", "J", "V", "S", "D"].map((d, i) => small(`arc-bar-chart-axis-${i}`, d, { width: "fill", textAlign: "center" })), { width: BC_W }),
  ]),
]);

// Donut Chart: cuatro canales con una rendija de superficie entre arcos.
const DONUT: [string, string, number][] = [["Orgánico", "$arc.series-1", 0.42], ["Directo", "$arc.series-2", 0.26], ["Referidos", "$arc.series-3", 0.19], ["Redes sociales", "$arc.series-4", 0.13]];
const GAP = 0.006;
const donutChart = card("arc-donut-chart", "Arc/DonutChart", 460, [
  line("arc-donut-chart-head", "$arc.space.3", [medium("arc-donut-chart-title", "Tráfico por canal", { width: "fill" }), small("arc-donut-chart-range", "Últimos 30 días")], { width: "fill" }),
  line("arc-donut-chart-body", "$arc.space.6", [
    ring("arc-donut-chart-ring", 184, 26, conic(DONUT.flatMap(([, c, s]) => [[c, s - GAP], ["$arc.surface", GAP]] as [string, number][])), [
      small("arc-donut-chart-center-label", "Visitas", { color: "$arc.text-secondary" }),
      figure("arc-donut-chart-center-value", "48.200", "$arc.text.size.2xl"),
      small("arc-donut-chart-center-meta", "+6,1 % este mes"),
    ]),
    col("arc-donut-chart-legend", 10, DONUT.map(([l, c, s], i) => line(`arc-donut-chart-legend-${i}`, 8, [swatch(`arc-donut-chart-legend-${i}-key`, c, l), spacer(`arc-donut-chart-legend-${i}-gap`), small(`arc-donut-chart-legend-${i}-pct`, `${Math.round(s * 100)} %`, { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" })], { width: "fill" })), { width: "fill" }),
  ], { width: "fill" }),
]);

// Streamgraph: tres capas apiladas por semana sobre una línea base centrada (escalones en lugar de curvas).
const STREAM: [string, string, number[]][] = [
  ["Correo", "$arc.series-1", [34, 42, 40, 36, 44, 52, 58, 54, 48, 46]],
  ["Chat", "$arc.series-2", [26, 34, 40, 46, 50, 48, 44, 40, 38, 42]],
  ["Teléfono", "$arc.series-3", [20, 18, 20, 24, 22, 18, 16, 14, 16, 18]],
];
const ST_H = 180;
const ST_K = ST_H / 160;
const streamgraph = card("arc-streamgraph", "Arc/Streamgraph", 560, [
  readout("arc-streamgraph-head", "Tickets de soporte", "106", "Semana 10 · por canal", "tickets", [
    col("arc-streamgraph-legend", 6, STREAM.map(([l, c], i) => swatch(`arc-streamgraph-legend-${i}`, c, l))),
  ]),
  col("arc-streamgraph-chart", 8, [
    line("arc-streamgraph-plot", 2, STREAM[0][2].map((_, w) => col(`arc-streamgraph-week-${w}`, 0, STREAM.map(([, c, v], s) => ({
      id: `arc-streamgraph-week-${w}-${s}`, type: "frame" as const, name: STREAM[s][0], width: "fill" as const, height: Math.round(v[w] * ST_K), fill: c,
      radius: (s === 0 ? [6, 6, 0, 0] : s === STREAM.length - 1 ? [0, 0, 6, 6] : 0) as [number, number, number, number] | number,
    })), { width: "fill", height: "fill", justify: "center" })), { width: "fill", height: ST_H, align: "stretch" }),
    axis("arc-streamgraph-axis", ["Sem 1", "Sem 4", "Sem 7", "Sem 10"]),
  ], { width: "fill" }),
]);

// Brush Chart: serie densa ampliada arriba y franja de vista general con la ventana seleccionada.
const BR_ALL = [38, 42, 45, 52, 49, 55, 61, 58, 60, 66, 63, 70, 74, 72, 80, 83];
const BR_ZOOM = [58, 56, 54, 57, 60, 64, 66, 64, 63, 67, 70, 73, 74, 71, 69, 72];
const BR_W = 512;
const BR_H = 170;
const brZ = scale(BR_ZOOM, BR_W, BR_H, 50, 80, 0);
const brushChart = card("arc-brush-chart", "Arc/BrushChart", 560, [
  readout("arc-brush-chart-head", "Latencia p95", "72", "8 – 23 de agosto · 16 días", "ms"),
  plot("arc-brush-chart-plot", BR_W, BR_H, [
    ...gridLines("arc-brush-chart-grid", BR_W, BR_H, [50, 60, 70, 80], 80, 50),
    { id: "arc-brush-chart-event", type: "frame", name: "Evento", x: brZ[4][0], y: 0, width: 1, height: BR_H, stroke: { color: "$arc.warning", width: 1, style: "dashed" } },
    at("arc-brush-chart-event-label", brZ[4][0] + 6, 4, "Despliegue 4.2", { color: "$arc.warning", fontWeight: "$arc.text.weight.medium" }),
    ...polyline("arc-brush-chart-line", brZ, "$arc.accent", 2),
    dot("arc-brush-chart-end", brZ[brZ.length - 1], "$arc.accent"),
  ]),
  col("arc-brush-chart-overview", 6, [
    plot("arc-brush-chart-strip", BR_W, 44, [
      { ...columns("arc-brush-chart-mini", BR_ALL, 44, () => "$arc.meter-3", { gap: 3, max: 90, radius: [2, 2, 0, 0], width: BR_W }), x: 0, y: 0 },
      { id: "arc-brush-chart-window", type: "frame", name: "Ventana", x: 256, y: 0, width: 205, height: 44, radius: 6, fill: "$arc.accent-subtle", stroke: { color: "$arc.accent", width: 1.5 } },
      box("arc-brush-chart-handle-l", 252, 12, 8, 20, "$arc.surface", { radius: 4, stroke: { color: "$arc.accent", width: 1.5 } }),
      box("arc-brush-chart-handle-r", 457, 12, 8, 20, "$arc.surface", { radius: 4, stroke: { color: "$arc.accent", width: 1.5 } }),
    ]),
    axis("arc-brush-chart-axis", ["1 jul", "15 jul", "1 ago", "15 ago", "31 ago"], { width: BR_W }),
  ]),
]);

// Waffle Chart: diez por diez, una celda por punto porcentual.
const WAFFLE: [string, string, number][] = [["Búsqueda", "$arc.series-1", 38], ["Redes sociales", "$arc.series-2", 27], ["Eventos", "$arc.series-3", 21], ["Otros", "$arc.series-4", 14]];
const WAFFLE_CELLS = WAFFLE.flatMap(([, c, n]) => Array.from({ length: n }, () => c));
const waffleChart = card("arc-waffle-chart", "Arc/WaffleChart", 500, [
  line("arc-waffle-chart-head", "$arc.space.3", [col("arc-waffle-chart-copy", 2, [medium("arc-waffle-chart-title", "Presupuesto de marketing"), small("arc-waffle-chart-sub", "Cada celda es un 1 % · 84.000 € en el trimestre")], { width: "fill" })], { width: "fill" }),
  line("arc-waffle-chart-body", "$arc.space.6", [
    { id: "arc-waffle-chart-grid", type: "frame", name: "Celdas", width: 216, layout: "horizontal", wrap: true, gap: 4, children: WAFFLE_CELLS.map((c, i) => ({ id: `arc-waffle-chart-cell-${i}`, type: "frame" as const, name: "Celda", width: 18, height: 18, radius: 5, fill: c })) },
    col("arc-waffle-chart-legend", 12, WAFFLE.map(([l, c, n], i) => line(`arc-waffle-chart-legend-${i}`, 8, [swatch(`arc-waffle-chart-legend-${i}-key`, c, l, undefined, "square"), spacer(`arc-waffle-chart-legend-${i}-gap`), small(`arc-waffle-chart-legend-${i}-pct`, `${n} %`, { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" })], { width: "fill" })), { width: "fill" }),
  ], { width: "fill" }),
]);

// Slope Chart: antes y después en dos ejes, con el cambio de puesto junto a cada valor.
const SLOPE: [string, number, number, string, string][] = [
  ["Arc", 19, 31, "▲ 2", "$arc.accent"],
  ["Nimbus", 29, 27, "▼ 1", "$arc.series-1"],
  ["Ola", 24, 22, "▼ 1", "$arc.series-2"],
  ["Prisma", 14, 12, "", "$arc.series-3"],
  ["Vértice", 9, 7, "", "$arc.series-4"],
];
const SL_W = 512;
const SL_H = 200;
const SL_L = 150;
const SL_R = 362;
const slY = (v: number) => 10 + (1 - (v - 5) / 30) * (SL_H - 20);
const slopeChart = card("arc-slope-chart", "Arc/SlopeChart", 560, [
  readout("arc-slope-chart-head", "Cuota de mercado", "31 %", "Arc pasa del tercer al primer puesto", "Arc en 2025"),
  col("arc-slope-chart-chart", 8, [
    line("arc-slope-chart-years", 0, [small("arc-slope-chart-y1", "2024", { width: SL_L, textAlign: "right" }), spacer("arc-slope-chart-ys"), small("arc-slope-chart-y2", "2025", { width: SL_W - SL_R })], { width: SL_W }),
    plot("arc-slope-chart-plot", SL_W, SL_H, [
      { id: "arc-slope-chart-axis-l", type: "frame", name: "Eje", x: SL_L, y: 0, width: 1, height: SL_H, fill: "$arc.border-strong" },
      { id: "arc-slope-chart-axis-r", type: "frame", name: "Eje", x: SL_R, y: 0, width: 1, height: SL_H, fill: "$arc.border-strong" },
      ...SLOPE.flatMap(([name, a, b, move, c], i): JavNode[] => {
        const p1: Pt = [SL_L, slY(a)];
        const p2: Pt = [SL_R, slY(b)];
        const strong = i === 0;
        return [
          ...polyline(`arc-slope-chart-${i}-line`, [p1, p2], c, strong ? 2.5 : 1.5),
          dot(`arc-slope-chart-${i}-a`, p1, c, strong ? 9 : 7),
          dot(`arc-slope-chart-${i}-b`, p2, c, strong ? 9 : 7),
          at(`arc-slope-chart-${i}-la`, 0, p1[1] - 6, `${name}  ${a} %`, { width: SL_L - 12, textAlign: "right", color: strong ? "$arc.foreground" : "$arc.text-secondary", ...(strong ? { fontWeight: "$arc.text.weight.medium" } : {}) }),
          at(`arc-slope-chart-${i}-lb`, SL_R + 12, p2[1] - 6, `${b} %  ${move}`.trim(), { color: move.startsWith("▲") ? "$arc.success" : move ? "$arc.danger" : "$arc.text-secondary", ...(strong ? { fontWeight: "$arc.text.weight.medium" } : {}) }),
        ];
      }),
    ]),
  ]),
]);

// Sparkline: tendencia compacta junto a una cifra.
const SPARK = [42, 45, 44, 48, 47, 51, 50, 49, 54, 56, 55, 59, 62];
const spPts = scale(SPARK, 276, 52, undefined, undefined, 4);
const sparkline = col("arc-sparkline", "$arc.space.3", [
  line("arc-sparkline-caption", "$arc.space.2", [t("arc-sparkline-label", "Usuarios activos", { color: "$arc.text-secondary", width: "fill" }), t("arc-sparkline-value", "12.480", { fontSize: "$arc.text.size.lg", fontWeight: "$arc.text.weight.medium" }), small("arc-sparkline-delta", "+8,2 %", { fontWeight: "$arc.text.weight.medium", color: "$arc.success" })], { width: "fill", align: "end" }),
  plot("arc-sparkline-plot", 280, 56, [hline("arc-sparkline-base", 55, 280), ...polyline("arc-sparkline-line", spPts.map(([x, y]) => [x + 2, y] as Pt), "$arc.success", 2.5), dot("arc-sparkline-end", [spPts[12][0] + 2, spPts[12][1]], "$arc.success", 7)]),
], { name: "Arc/Sparkline", reusable: true, width: 280 });

// Gauge: arco de 270° con extremos redondos sobre un tinte del mismo color.
const G_SIZE = 176;
const G_THICK = 14;
const G_VALUE = 0.72;
const gPoint = (deg: number): Pt => {
  const r = (G_SIZE - G_THICK) / 2;
  const a = (deg * Math.PI) / 180;
  return [G_SIZE / 2 + r * Math.sin(a), G_SIZE / 2 - r * Math.cos(a)];
};
const cap = (id: string, p: Pt): JavNode => ({ id, type: "ellipse", name: "Extremo", x: p[0] - G_THICK / 2, y: p[1] - G_THICK / 2, width: G_THICK, height: G_THICK, fill: "$arc.accent" });
const gaugeRing = ring("arc-gauge-ring", G_SIZE, G_THICK, conic([["$arc.accent", 0.75 * G_VALUE], ["$arc.accent-subtle", 0.75 * (1 - G_VALUE)], ["transparent", 0.25]], 225), [
  line("arc-gauge-number", 1, [figure("arc-gauge-value", "72", "$arc.text.size.3xl", { lineHeight: 1 }), t("arc-gauge-unit", "%", { color: "$arc.text-secondary", fontSize: "$arc.text.size.base" })], { align: "end" }),
  small("arc-gauge-status", "Holgado", { fontWeight: "$arc.text.weight.medium", color: "$arc.accent-strong" }),
]);
gaugeRing.children!.splice(1, 0, cap("arc-gauge-cap-start", gPoint(225)), cap("arc-gauge-cap-end", gPoint(225 + 270 * G_VALUE)));
/** Overrides de una instancia de Gauge con otro valor (0–1) y color. */
export const gaugeOverrides = (value: number, color: string): Record<string, Record<string, unknown>> => {
  const end = gPoint(225 + 270 * value);
  return {
    "arc-gauge-ring-arc": { fill: conic([[color, 0.75 * value], [`${color}-subtle`, 0.75 * (1 - value)], ["transparent", 0.25]], 225) },
    "arc-gauge-cap-start": { fill: color },
    "arc-gauge-cap-end": { fill: color, x: end[0] - G_THICK / 2, y: end[1] - G_THICK / 2 },
    "arc-gauge-value": { text: String(Math.round(value * 100)) },
  };
};
const gauge = col("arc-gauge", 10, [
  { ...gaugeRing, height: Math.round(G_SIZE * 0.9), clip: true },
  col("arc-gauge-caption", 3, [medium("arc-gauge-label", "Capacidad del clúster"), small("arc-gauge-detail", "36 de 50 nodos en uso")], { align: "center" }),
], { name: "Arc/Gauge", reusable: true, width: 220, align: "center" });

// Activity Heatmap: ocho semanas por siete días, cinco niveles.
const LEVELS = ["$arc.surface-muted", "$arc.meter-4", "$arc.meter-3", "$arc.meter-2", "$arc.accent"];
const level = (d: number, w: number) => {
  const v = (Math.sin(w * 1.7 + d * 2.3) + Math.cos(w * 0.6 - d) + (d >= 5 ? -1.2 : 0.4) + w / 9) * 1.1;
  return Math.max(0, Math.min(4, Math.round(v + 1.2)));
};
const HM_CELL = 18;
const HM_GAP = 4;
const activityHeatmap = card("arc-activity-heatmap", "Arc/ActivityHeatmap", 420, [
  col("arc-activity-heatmap-head", 2, [medium("arc-activity-heatmap-title", "1.284 contribuciones"), small("arc-activity-heatmap-sub", "Últimas 8 semanas · racha de 9 días")]),
  col("arc-activity-heatmap-body", 6, [
    line("arc-activity-heatmap-months", 0, [{ id: "arc-activity-heatmap-months-pad", type: "frame", name: "Hueco", width: 28, height: 1 }, ...["Sep", "Oct", "Nov"].map((m, i) => small(`arc-activity-heatmap-month-${i}`, m, { width: Math.round(((HM_CELL + HM_GAP) * 8) / 3) }))]),
    line("arc-activity-heatmap-row", 0, [
      col("arc-activity-heatmap-days", HM_GAP, ["L", "", "X", "", "V", "", "D"].map((d, i) => small(`arc-activity-heatmap-day-${i}`, d || " ", { height: HM_CELL, width: 28, lineHeight: 1.5 }))),
      { id: "arc-activity-heatmap-grid", type: "frame", name: "Días", width: 8 * HM_CELL + 7 * HM_GAP, layout: "horizontal", wrap: true, gap: HM_GAP, children: Array.from({ length: 56 }, (_, k) => ({ id: `arc-activity-heatmap-cell-${k}`, type: "frame" as const, name: "Día", width: HM_CELL, height: HM_CELL, radius: 5, fill: LEVELS[level(Math.floor(k / 8), k % 8)] })) },
    ], { align: "start" }),
  ]),
  line("arc-activity-heatmap-legend", 6, [small("arc-activity-heatmap-legend-less", "Menos"), ...LEVELS.map((c, i) => ({ id: `arc-activity-heatmap-legend-${i}`, type: "frame" as const, name: "Nivel", width: 12, height: 12, radius: 3, fill: c })), small("arc-activity-heatmap-legend-more", "Más")], { width: "fill", justify: "end" }),
], { width: 320 });

// Animated Counter: el total en reposo, con lo que ha cambiado debajo.
const animatedCounter = col("arc-animated-counter", "$arc.space.2", [
  t("arc-animated-counter-label", "Pedidos de hoy", { color: "$arc.text-secondary" }),
  line("arc-animated-counter-row", "$arc.space.3", [figure("arc-animated-counter-value", "2.847", "$arc.text.size.5xl"), delta("arc-animated-counter-delta", "+132", "success")], { align: "center" }),
  small("arc-animated-counter-note", "132 más en la última hora · actualizado hace 4 s"),
], { name: "Arc/AnimatedCounter", reusable: true, width: 320 });

export const ARC_CHARTS_1 = { lineChart, barChart, donutChart, streamgraph, brushChart, waffleChart, slopeChart, sparkline, gauge, activityHeatmap, animatedCounter };
export { MONTHS };
