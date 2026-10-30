import type { JavNode } from "../../../model/types.ts";
import { use, type Overrides } from "../blocks/shell.ts";
import { col, icon, line, medium, small, t } from "../parts.ts";
import { at, axis, box, card, columns, delta, figure, hline, plot, readout, spacer, swatch } from "./plot.ts";

/**
 * Bloques de analítica de Arc (1/2): Metrics Dashboard, Revenue Explorer, Journey Flow, Cohort Retention, Uptime Status,
 * Usage Forecast, MRR Waterfall, Metric Explorer, Activity Terrain y KPI Drilldown. Reutilizan las gráficas del kit
 * como instancias (sin su marco de tarjeta) y solo dibujan lo propio de cada bloque.
 */

/** Gráfica del kit incrustada en un bloque: sin borde, sombra ni relleno propio. */
export const embed = (id: string, ref: string, overrides?: Overrides, extra: Partial<JavNode> = {}): JavNode =>
  use(id, ref, overrides, { padding: 0, stroke: { color: "$arc.border", width: 1, visible: false }, shadow: { x: 0, y: 0, blur: 0, color: "$arc.shadow.resting", visible: false }, ...extra });

export const block = (id: string, name: string, width: number, children: JavNode[], extra: Partial<JavNode> = {}): JavNode =>
  card(id, `Arc/Block/${name}`, width, children, { padding: "$arc.space.8", gap: "$arc.space.6", ...extra });

export const title = (id: string, text: string, sub: string, right: JavNode[] = []): JavNode =>
  line(id, "$arc.space.3", [col(`${id}-copy`, 2, [t(`${id}-title`, text, { fontFamily: "$arc.font.display", fontSize: "$arc.text.size.xl", fontWeight: "$arc.text.weight.medium", letterSpacing: -0.44 }), small(`${id}-sub`, sub, { fontSize: "$arc.text.size.sm" })], { width: "fill" }), ...right], { width: "fill" });

export const seg3 = (id: string, a: string, b: string, c: string): JavNode =>
  use(id, "arc-segmented", { "arc-segmented-day-label": { text: a }, "arc-segmented-week-label": { text: b }, "arc-segmented-month-label": { text: c } });

const divider = (id: string): JavNode => ({ id, type: "frame", name: "Separador", width: "fill", height: 1, fill: "$arc.border" });

// Metrics Dashboard: pestañas de KPI, una gráfica y las páginas y fuentes principales.
const KPIS: [string, string, string, boolean][] = [["Visitantes", "84.210", "+12,4 %", true], ["Páginas vistas", "312.900", "+8,1 %", true], ["Rebote", "38,2 %", "−2,3 pp", true], ["Duración media", "2 min 41 s", "−4 %", false]];
const kpiTab = (id: string, [l, v, d, good]: [string, string, string, boolean], active: boolean): JavNode =>
  col(id, 4, [small(`${id}-label`, l, { color: active ? "$arc.foreground" : "$arc.text-secondary" }), line(`${id}-row`, 8, [figure(`${id}-value`, v, "$arc.text.size.xl"), small(`${id}-delta`, d, { fontWeight: "$arc.text.weight.medium", color: good ? "$arc.success" : "$arc.danger" })], { align: "end" })],
    { name: l, width: "fill", padding: ["$arc.space.4", "$arc.space.5"], ...(active ? { fill: "$arc.surface-muted", radius: "$arc.radius.control" } : {}) });
const listRows = (id: string, heading: string, rows: [string, string, number][]): JavNode =>
  col(id, 8, [
    line(`${id}-head`, 8, [medium(`${id}-title`, heading, { width: "fill" }), small(`${id}-col`, "Visitantes")], { width: "fill" }),
    ...rows.map(([l, v, w], i) => line(`${id}-${i}`, 8, [
      line(`${id}-${i}-bar`, 0, [t(`${id}-${i}-label`, l)], { width: Math.round(w * 2.6), height: 30, padding: [0, 10], radius: 8, fill: "$arc.accent-subtle" }),
      spacer(`${id}-${i}-gap`),
      t(`${id}-${i}-value`, v, { fontFamily: "$arc.font.mono" }),
    ], { width: "fill" })),
  ], { width: "fill" });
