import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, small, t } from "../parts.ts";
import { at, axis, box, miles, card, conic, dot, figure, hline, paint, plot, polyline, readout, scale, seg, spacer, swatch, type Pt } from "./plot.ts";

/**
 * Gráficas de Arc (2/2): Ridgeline, Treemap, Metric Ticker, Split Bar, Sunburst, Sankey Flow, Funnel Chart,
 * Radar Chart, Realtime Stream y Race Bar Chart, en reposo.
 * Aproximaciones: crestas = mitad superior de elipses recortadas; sunburst = dos anillos de degradado angular con
 * separadores radiales; cintas del Sankey = bandas rectas giradas y translúcidas; red del radar = círculos concéntricos.
 */

const tint = (color: string, opacity: number) => paint({ type: "solid", color, opacity });

// Ridgeline: una cresta por región sobre el mismo eje de milisegundos, con la mediana marcada.
const RIDGES: [string, string, [number, number, number][], number][] = [
  // nombre, color, jorobas [centro px, ancho px, alto px], mediana px
  ["Europa", "$arc.series-1", [[120, 170, 46]], 118],
  ["Norteamérica", "$arc.series-2", [[170, 200, 40]], 172],
  ["Asia", "$arc.series-3", [[150, 120, 30], [290, 150, 38]], 236],
  ["Sudamérica", "$arc.series-4", [[250, 240, 34]], 252],
];
const RG_W = 400;
const RG_STEP = 34;
const RG_TOP = 26;
const ridgeline = card("arc-ridgeline", "Arc/Ridgeline", 560, [
  readout("arc-ridgeline-head", "Tiempo de respuesta", "164", "Mediana global · últimas 24 horas", "ms"),
  col("arc-ridgeline-chart", 8, [
    plot("arc-ridgeline-plot", 512, RG_TOP + RG_STEP * (RIDGES.length - 1) + 50, RIDGES.flatMap(([name, c, humps, median], i): JavNode[] => {
      const base = RG_TOP + RG_STEP * i + 46;
      const top = Math.min(...humps.map(([, , h]) => base - h));
      return [
        at(`arc-ridgeline-${i}-label`, 0, base - 12, name, { color: "$arc.text-secondary", width: 104 }),
        {
          id: `arc-ridgeline-${i}`, type: "frame", name, x: 112, y: top, width: RG_W, height: base - top, layout: "none", clip: true,
          stroke: { color: "$arc.border-strong", width: 1, sides: ["bottom"] },
          children: [
            ...humps.map(([cx, w, h], k): JavNode => ({ id: `arc-ridgeline-${i}-hump-${k}`, type: "ellipse", name: "Densidad", x: cx - w / 2, y: base - top - h, width: w, height: h * 2, fill: tint(c, 0.32), stroke: { color: c, width: 1.5 } })),
            { id: `arc-ridgeline-${i}-median`, type: "frame", name: "Mediana", x: median, y: 0, width: 1.5, height: base - top, fill: c },
          ],
        },
      ];
    })),
    line("arc-ridgeline-axis", 0, [{ id: "arc-ridgeline-axis-pad", type: "frame", name: "Hueco", width: 112, height: 1 }, axis("arc-ridgeline-axis-labels", ["0 ms", "100", "200", "300", "400 ms"], { width: RG_W })]),
  ]),
]);