const metricsDashboard = block("arc-block-metrics-dashboard", "MetricsDashboard", 1040, [
  title("arc-block-metrics-dashboard-head", "Analítica", "atlas.app · últimos 30 días", [seg3("arc-block-metrics-dashboard-range", "7 días", "30 días", "12 meses")]),
  line("arc-block-metrics-dashboard-kpis", 4, KPIS.map((k, i) => kpiTab(`arc-block-metrics-dashboard-kpi-${i}`, k, i === 0)), { width: "fill", padding: 4, radius: "$arc.radius.panel", stroke: { color: "$arc.border", width: 1 } }),
  embed("arc-block-metrics-dashboard-chart", "arc-bar-chart", { "arc-bar-chart-head-kind": { text: "Visitantes diarios" }, "arc-bar-chart-head-value": { text: "2.807" }, "arc-bar-chart-head-when": { text: "Media de los últimos 12 días" }, "arc-bar-chart-tick-mean": { text: "2.807" }, "arc-bar-chart-tick-1": { text: "1.500" }, "arc-bar-chart-tick-3": { text: "4.500" } }, { width: "fill" }),
  divider("arc-block-metrics-dashboard-div"),
  line("arc-block-metrics-dashboard-lists", "$arc.space.8", [
    listRows("arc-block-metrics-dashboard-pages", "Páginas principales", [["/precios", "18.402", 100], ["/", "15.930", 86], ["/blog/arc-2", "9.214", 52], ["/docs/inicio", "6.880", 40]]),
    listRows("arc-block-metrics-dashboard-sources", "Fuentes", [["Google", "34.120", 100], ["Directo", "21.660", 64], ["Newsletter", "8.930", 30], ["LinkedIn", "5.210", 20]]),
  ], { width: "fill", align: "start" }),
]);

// Revenue Explorer: la serie de ingresos con su franja de zoom (Brush Chart) y las cifras del tramo.
const revenueExplorer = block("arc-block-revenue-explorer", "RevenueExplorer", 640, [
  title("arc-block-revenue-explorer-head", "Ingresos", "Arrastra la ventana para acotar el tramo", [seg3("arc-block-revenue-explorer-metric", "MRR", "Nuevos", "Neto")]),
  line("arc-block-revenue-explorer-stats", "$arc.space.8", [
    col("arc-block-revenue-explorer-s1", 2, [small("arc-block-revenue-explorer-s1-l", "MRR al cierre"), figure("arc-block-revenue-explorer-s1-v", "128.430 €", "$arc.text.size.xl")]),
    col("arc-block-revenue-explorer-s2", 2, [small("arc-block-revenue-explorer-s2-l", "Crecimiento del tramo"), figure("arc-block-revenue-explorer-s2-v", "+9,6 %", "$arc.text.size.xl", { color: "$arc.success" })]),
    col("arc-block-revenue-explorer-s3", 2, [small("arc-block-revenue-explorer-s3-l", "Nuevas cuentas"), figure("arc-block-revenue-explorer-s3-v", "214", "$arc.text.size.xl")]),
  ], { width: "fill" }),
  embed("arc-block-revenue-explorer-chart", "arc-brush-chart", { "arc-brush-chart-head": { visible: false }, "arc-brush-chart-event-label": { text: "Subida de precios" } }),
]);

// Journey Flow: el Sankey de recorridos con el filtro de canal.
const journeyFlow = block("arc-block-journey-flow", "JourneyFlow", 700, [
  title("arc-block-journey-flow-head", "Recorridos", "De la primera visita a la activación", [seg3("arc-block-journey-flow-channel", "Todos", "Web", "App")]),
  embed("arc-block-journey-flow-chart", "arc-sankey-flow"),
  line("arc-block-journey-flow-note", 8, [icon("arc-block-journey-flow-note-icon", "info", 14), small("arc-block-journey-flow-note-text", "Pasa por encima de una cinta para seguir a esa cohorte por todo el recorrido.")], { width: "fill" }),
]);