// Treemap: dos niveles (grupo y producto), con la miga de pan en la raíz.
const tile = (id: string, name: string, value: string, color: string, w: number | "fill", h: number | "fill", strong = 0.24): JavNode =>
  col(id, 1, [small(`${id}-label`, name, { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" }), small(`${id}-value`, value, { color: "$arc.text-secondary" })], { name, width: w, height: h, padding: [6, 8], radius: 6, fill: tint(color, strong) });
const group = (id: string, name: string, value: string, color: string, w: number | "fill", tiles: JavNode, vertical = true): JavNode =>
  col(id, 3, [line(`${id}-head`, 8, [small(`${id}-label`, name, { fontWeight: "$arc.text.weight.medium", color: "$arc.foreground", width: "fill" }), small(`${id}-value`, value)], { width: "fill", padding: [0, 4] }), { ...tiles, width: "fill", height: "fill", layout: vertical ? "vertical" : "horizontal", gap: 3 }], { name, width: w, height: "fill", padding: 3, radius: 8, fill: tint(color, 0.09) });
const treemap = card("arc-treemap", "Arc/Treemap", 560, [
  line("arc-treemap-head", "$arc.space.3", [col("arc-treemap-copy", 2, [line("arc-treemap-crumbs", 6, [small("arc-treemap-crumb-root", "Ingresos", { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" }), icon("arc-treemap-crumb-sep", "chevron-right", 12), small("arc-treemap-crumb-year", "2025")]), figure("arc-treemap-total", "1,84 M€")], { width: "fill" })], { width: "fill" }),
  line("arc-treemap-plot", 4, [
    group("arc-treemap-subs", "Suscripciones", "1,07 M€", "$arc.series-1", 290, {
      id: "arc-treemap-subs-tiles", type: "frame", children: [
        tile("arc-treemap-pro", "Pro", "552 k€", "$arc.series-1", "fill", "fill", 0.3),
        { id: "arc-treemap-subs-row", type: "frame", name: "Fila", width: "fill", height: 92, layout: "horizontal", gap: 3, children: [tile("arc-treemap-teams", "Equipos", "331 k€", "$arc.series-1", "fill", "fill", 0.22), tile("arc-treemap-basic", "Básico", "184 k€", "$arc.series-1", 104, "fill", 0.15)] },
      ],
    }),
    col("arc-treemap-side", 4, [
      group("arc-treemap-services", "Servicios", "497 k€", "$arc.series-2", "fill", { id: "arc-treemap-services-tiles", type: "frame", children: [tile("arc-treemap-setup", "Implantación", "276 k€", "$arc.series-2", "fill", "fill", 0.26), tile("arc-treemap-training", "Formación", "221 k€", "$arc.series-2", 96, "fill", 0.16)] }, false),
      group("arc-treemap-hw", "Hardware", "276 k€", "$arc.series-3", "fill", { id: "arc-treemap-hw-tiles", type: "frame", children: [tile("arc-treemap-readers", "Lectores", "166 k€", "$arc.series-3", "fill", "fill", 0.28), tile("arc-treemap-terminals", "Terminales", "110 k€", "$arc.series-3", 96, "fill", 0.18)] }, false),
    ], { width: "fill", height: "fill" }),
  ], { width: "fill", height: 300, align: "stretch" }),
]);
// Los grupos de Servicios y Hardware reparten el alto según su peso.
(treemap.children![1].children![1].children![0] as JavNode).height = 170;

// Metric Ticker: tira de KPIs en directo.
const TICKS: [string, string, string, boolean][] = [["MRR", "128.430 €", "+1,2 %", true], ["Clientes", "3.412", "+18", true], ["Churn", "1,9 %", "−0,3 pp", true], ["ARPU", "37,64 €", "−0,4 %", false]];
const metricTicker = line("arc-metric-ticker", 0, [
  line("arc-metric-ticker-live", 6, [{ id: "arc-metric-ticker-live-dot", type: "ellipse", name: "En directo", width: 8, height: 8, fill: "$arc.success", stroke: { color: "$arc.success-subtle", width: 3, align: "outside" } }, small("arc-metric-ticker-live-text", "En directo", { fontWeight: "$arc.text.weight.medium", color: "$arc.text-secondary" })], { padding: [0, "$arc.space.4"] }),
  ...TICKS.map(([l, v, d, up], i) => line(`arc-metric-ticker-${i}`, 8, [
    small(`arc-metric-ticker-${i}-label`, l),
    t(`arc-metric-ticker-${i}-value`, v, { fontFamily: "$arc.font.mono", fontWeight: "$arc.text.weight.medium" }),
    small(`arc-metric-ticker-${i}-delta`, `${up ? "▲" : "▼"} ${d}`, { fontWeight: "$arc.text.weight.medium", color: up ? "$arc.success" : "$arc.danger" }),
  ], { name: l, height: "fill", padding: [0, "$arc.space.4"], stroke: { color: "$arc.border", width: 1, sides: ["left"] } })),
], { name: "Arc/MetricTicker", reusable: true, height: 48, align: "stretch", radius: "$arc.radius.control", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } });

// Split Bar: una barra al 100 % repartida en cuotas, con etiqueta dentro cuando cabe.
const SPLIT: [string, string, number, string][] = [["Cómputo", "$arc.series-1", 46, "8.464 €"], ["Almacenamiento", "$arc.series-2", 24, "4.416 €"], ["Red", "$arc.series-3", 18, "3.312 €"], ["Otros", "$arc.series-4", 12, "2.208 €"]];
const SB_W = 452;
const splitBar = card("arc-split-bar", "Arc/SplitBar", 500, [
  readout("arc-split-bar-head", "Gasto en la nube", "18.400 €", "Octubre · 4 servicios"),
  line("arc-split-bar-bar", 2, SPLIT.map(([l, c, p], i) => line(`arc-split-bar-seg-${i}`, 0, [small(`arc-split-bar-seg-${i}-text`, `${p} %`, { fontWeight: "$arc.text.weight.medium", color: "#FFFFFF" })], { name: l, width: Math.round(((SB_W - 6) * p) / 100), height: "fill", padding: [0, 10], fill: c, radius: (i === 0 ? [10, 4, 4, 10] : i === SPLIT.length - 1 ? [4, 10, 10, 4] : 4) as [number, number, number, number] })), { width: SB_W, height: 40, align: "stretch" }),
  { id: "arc-split-bar-legend", type: "frame", name: "Leyenda", width: "fill", layout: "horizontal", wrap: true, gap: 12, children: SPLIT.map(([l, c, , v], i) => swatch(`arc-split-bar-legend-${i}`, c, l, v, "square")) },
]);

// Sunburst: categoría dentro, subcategoría fuera, con separadores radiales.
const SUN_IN: [string, number][] = [["$arc.series-1", 0.5], ["$arc.series-2", 0.3], ["$arc.series-3", 0.2]];
const SUN_OUT_CUTS = [0.28, 0.5, 0.68, 0.8, 0.9, 1];
const SUN = 240;
const sunPoint = (frac: number, r: number): Pt => [SUN / 2 + r * Math.sin(frac * 2 * Math.PI), SUN / 2 - r * Math.cos(frac * 2 * Math.PI)];
const sunburst = card("arc-sunburst", "Arc/Sunburst", 500, [
  line("arc-sunburst-crumbs", 6, [small("arc-sunburst-crumb-root", "Todo el gasto", { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" }), icon("arc-sunburst-crumb-sep", "chevron-right", 12), small("arc-sunburst-crumb-hint", "Elige un sector")]),
  line("arc-sunburst-body", "$arc.space.6", [
    plot("arc-sunburst-plot", SUN, SUN, [
      { id: "arc-sunburst-outer", type: "ellipse", name: "Anillo exterior", x: 0, y: 0, width: SUN, height: SUN, fill: [{ type: "solid", color: "$arc.surface", opacity: 0.4 }, { type: "angular", stops: SUN_IN.flatMap(([c, s], i) => { const from = SUN_IN.slice(0, i).reduce((a, [, x]) => a + x, 0); return [{ color: c, position: from }, { color: c, position: Math.round((from + s) * 1000) / 1000 }]; }) }] as unknown as string },
      { id: "arc-sunburst-gap", type: "ellipse", name: "Separación", x: 38, y: 38, width: SUN - 76, height: SUN - 76, fill: "$arc.surface" },
      { id: "arc-sunburst-inner", type: "ellipse", name: "Anillo interior", x: 42, y: 42, width: SUN - 84, height: SUN - 84, fill: conic(SUN_IN) },
      ...SUN_OUT_CUTS.map((f, i) => seg(`arc-sunburst-cut-${i}`, sunPoint(f, [0.5, 0.8, 1].includes(f) ? 46 : 80), sunPoint(f, SUN / 2 + 2), "$arc.surface", 3)),
      { id: "arc-sunburst-hole", type: "ellipse", name: "Hueco", x: 76, y: 76, width: SUN - 152, height: SUN - 152, fill: "$arc.surface" },
      col("arc-sunburst-center", 0, [small("arc-sunburst-center-label", "Total", { color: "$arc.text-secondary" }), figure("arc-sunburst-center-value", "62 k€", "$arc.text.size.xl")], { x: 76, y: 76, width: SUN - 152, height: SUN - 152, align: "center", justify: "center" }),
    ]),
    col("arc-sunburst-legend", 10, [
      swatch("arc-sunburst-legend-0", "$arc.series-1", "Personal", "31 k€"),
      swatch("arc-sunburst-legend-1", "$arc.series-2", "Software", "18,6 k€"),
      swatch("arc-sunburst-legend-2", "$arc.series-3", "Oficina", "12,4 k€"),
      small("arc-sunburst-legend-note", "El anillo exterior desglosa cada categoría.", { width: "fill" }),
    ], { width: "fill" }),
  ], { width: "fill" }),
]);

// Sankey Flow: tres etapas; cintas rectas y translúcidas del grosor de su flujo.
type Node = { id: string; label: string; value: number; x: number; y: number; color: string };
const SK_K = 0.022; // px por usuario
const skNode = (id: string, label: string, value: number, x: number, y: number, color: string): Node => ({ id, label, value, x, y, color });
const SK_NODES = [
  skNode("organic", "Orgánico", 4200, 0, 0, "$arc.series-1"), skNode("paid", "De pago", 2600, 0, 104, "$arc.series-2"), skNode("ref", "Referidos", 1400, 0, 172, "$arc.series-3"),
  skNode("signup", "Registro", 5100, 236, 10, "$arc.accent"), skNode("bounce", "Abandono", 3100, 236, 140, "$arc.text-muted"),
  skNode("active", "Activos", 3300, 472, 0, "$arc.success"), skNode("idle", "Inactivos", 1800, 472, 88, "$arc.warning"),
];
const SK_LINKS: [string, string, number][] = [["organic", "signup", 3000], ["organic", "bounce", 1200], ["paid", "signup", 1300], ["paid", "bounce", 1300], ["ref", "signup", 800], ["ref", "bounce", 600], ["signup", "active", 3300], ["signup", "idle", 1800]];
const outUsed: Record<string, number> = {};
const inUsed: Record<string, number> = {};
const nodeOf = (id: string) => SK_NODES.find((n) => n.id === id)!;
const sankeyFlow = card("arc-sankey-flow", "Arc/SankeyFlow", 620, [
  readout("arc-sankey-flow-head", "Recorrido de usuarios", "8.200", "Visitas de septiembre · 40 % se activa", "visitas"),
  plot("arc-sankey-flow-plot", 572, 216, [
    ...SK_LINKS.map(([from, to, v], i) => {
      const a = nodeOf(from);
      const b = nodeOf(to);
      const h = v * SK_K;
      const ya = a.y + (outUsed[from] ?? 0) + h / 2;
      const yb = b.y + (inUsed[to] ?? 0) + h / 2;
      outUsed[from] = (outUsed[from] ?? 0) + h;
      inUsed[to] = (inUsed[to] ?? 0) + h;
      return seg(`arc-sankey-flow-link-${i}`, [a.x + 10, ya], [b.x, yb], tint(a.color, 0.28), Math.round(h * 10) / 10, { radius: 0 });
    }),
    ...SK_NODES.flatMap((n): JavNode[] => [
      box(`arc-sankey-flow-${n.id}`, n.x, n.y, 10, n.value * SK_K, n.color, { radius: 3 }),
      at(`arc-sankey-flow-${n.id}-label`, n.x + (n.x > 400 ? 18 : 18), n.y + 2, n.label, { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" }),
      at(`arc-sankey-flow-${n.id}-value`, n.x + 18, n.y + 18, miles(n.value)),
    ]),
  ]),
]);

// Funnel Chart: embudo centrado con la caída de cada paso.
const FUNNEL: [string, number, string, string][] = [["Visitas", 48200, "48.200", ""], ["Registro", 12400, "12.400", "−74 %"], ["Prueba", 5300, "5.300", "−57 %"], ["Pago", 1840, "1.840", "−65 %"], ["Renovación", 1210, "1.210", "−34 %"]];
const FN_W = 300;
const FN_FILLS = ["$arc.accent", "$arc.meter-2", "$arc.meter-2", "$arc.meter-3", "$arc.meter-3"];
const funnelChart = card("arc-funnel-chart", "Arc/FunnelChart", 560, [
  readout("arc-funnel-chart-head", "Conversión a pago", "3,8 %", "De la visita al primer pago · septiembre", undefined, [{ id: "arc-funnel-chart-device", type: "instance", ref: "arc-segmented", overrides: { "arc-segmented-day-label": { text: "Todos" }, "arc-segmented-week-label": { text: "Móvil" }, "arc-segmented-month-label": { text: "Escritorio" } } }]),
  col("arc-funnel-chart-steps", 6, FUNNEL.map(([l, v, text, drop], i) => line(`arc-funnel-chart-step-${i}`, "$arc.space.3", [
    t(`arc-funnel-chart-step-${i}-label`, l, { color: "$arc.text-secondary", width: 92 }),
    line(`arc-funnel-chart-step-${i}-lane`, 0, [{ id: `arc-funnel-chart-step-${i}-bar`, type: "frame", name: "Paso", width: Math.max(28, Math.round(FN_W * Math.sqrt(v / 48200))), height: 34, radius: 8, fill: FN_FILLS[i] }], { width: FN_W, justify: "center" }),
    t(`arc-funnel-chart-step-${i}-value`, text, { fontFamily: "$arc.font.mono", fontWeight: "$arc.text.weight.medium", width: "fill", textAlign: "right" }),
    small(`arc-funnel-chart-step-${i}-drop`, drop || "·", { width: 44, textAlign: "right", color: drop ? "$arc.danger" : "$arc.text-muted" }),
  ], { width: "fill" })), { width: "fill" }),
]);

// Radar Chart: dos perfiles sobre seis ejes; red circular.
const RAX = ["Velocidad", "Fiabilidad", "Precio", "Soporte", "Integraciones", "Seguridad"];
const RA_A = [0.9, 0.8, 0.55, 0.7, 0.85, 0.75];
const RA_B = [0.6, 0.9, 0.8, 0.5, 0.55, 0.9];
const RA_C = 130;
const RA_R = 96;
const raPt = (k: number, f: number): Pt => [RA_C + RA_R * f * Math.sin((k / 6) * 2 * Math.PI), RA_C - RA_R * f * Math.cos((k / 6) * 2 * Math.PI)];
const closed = (vals: number[]) => [...vals.map((f, k) => raPt(k, f)), raPt(0, vals[0])];
const radarChart = card("arc-radar-chart", "Arc/RadarChart", 460, [
  line("arc-radar-chart-head", "$arc.space.3", [medium("arc-radar-chart-title", "Comparativa de proveedores", { width: "fill" }), swatch("arc-radar-chart-legend-a", "$arc.series-1", "Arc"), swatch("arc-radar-chart-legend-b", "$arc.series-3", "Nimbus")], { width: "fill" }),
  plot("arc-radar-chart-plot", 412, 260, [{
    id: "arc-radar-chart-web", type: "frame", name: "Red", x: 76, y: 0, width: 260, height: 260, layout: "none", children: [
      ...[1, 0.66, 0.33].map((f, i): JavNode => ({ id: `arc-radar-chart-ring-${i}`, type: "ellipse", name: "Nivel", x: RA_C - RA_R * f, y: RA_C - RA_R * f, width: RA_R * 2 * f, height: RA_R * 2 * f, stroke: { color: "$arc.border", width: 1 } })),
      ...[0, 1, 2].map((k) => seg(`arc-radar-chart-spoke-${k}`, raPt(k, 1), raPt(k + 3, 1), "$arc.border", 1, { radius: 0 })),
      ...polyline("arc-radar-chart-b", closed(RA_B), "$arc.series-3", 2),
      ...polyline("arc-radar-chart-a", closed(RA_A), "$arc.series-1", 2.5),
    ],
  },
  ...RAX.map((name, k) => {
    const [x, y] = raPt(k, 1.16);
    const w = 96;
    return at(`arc-radar-chart-axis-${k}`, 76 + x - (Math.abs(x - RA_C) < 4 ? w / 2 : x < RA_C ? w : 0), y - 6, name, { width: w, textAlign: Math.abs(x - RA_C) < 4 ? "center" : x < RA_C ? "right" : "left", color: "$arc.text-secondary" });
  })]),
]);

// Realtime Stream: lectura en directo con una anomalía marcada.
const RT = [52, 55, 53, 58, 56, 60, 57, 88, 62, 63, 65, 61, 64, 67, 65, 68, 66, 69];
const RT_W = 512;
const RT_H = 150;
const rtPts = scale(RT, RT_W, RT_H, 40, 100, 0);
const realtimeStream = card("arc-realtime-stream", "Arc/RealtimeStream", 560, [
  readout("arc-realtime-stream-head", "Peticiones por segundo", "1.284", "Lectura cada 250 ms", "req/s", [line("arc-realtime-stream-live", 6, [{ id: "arc-realtime-stream-live-dot", type: "ellipse", name: "En directo", width: 8, height: 8, fill: "$arc.danger", stroke: { color: "$arc.danger-subtle", width: 3, align: "outside" } }, small("arc-realtime-stream-live-text", "En directo", { fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" })], { height: 28, padding: [0, 10], radius: "$arc.radius.pill", stroke: { color: "$arc.border", width: 1 } })]),
  plot("arc-realtime-stream-plot", RT_W, RT_H, [
    hline("arc-realtime-stream-grid-0", RT_H / 3, RT_W),
    hline("arc-realtime-stream-grid-1", (RT_H * 2) / 3, RT_W),
    hline("arc-realtime-stream-grid-2", RT_H - 1, RT_W, "$arc.border-strong"),
    ...polyline("arc-realtime-stream-line", rtPts, "$arc.accent", 2),
    dot("arc-realtime-stream-anomaly", rtPts[7], "$arc.danger", 10),
    at("arc-realtime-stream-anomaly-label", rtPts[7][0] + 10, rtPts[7][1] - 4, "Pico · 2.140 req/s", { color: "$arc.danger", fontWeight: "$arc.text.weight.medium" }),
    dot("arc-realtime-stream-head-dot", rtPts[RT.length - 1], "$arc.accent", 9),
  ]),
  axis("arc-realtime-stream-axis", ["−60 s", "−45 s", "−30 s", "−15 s", "Ahora"]),
]);

// Race Bar Chart: clasificación de un año con su línea de tiempo.
const RACE: [string, number, string][] = [["Madrid", 4.82, "$arc.series-1"], ["Barcelona", 4.31, "$arc.series-2"], ["Valencia", 2.64, "$arc.series-3"], ["Sevilla", 2.18, "$arc.series-4"], ["Bilbao", 1.72, "$arc.accent"], ["Málaga", 1.49, "$arc.meter-2"]];
const raceBarChart = card("arc-race-bar-chart", "Arc/RaceBarChart", 560, [
  readout("arc-race-bar-chart-head", "Ventas por ciudad", "2025", "Acumulado en millones de euros"),
  col("arc-race-bar-chart-bars", 8, RACE.map(([city, v, c], i) => line(`arc-race-bar-chart-${i}`, 10, [
    small(`arc-race-bar-chart-${i}-rank`, String(i + 1), { width: 14, color: "$arc.text-muted" }),
    t(`arc-race-bar-chart-${i}-city`, city, { width: 84, color: "$arc.text-secondary" }),
    line(`arc-race-bar-chart-${i}-lane`, 8, [{ id: `arc-race-bar-chart-${i}-bar`, type: "frame", name: "Barra", width: Math.round((v / 4.82) * 300), height: 26, radius: 6, fill: c }, small(`arc-race-bar-chart-${i}-value`, `${v.toFixed(2).replace(".", ",")} M€`, { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" })], { width: "fill" }),
  ], { width: "fill" })), { width: "fill" }),
  line("arc-race-bar-chart-timeline", "$arc.space.3", [
    { id: "arc-race-bar-chart-play", type: "frame", name: "Reproducir", width: 32, height: 32, layout: "horizontal", align: "center", justify: "center", radius: 999, fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 }, children: [icon("arc-race-bar-chart-play-icon", "play", 14, "$arc.foreground")] },
    col("arc-race-bar-chart-scrub", 6, [
      { id: "arc-race-bar-chart-track", type: "frame", name: "Pista", width: "fill", height: 4, layout: "horizontal", radius: 99, fill: "$arc.track", children: [{ id: "arc-race-bar-chart-progress", type: "frame", name: "Progreso", width: 420, height: "fill", radius: 99, fill: "$arc.accent" }] },
      axis("arc-race-bar-chart-years", ["2019", "2021", "2023", "2025"]),
    ], { width: "fill" }),
  ], { width: "fill" }),
]);

export const ARC_CHARTS_2 = { ridgeline, treemap, metricTicker, splitBar, sunburst, sankeyFlow, funnelChart, radarChart, realtimeStream, raceBarChart };