// Cohort Retention: triángulo de retención por cohorte mensual, con el lavado del acento según el porcentaje.
const COHORTS: [string, string, number[]][] = [
  ["Abr", "1.240", [100, 62, 48, 41, 37, 34]],
  ["May", "1.385", [100, 65, 51, 44, 40]],
  ["Jun", "1.502", [100, 68, 55, 47]],
  ["Jul", "1.410", [100, 64, 52]],
  ["Ago", "1.688", [100, 71]],
  ["Sep", "1.733", [100]],
];
const wash = (p: number) => (p >= 90 ? "$arc.accent" : p >= 60 ? "$arc.meter-2" : p >= 45 ? "$arc.meter-3" : "$arc.meter-4");
const CELL = 64;
const cohortRetention = block("arc-block-cohort-retention", "CohortRetention", 640, [
  title("arc-block-cohort-retention-head", "Retención por cohorte", "Clientes activos por mes desde el alta", [seg3("arc-block-cohort-retention-view", "Tabla", "Curvas", "Plan")]),
  col("arc-block-cohort-retention-table", 4, [
    line("arc-block-cohort-retention-cols", 4, [small("arc-block-cohort-retention-cols-c", "Cohorte", { width: 100 }), ...["M0", "M1", "M2", "M3", "M4", "M5"].map((m, i) => small(`arc-block-cohort-retention-col-${i}`, m, { width: CELL, textAlign: "center" }))]),
    ...COHORTS.map(([m, n, vals], r) => line(`arc-block-cohort-retention-row-${r}`, 4, [
      col(`arc-block-cohort-retention-row-${r}-label`, 0, [medium(`arc-block-cohort-retention-row-${r}-month`, m), small(`arc-block-cohort-retention-row-${r}-size`, `${n} clientes`)], { width: 100 }),
      ...vals.map((p, c) => line(`arc-block-cohort-retention-${r}-${c}`, 0, [small(`arc-block-cohort-retention-${r}-${c}-v`, `${p} %`, { fontWeight: "$arc.text.weight.medium", color: p >= 60 ? "$arc.accent-foreground" : "$arc.foreground" })], { name: "Celda", width: CELL, height: 36, justify: "center", radius: 8, fill: wash(p) })),
    ])),
  ]),
  line("arc-block-cohort-retention-legend", 12, [swatch("arc-block-cohort-retention-legend-0", "$arc.meter-2", "60 % o más", undefined, "square"), swatch("arc-block-cohort-retention-legend-1", "$arc.meter-3", "45–59 %", undefined, "square"), swatch("arc-block-cohort-retention-legend-2", "$arc.meter-4", "Menos de 45 %", undefined, "square")]),
]);

// Uptime Status: estado general, barras de 90 días (agrupadas en tramos de cuatro días), latencia e incidentes.
const UP_BAD: Record<number, string> = { 6: "$arc.warning", 17: "$arc.danger", 21: "$arc.warning" };
const SERVICES: [string, string, boolean][] = [["API", "99,98 %", true], ["Panel web", "100 %", true], ["Webhooks", "99,71 %", false]];
const uptimeStatus = block("arc-block-uptime-status", "UptimeStatus", 680, [
  line("arc-block-uptime-status-banner", "$arc.space.3", [icon("arc-block-uptime-status-banner-icon", "circle-check", 20, "$arc.success"), medium("arc-block-uptime-status-banner-text", "Todos los sistemas funcionan", { width: "fill" }), small("arc-block-uptime-status-banner-time", "Comprobado hace 30 s")], { width: "fill", padding: "$arc.space.4", radius: "$arc.radius.control", fill: "$arc.success-subtle", stroke: { color: "$arc.success-border", width: 1 } }),
  col("arc-block-uptime-status-history", 8, [
    line("arc-block-uptime-status-history-head", 8, [medium("arc-block-uptime-status-history-title", "Disponibilidad", { width: "fill" }), small("arc-block-uptime-status-history-total", "99,93 % en 90 días")], { width: "fill" }),
    line("arc-block-uptime-status-bars", 3, Array.from({ length: 24 }, (_, i) => ({ id: `arc-block-uptime-status-bar-${i}`, type: "frame" as const, name: "Cuatro días", width: "fill" as const, height: 32, radius: 3, fill: UP_BAD[i] ?? "$arc.success" })), { width: "fill" }),
    axis("arc-block-uptime-status-axis", ["Hace 90 días", "Hoy"]),
  ], { width: "fill" }),
  line("arc-block-uptime-status-services", "$arc.space.3", SERVICES.map(([n, u, ok], i) => line(`arc-block-uptime-status-svc-${i}`, 8, [{ id: `arc-block-uptime-status-svc-${i}-dot`, type: "ellipse" as const, name: "Estado", width: 8, height: 8, fill: ok ? "$arc.success" : "$arc.warning" }, t(`arc-block-uptime-status-svc-${i}-name`, n, { width: "fill" }), small(`arc-block-uptime-status-svc-${i}-uptime`, u, { fontFamily: "$arc.font.mono" })], { width: "fill", padding: [10, 12], radius: 12, stroke: { color: "$arc.border", width: 1 } })), { width: "fill" }),
  line("arc-block-uptime-status-bottom", "$arc.space.6", [
    embed("arc-block-uptime-status-latency", "arc-sparkline", { "arc-sparkline-label": { text: "Latencia media" }, "arc-sparkline-value": { text: "182 ms" }, "arc-sparkline-delta": { text: "−6 %" } }),
    col("arc-block-uptime-status-incidents", 8, [
      medium("arc-block-uptime-status-incidents-title", "Incidentes recientes"),
      line("arc-block-uptime-status-inc-0", 8, [use("arc-block-uptime-status-inc-0-badge", "arc-badge-warning", { "arc-badge-warning-label": { text: "Resuelto" } }), small("arc-block-uptime-status-inc-0-text", "Webhooks con retraso · 14 oct, 42 min", { color: "$arc.text-secondary" })]),
      line("arc-block-uptime-status-inc-1", 8, [use("arc-block-uptime-status-inc-1-badge", "arc-badge-danger", { "arc-badge-danger-label": { text: "Caída" } }), small("arc-block-uptime-status-inc-1-text", "API sin servicio · 26 sep, 11 min", { color: "$arc.text-secondary" })]),
    ], { width: "fill" }),
  ], { width: "fill", align: "start" }),
]);

// Usage Forecast: consumo diario acumulado, previsión en tinte y el presupuesto que marca el día del cruce.
const USED = [8, 15, 23, 30, 38, 47, 55, 62, 71];
const FORE = [80, 89, 98, 107, 116, 125];
const UF_W = 560;
const UF_H = 180;
const UF_MAX = 140;
const UF_BUDGET = 110;
const ufY = (v: number) => UF_H - (v / UF_MAX) * UF_H;
const usageForecast = block("arc-block-usage-forecast", "UsageForecast", 640, [
  title("arc-block-usage-forecast-head", "Uso del periodo", "1 – 30 de noviembre · facturación por consumo"),
  readout("arc-block-usage-forecast-readout", "Previsto al cierre", "1.250 €", "Superarás el presupuesto de 1.100 € el 26 de noviembre", undefined, [delta("arc-block-usage-forecast-delta", "+14 % sobre presupuesto", "danger")]),
  plot("arc-block-usage-forecast-plot", UF_W, UF_H, [
    hline("arc-block-usage-forecast-base", UF_H - 1, UF_W, "$arc.border-strong"),
    { ...columns("arc-block-usage-forecast-bars", [...USED, ...FORE], UF_H, (i) => (i < USED.length ? "$arc.accent" : "$arc.accent-subtle"), { gap: 6, max: UF_MAX, radius: [5, 5, 0, 0], width: UF_W }), x: 0, y: 0 },
    { id: "arc-block-usage-forecast-budget", type: "frame", name: "Presupuesto", x: 0, y: Math.round(ufY(UF_BUDGET)), width: UF_W, height: 1, stroke: { color: "$arc.danger", width: 1, style: "dashed" } },
    box("arc-block-usage-forecast-handle", UF_W - 132, ufY(UF_BUDGET) - 13, 132, 26, "$arc.surface", { radius: 999, stroke: { color: "$arc.danger-border", width: 1 }, layout: "horizontal", align: "center", justify: "center", children: [small("arc-block-usage-forecast-handle-text", "Presupuesto 1.100 €", { color: "$arc.danger", fontWeight: "$arc.text.weight.medium" })] }),
    at("arc-block-usage-forecast-today", ((USED.length - 0.5) / 15) * UF_W - 14, ufY(USED[8]) - 20, "Hoy", { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" }),
  ]),
  axis("arc-block-usage-forecast-axis", ["1 nov", "10 nov", "18 nov", "30 nov"]),
]);

// MRR Waterfall: puente de MRR con barras flotantes.
const WF: [string, number, number, string][] = [["Inicio", 0, 112.4, "$arc.text-muted"], ["Nuevos", 112.4, 121.8, "$arc.success"], ["Expansión", 121.8, 127.3, "$arc.success"], ["Contracción", 124.9, 127.3, "$arc.danger"], ["Bajas", 120.1, 124.9, "$arc.danger"], ["Cierre", 0, 120.1, "$arc.accent"]];
const WF_W = 576;
const WF_H = 200;
const wfY = (v: number) => WF_H - ((v - 90) / 40) * WF_H;
const WF_COL = WF_W / WF.length;
const mrrWaterfall = block("arc-block-mrr-waterfall", "MrrWaterfall", 640, [
  title("arc-block-mrr-waterfall-head", "Puente de MRR", "Octubre · en miles de euros", [seg3("arc-block-mrr-waterfall-period", "Mes", "Trimestre", "Año")]),
  plot("arc-block-mrr-waterfall-plot", WF_W, WF_H + 26, [
    ...[100, 110, 120].map((v, i) => hline(`arc-block-mrr-waterfall-grid-${i}`, wfY(v), WF_W)),
    ...WF.flatMap(([l, a, b, c], i): JavNode[] => {
      const lo = Math.max(a, 90);
      const top = wfY(b);
      const x = i * WF_COL + 14;
      const value = i === 0 || i === WF.length - 1 ? b.toFixed(1) : `${c === "$arc.danger" ? "−" : "+"}${(b - a).toFixed(1)}`;
      return [
        box(`arc-block-mrr-waterfall-${i}`, x, top, WF_COL - 28, wfY(lo) - top, c, { radius: 6, name: l }),
        at(`arc-block-mrr-waterfall-${i}-v`, x, top - 18, value.replace(".", ","), { width: WF_COL - 28, textAlign: "center", color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" }),
        at(`arc-block-mrr-waterfall-${i}-l`, x - 10, WF_H + 12, l, { width: WF_COL - 8, textAlign: "center" }),
      ];
    }),
  ]),
  line("arc-block-mrr-waterfall-foot", 8, [icon("arc-block-mrr-waterfall-foot-icon", "mouse-pointer-click", 14), small("arc-block-mrr-waterfall-foot-text", "Abre una barra para ver las 38 cuentas que la componen.")]),
]);

// Metric Explorer: tarjetas de KPI que abren la gráfica de la métrica elegida.
const mcard = (id: string, l: string, v: string, d: string, note: string, active = false): JavNode =>
  use(id, "arc-metric-card", { "arc-metric-card-label": { text: l }, "arc-metric-card-value": { text: v }, "arc-metric-card-trend-text": { text: d }, "arc-metric-card-note": { text: note }, "arc-metric-card-top": { padding: [0, 0, 16, 0] } }, { width: "fill", ...(active ? { stroke: { color: "$arc.accent", width: 1.5 } } : {}) });
const metricExplorer = block("arc-block-metric-explorer", "MetricExplorer", 720, [
  title("arc-block-metric-explorer-head", "Explorador de métricas", "Elige una tarjeta para abrir su evolución", [seg3("arc-block-metric-explorer-range", "3 M", "12 M", "Todo")]),
  line("arc-block-metric-explorer-cards", "$arc.space.3", [
    mcard("arc-block-metric-explorer-mrr", "MRR", "74.200 €", "+48 %", "Frente a 50.100 € hace un año.", true),
    mcard("arc-block-metric-explorer-arpu", "ARPU", "37,6 €", "+5,1 %", "Por cuenta de pago."),
    mcard("arc-block-metric-explorer-nrr", "NRR", "112 %", "+3 pp", "Retención neta de ingresos."),
  ], { width: "fill" }),
  embed("arc-block-metric-explorer-chart", "arc-line-chart", { "arc-line-chart-head": { visible: false } }, { width: "fill" }),
]);

// Activity Terrain: el terreno 3D en su vista aplanada (mapa de calor), con los controles de cámara.
const activityTerrain = block("arc-block-activity-terrain", "ActivityTerrain", 520, [
  title("arc-block-activity-terrain-head", "Terreno de actividad", "Sesiones por hora y día", [seg3("arc-block-activity-terrain-view", "Terreno", "Aplanar", "Vuelo")]),
  embed("arc-block-activity-terrain-map", "arc-activity-heatmap", { "arc-activity-heatmap-title": { text: "48.620 sesiones" }, "arc-activity-heatmap-sub": { text: "Pico los martes a las 11:00" } }, { width: "fill" }),
  line("arc-block-activity-terrain-controls", 8, [
    use("arc-block-activity-terrain-orbit", "arc-button-secondary", { "arc-button-secondary-label": { text: "Orbitar" } }),
    use("arc-block-activity-terrain-reset", "arc-button-ghost", { "arc-button-ghost-label": { text: "Restablecer cámara" } }),
  ]),
]);

// KPI Drilldown: un KPI desplegado con comparación de periodos y desglose; los demás, plegados.
const BREAK: [string, string, string, boolean][] = [["Empresa", "41.380 €", "+11 %", true], ["Equipos", "22.640 €", "+6 %", true], ["Particular", "10.180 €", "−3 %", false]];
const kpiDrilldown = block("arc-block-kpi-drilldown", "KpiDrilldown", 720, [
  line("arc-block-kpi-drilldown-folded", "$arc.space.3", [
    mcard("arc-block-kpi-drilldown-users", "Usuarios activos", "12.480", "+8,2 %", "Media diaria del mes."),
    mcard("arc-block-kpi-drilldown-conv", "Conversión", "3,8 %", "+0,4 pp", "De prueba a pago."),
  ], { width: "fill" }),
  col("arc-block-kpi-drilldown-open", "$arc.space.5", [
    line("arc-block-kpi-drilldown-open-head", "$arc.space.3", [col("arc-block-kpi-drilldown-open-copy", 2, [small("arc-block-kpi-drilldown-open-label", "Ingresos recurrentes", { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary" }), figure("arc-block-kpi-drilldown-open-value", "74.200 €")], { width: "fill" }), use("arc-block-kpi-drilldown-fold", "arc-button-ghost", { "arc-button-ghost-label": { text: "Plegar" } })], { width: "fill" }),
    embed("arc-block-kpi-drilldown-chart", "arc-line-chart", { "arc-line-chart-head": { visible: false } }, { fill: "$arc.surface-muted" }),
    col("arc-block-kpi-drilldown-table", 0, [
      line("arc-block-kpi-drilldown-th", 8, [small("arc-block-kpi-drilldown-th-0", "Segmento", { width: "fill" }), small("arc-block-kpi-drilldown-th-1", "MRR", { width: 110, textAlign: "right" }), small("arc-block-kpi-drilldown-th-2", "Frente a sep.", { width: 110, textAlign: "right" })], { width: "fill", padding: [8, 0], stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } }),
      ...BREAK.map(([s, v, d, up], i) => line(`arc-block-kpi-drilldown-tr-${i}`, 8, [t(`arc-block-kpi-drilldown-tr-${i}-s`, s, { width: "fill" }), t(`arc-block-kpi-drilldown-tr-${i}-v`, v, { width: 110, textAlign: "right", fontFamily: "$arc.font.mono" }), t(`arc-block-kpi-drilldown-tr-${i}-d`, d, { width: 110, textAlign: "right", color: up ? "$arc.success" : "$arc.danger" })], { width: "fill", padding: [10, 0], stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } })),
    ], { width: "fill" }),
  ], { width: "fill", padding: "$arc.space.6", radius: "$arc.radius.panel", fill: "$arc.surface-muted" }),
]);

export const ARC_ANALYTICS_1 = { metricsDashboard, revenueExplorer, journeyFlow, cohortRetention, uptimeStatus, usageForecast, mrrWaterfall, metricExplorer, activityTerrain, kpiDrilldown };
