import type { JavNode } from "../../../model/types.ts";
import { use } from "../blocks/shell.ts";
import { col, icon, line, medium, small, t } from "../parts.ts";
import { block, embed, seg3, title } from "./analytics.ts";
import { gaugeOverrides } from "./charts.ts";
import { at, axis, box, miles, columns, conic, delta, dot, figure, hline, paint, plot, polyline, ring, scale, seg, spacer, swatch, vline, type Pt } from "./plot.ts";

/**
 * Bloques de analítica de Arc (2/2): Market Terminal, Budget Variance, Small Multiples, Connected Scatter, Horizon Chart,
 * Line Replay, Lead Scoring, Account Health, Goal Tracker y Spend Alert, en reposo.
 */

const mono = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { fontFamily: "$arc.font.mono", ...extra });
const bar = (id: string, w: number | "fill", pct: number, color: string, h = 6): JavNode =>
  ({ id, type: "frame", name: "Progreso", width: w, height: h, layout: "horizontal", radius: 99, fill: "$arc.track", children: [{ id: `${id}-fill`, type: "frame", name: "Relleno", width: typeof w === "number" ? Math.round((w * pct) / 100) : "fill", height: "fill", radius: 99, fill: color }] });

// Market Terminal: velas con media móvil y volumen, lista de seguimiento y orden.
const CANDLES: [number, number, number, number][] = [ // apertura, máximo, mínimo, cierre
  [171, 174, 169, 173], [173, 176, 172, 172.5], [172.5, 175, 170, 174.6], [174.6, 178, 174, 177.2], [177.2, 178.4, 173.8, 174.4], [174.4, 176, 172.6, 175.6],
  [175.6, 180.2, 175, 179.4], [179.4, 181, 177, 177.8], [177.8, 179, 175.4, 178.6], [178.6, 182.6, 178, 181.9], [181.9, 184, 180.1, 180.6], [180.6, 183.9, 179.6, 182.4],
];
const MT_W = 560;
const MT_H = 220;
const mtY = (v: number) => MT_H - ((v - 166) / 20) * MT_H;
const MT_STEP = MT_W / CANDLES.length;
const MA = CANDLES.map((_, i) => CANDLES.slice(Math.max(0, i - 3), i + 1).reduce((a, c) => a + c[3], 0) / Math.min(4, i + 1));
const WATCH: [string, string, string, boolean][] = [["ARC", "182,40", "+1,24 %", true], ["NIM", "64,12", "−0,82 %", false], ["OLA", "23,90", "+0,35 %", true]];
const marketTerminal = block("arc-block-market-terminal", "MarketTerminal", 980, [
  line("arc-block-market-terminal-head", "$arc.space.4", [
    col("arc-block-market-terminal-symbol", 2, [medium("arc-block-market-terminal-name", "ARC · Arc Systems"), line("arc-block-market-terminal-price-row", 8, [figure("arc-block-market-terminal-price", "182,40 €", "$arc.text.size.2xl"), delta("arc-block-market-terminal-delta", "+2,24 (+1,24 %)")])], { width: "fill" }),
    mono("arc-block-market-terminal-ohlc", "A 180,60  Máx 183,90  Mín 179,60  C 182,40", { fontSize: "$arc.text.size.xs", color: "$arc.text-secondary" }),
    seg3("arc-block-market-terminal-range", "1 D", "1 S", "1 M"),
  ], { width: "fill" }),
  line("arc-block-market-terminal-main", "$arc.space.6", [
    col("arc-block-market-terminal-chart", 6, [
      plot("arc-block-market-terminal-plot", MT_W, MT_H, [
        ...[170, 175, 180, 185].map((v, i) => hline(`arc-block-market-terminal-grid-${i}`, mtY(v), MT_W)),
        ...CANDLES.flatMap(([o, h, l, c], i): JavNode[] => {
          const up = c >= o;
          const cx = i * MT_STEP + MT_STEP / 2;
          return [
            box(`arc-block-market-terminal-wick-${i}`, cx - 0.5, mtY(h), 1, mtY(l) - mtY(h), up ? "$arc.success" : "$arc.danger"),
            box(`arc-block-market-terminal-body-${i}`, cx - 9, mtY(Math.max(o, c)), 18, Math.max(2, Math.abs(mtY(o) - mtY(c))), up ? "$arc.success" : "$arc.danger", { radius: 2 }),
          ];
        }),
        ...polyline("arc-block-market-terminal-ma", MA.map((v, i) => [i * MT_STEP + MT_STEP / 2, mtY(v)] as Pt), "$arc.series-3", 1.5),
      ]),
      columns("arc-block-market-terminal-volume", [42, 38, 55, 61, 47, 36, 70, 52, 40, 66, 58, 49], 36, (i) => (CANDLES[i][3] >= CANDLES[i][0] ? "$arc.success-border" : "$arc.danger-border"), { gap: Math.round(MT_STEP - 18), width: MT_W, radius: 2 }),
      line("arc-block-market-terminal-legend", 12, [swatch("arc-block-market-terminal-legend-ma", "$arc.series-3", "Media móvil (4)", undefined, "dash")]),
    ]),
    col("arc-block-market-terminal-side", "$arc.space.5", [
      col("arc-block-market-terminal-watch", 0, [
        small("arc-block-market-terminal-watch-title", "Seguimiento", { fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" }),
        ...WATCH.map(([s, p, d, up], i) => line(`arc-block-market-terminal-w-${i}`, 8, [medium(`arc-block-market-terminal-w-${i}-s`, s, { width: "fill" }), mono(`arc-block-market-terminal-w-${i}-p`, p), small(`arc-block-market-terminal-w-${i}-d`, d, { width: 60, textAlign: "right", color: up ? "$arc.success" : "$arc.danger" })], { width: "fill", height: 40, stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } })),
      ], { width: "fill" }),
      col("arc-block-market-terminal-ticket", "$arc.space.3", [
        seg3("arc-block-market-terminal-type", "Mercado", "Límite", "Stop"),
        use("arc-block-market-terminal-qty", "arc-input", { "arc-input-label": { text: "Cantidad" }, "arc-input-value": { text: "25" }, "arc-input-hint": { text: "Total estimado: 4.560,00 €" } }, { width: "fill" }),
        use("arc-block-market-terminal-buy", "arc-button", { "arc-button-label": { text: "Comprar ARC" } }, { width: "fill" }),
      ], { width: "fill" }),
    ], { width: "fill" }),
  ], { width: "fill", align: "start" }),
]);

// Budget Variance: gráficas de bala por departamento (real frente a presupuesto) y la fila de total.
const DEPTS: [string, number, number][] = [["Ingeniería", 412, 450], ["Ventas", 268, 240], ["Marketing", 176, 190], ["Operaciones", 98, 92], ["Personas", 61, 70]];
const BV_W = 340;
const BV_MAX = 480;
const bvRow = (id: string, name: string, actual: number, budget: number, strong = false): JavNode => {
  const diff = budget - actual;
  return line(id, "$arc.space.4", [
    t(`${id}-name`, name, { width: 120, ...(strong ? { fontWeight: "$arc.text.weight.medium" } : { color: "$arc.text-secondary" }) }),
    plot(`${id}-track`, BV_W, 18, [
      box(`${id}-range`, 0, 0, (budget / BV_MAX) * BV_W, 18, "$arc.track", { radius: 4 }),
      box(`${id}-actual`, 0, 5, (actual / BV_MAX) * BV_W, 8, diff >= 0 ? "$arc.accent" : "$arc.danger", { radius: 3 }),
      box(`${id}-budget`, (budget / BV_MAX) * BV_W - 1, 0, 2, 18, "$arc.foreground"),
    ]),
    mono(`${id}-actual-v`, `${miles(actual)} k€`, { width: 64, textAlign: "right", fontSize: "$arc.text.size.xs" }),
    small(`${id}-var`, `${diff >= 0 ? "−" : "+"}${Math.abs(Math.round((diff / budget) * 100))} %`, { width: 48, textAlign: "right", fontWeight: "$arc.text.weight.medium", color: diff >= 0 ? "$arc.success" : "$arc.danger" }),
  ], { width: "fill", ...(strong ? { padding: ["$arc.space.3", 0, 0, 0], stroke: { color: "$arc.border", width: 1, sides: ["top"] } } : {}) });
};
const budgetVariance = block("arc-block-budget-variance", "BudgetVariance", 720, [
  title("arc-block-budget-variance-head", "Presupuesto frente a real", "Gasto operativo por departamento", [seg3("arc-block-budget-variance-period", "Mes", "Trimestre", "Año")]),
  col("arc-block-budget-variance-rows", "$arc.space.3", [
    ...DEPTS.map(([n, a, b], i) => bvRow(`arc-block-budget-variance-${i}`, n, a, b)),
    bvRow("arc-block-budget-variance-total", "Total", 1015, 1042, true),
  ], { width: "fill" }),
  line("arc-block-budget-variance-legend", 16, [swatch("arc-block-budget-variance-legend-a", "$arc.accent", "Real", undefined, "square"), swatch("arc-block-budget-variance-legend-b", "$arc.foreground", "Presupuesto", undefined, "dash"), swatch("arc-block-budget-variance-legend-c", "$arc.danger", "Por encima", undefined, "square")]),
]);
// La fila de total va a otra escala: su pista se reutiliza con las proporciones del conjunto.
{
  const total = budgetVariance.children![1].children![5].children![1];
  total.children![0].width = BV_W;
  total.children![1].width = Math.round((1015 / 1042) * BV_W);
  total.children![2].x = BV_W - 2;
}

// Small Multiples: una rejilla de líneas pequeñas con la misma escala.
const PANELS: [string, string, number[], boolean][] = [
  ["España", "18.420", [40, 46, 52, 58, 66], true], ["Francia", "12.130", [38, 41, 47, 50, 55], true], ["Alemania", "11.870", [52, 50, 51, 52, 51], false],
  ["Italia", "8.940", [30, 34, 33, 39, 44], true], ["Portugal", "5.210", [20, 24, 29, 33, 38], true], ["Países Bajos", "4.760", [44, 42, 43, 43, 44], false],
];
const SM_W = 220;
const SM_H = 64;
const smallMultiples = block("arc-block-small-multiples", "SmallMultiples", 820, [
  title("arc-block-small-multiples-head", "Ventas por país", "Mismo eje en todos los paneles · últimos 5 meses", [seg3("arc-block-small-multiples-sort", "Nombre", "Total", "Tendencia")]),
  { id: "arc-block-small-multiples-grid", type: "frame", name: "Paneles", width: "fill", layout: "horizontal", wrap: true, gap: "$arc.space.4", children: PANELS.map(([n, v, vals, moving], i) => col(`arc-block-small-multiples-${i}`, 6, [
    line(`arc-block-small-multiples-${i}-head`, 8, [small(`arc-block-small-multiples-${i}-name`, n, { color: "$arc.text-secondary", width: "fill" }), small(`arc-block-small-multiples-${i}-value`, v, { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" })], { width: "fill" }),
    plot(`arc-block-small-multiples-${i}-plot`, SM_W, SM_H, polyline(`arc-block-small-multiples-${i}-line`, scale(vals, SM_W, SM_H, 15, 70, 4), "$arc.accent", 2), { stroke: { color: "$arc.border-strong", width: 1, sides: ["bottom"] } }),
  ], { name: n, width: 236, padding: "$arc.space.3", radius: "$arc.radius.control", stroke: { color: "$arc.border", width: 1 }, ...(moving ? {} : { opacity: 0.5 }) })) },
]);

// Connected Scatter: CAC frente a LTV mes a mes, con la franja objetivo de LTV = 3 × CAC.
const CS: Pt[] = [[150, 260], [147, 290], [143, 330], [139, 360], [134, 400], [128, 430], [124, 465], [119, 495], [115, 520], [112, 540]];
const CS_W = 520;
const CS_H = 240;
const csPt = ([cac, ltv]: Pt): Pt => [((cac - 100) / 60) * CS_W, CS_H - ((ltv - 200) / 400) * CS_H];
const CSP = CS.map(csPt);
const connectedScatter = block("arc-block-connected-scatter", "ConnectedScatter", 640, [
  title("arc-block-connected-scatter-head", "CAC frente a LTV", "Enero a octubre · canal de pago", [seg3("arc-block-connected-scatter-channel", "Pago", "Orgánico", "Socios")]),
  line("arc-block-connected-scatter-body", 8, [
    plot("arc-block-connected-scatter-plot", CS_W, CS_H, [
      hline("arc-block-connected-scatter-x", CS_H - 1, CS_W, "$arc.border-strong"),
      vline("arc-block-connected-scatter-y", 0, CS_H, "$arc.border-strong"),
      seg("arc-block-connected-scatter-target", csPt([100, 300]), csPt([160, 480]).map((v, k) => (k ? v : v)) as Pt, paint({ type: "solid", color: "$arc.success", opacity: 0.12 }), 36, { radius: 0 }),
      at("arc-block-connected-scatter-target-label", csPt([150, 450])[0] - 40, csPt([150, 450])[1] - 40, "LTV = 3 × CAC", { color: "$arc.success", fontWeight: "$arc.text.weight.medium" }),
      ...polyline("arc-block-connected-scatter-path", CSP, "$arc.accent", 2),
      dot("arc-block-connected-scatter-start", CSP[0], "$arc.text-muted", 8),
      at("arc-block-connected-scatter-start-label", CSP[0][0] + 8, CSP[0][1] + 6, "Ene"),
      dot("arc-block-connected-scatter-tip", CSP[CSP.length - 1], "$arc.accent", 12),
      at("arc-block-connected-scatter-head-label", CSP[CSP.length - 1][0] + 10, CSP[CSP.length - 1][1] - 4, "Oct · 112 € / 540 €", { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" }),
    ], { clip: true }),
  ]),
  axis("arc-block-connected-scatter-axis", ["CAC 100 €", "130 €", "160 €"], { width: CS_W }),
  line("arc-block-connected-scatter-scrub", "$arc.space.3", [icon("arc-block-connected-scatter-play", "play", 14, "$arc.foreground"), bar("arc-block-connected-scatter-track", "fill", 100, "$arc.accent", 4), small("arc-block-connected-scatter-month", "Octubre")], { width: "fill" }),
]);

// Horizon Chart: cada serie plegada en bandas de intensidad (un degradado de paradas duras por fila).
const HZ_BANDS = ["$arc.surface-muted", "$arc.meter-4", "$arc.meter-3", "$arc.meter-2", "$arc.accent"];
const HZ: [string, number[], string][] = [
  ["/api/pagos", [1, 2, 3, 4, 3, 2, 3, 4], "412 ms"], ["/api/login", [0, 1, 1, 2, 1, 1, 0, 1], "96 ms"], ["/api/buscar", [2, 3, 2, 3, 4, 4, 3, 2], "288 ms"],
  ["/api/pedidos", [1, 1, 2, 2, 3, 2, 2, 1], "174 ms"], ["/api/informes", [3, 4, 4, 3, 4, 4, 4, 3], "622 ms"], ["/api/usuarios", [0, 0, 1, 1, 1, 0, 1, 0], "71 ms"],
];
const horizonChart = block("arc-block-horizon-chart", "HorizonChart", 720, [
  title("arc-block-horizon-chart-head", "Latencia por endpoint", "14 días · cada fila plegada en 4 bandas", [seg3("arc-block-horizon-chart-sort", "Nombre", "Pico", "Último")]),
  col("arc-block-horizon-chart-rows", 4, HZ.map(([n, levels, last], i) => line(`arc-block-horizon-chart-${i}`, "$arc.space.3", [
    mono(`arc-block-horizon-chart-${i}-name`, n, { width: 120, fontSize: "$arc.text.size.xs", color: "$arc.text-secondary" }),
    { id: `arc-block-horizon-chart-${i}-band`, type: "frame", name: "Bandas", width: "fill", height: 28, radius: 4, fill: paint({ type: "linear", angle: 90, stops: levels.flatMap((l, k) => [{ color: HZ_BANDS[l], position: k / levels.length }, { color: HZ_BANDS[l], position: (k + 1) / levels.length }]) }) },
    mono(`arc-block-horizon-chart-${i}-last`, last, { width: 64, textAlign: "right", fontSize: "$arc.text.size.xs" }),
  ], { width: "fill" })), { width: "fill" }),
  line("arc-block-horizon-chart-legend", 6, [small("arc-block-horizon-chart-legend-text", "Cómo leerla: más oscuro, más alto"), ...HZ_BANDS.slice(1).map((c, i) => ({ id: `arc-block-horizon-chart-legend-${i}`, type: "frame" as const, name: "Banda", width: 22, height: 10, radius: 2, fill: c }))]),
]);

// Line Replay: el tráfico de un día dibujado hasta la cabeza de reproducción, con momentos clave.
const LR = [22, 18, 15, 14, 18, 34, 58, 72, 66, 61, 64, 70, 88, 76, 70, 62, 54, 46];
const LR_W = 560;
const LR_H = 180;
const LR_AT = 12;
const lrPts = scale(LR, LR_W, LR_H, 0, 100, 0);
const lineReplay = block("arc-block-line-replay", "LineReplay", 640, [
  title("arc-block-line-replay-head", "Repetición del día", "Visitas por hora · martes 28 de octubre", [seg3("arc-block-line-replay-speed", "1×", "2×", "4×")]),
  plot("arc-block-line-replay-plot", LR_W, LR_H, [
    hline("arc-block-line-replay-grid-0", LR_H / 2, LR_W),
    hline("arc-block-line-replay-base", LR_H - 1, LR_W, "$arc.border-strong"),
    ...polyline("arc-block-line-replay-line", lrPts.slice(0, LR_AT + 1), "$arc.accent", 2.5),
    vline("arc-block-line-replay-playhead", lrPts[LR_AT][0], LR_H, "$arc.foreground"),
    { ...dot("arc-block-line-replay-tip", lrPts[LR_AT], "$arc.accent", 10) },
    line("arc-block-line-replay-tip-label", 0, [small("arc-block-line-replay-tip-text", "8.840 visitas", { color: "$arc.accent-foreground", fontWeight: "$arc.text.weight.medium" })], { x: lrPts[LR_AT][0] + 10, y: lrPts[LR_AT][1] - 12, height: 24, padding: [0, 8], radius: 8, fill: "$arc.accent" }),
    at("arc-block-line-replay-moment-0", lrPts[6][0] - 136, lrPts[6][1] - 20, "Envío de newsletter", { width: 120, textAlign: "right", color: "$arc.text-secondary" }),
  ]),
  line("arc-block-line-replay-scrub", "$arc.space.3", [
    { id: "arc-block-line-replay-play", type: "frame", name: "Pausa", width: 32, height: 32, layout: "horizontal", align: "center", justify: "center", radius: 999, fill: "$arc.foreground", children: [icon("arc-block-line-replay-play-icon", "pause", 14, "$arc.background")] },
    bar("arc-block-line-replay-track", 470, 67, "$arc.accent", 4),
    mono("arc-block-line-replay-time", "12:00", { fontSize: "$arc.text.size.xs" }),
  ], { width: "fill" }),
]);

// Lead Scoring: leads entrantes ordenados por encaje, cada uno con su anillo de puntuación.
const LEADS: [string, string, string, number][] = [
  ["Lucía Ortega · Fintech Norte", "Equipo de 40 y visitó precios tres veces esta semana.", "$arc.success", 92],
  ["Marc Vidal · Logística Delta", "Pidió una demo y usa una herramienta rival.", "$arc.accent", 78],
  ["Sara Ruiz · Estudio Ámbar", "Encaje medio: equipo pequeño, presupuesto por confirmar.", "$arc.warning", 54],
];
const leadScoring = block("arc-block-lead-scoring", "LeadScoring", 560, [
  title("arc-block-lead-scoring-head", "Leads por encaje", "Puntuación de IA · 3 nuevos hoy", [use("arc-block-lead-scoring-badge", "arc-badge-info", { "arc-badge-info-label": { text: "IA" } })]),
  col("arc-block-lead-scoring-list", 0, LEADS.map(([who, why, c, score], i) => line(`arc-block-lead-scoring-${i}`, "$arc.space.4", [
    ring(`arc-block-lead-scoring-${i}-ring`, 44, 5, conic([[c, score / 100], ["$arc.track", 1 - score / 100]]), [medium(`arc-block-lead-scoring-${i}-score`, String(score), { fontSize: "$arc.text.size.xs" })]),
    col(`arc-block-lead-scoring-${i}-copy`, 2, [medium(`arc-block-lead-scoring-${i}-who`, who, { width: "fill" }), small(`arc-block-lead-scoring-${i}-why`, why, { width: "fill" })], { width: "fill" }),
    icon(`arc-block-lead-scoring-${i}-open`, "chevron-right", 16),
  ], { width: "fill", padding: ["$arc.space.3", 0], stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } })), { width: "fill" }),
  line("arc-block-lead-scoring-actions", 8, [use("arc-block-lead-scoring-hubspot", "arc-button", { "arc-button-label": { text: "Enviar a HubSpot" } }), use("arc-block-lead-scoring-sf", "arc-button-secondary", { "arc-button-secondary-label": { text: "Enviar a Salesforce" } })]),
]);

// Account Health: indicador de salud, renovación, señales con su minitendencia y el siguiente paso.
const SIGNALS: [string, string, number[], string, boolean][] = [["Usuarios activos", "Producto", [60, 58, 52, 47], "−22 %", false], ["Tickets abiertos", "Zendesk", [3, 4, 6, 7], "7", false], ["NPS", "Encuesta", [42, 44, 41, 45], "45", true], ["Uso de la API", "Producto", [80, 76, 70, 66], "−18 %", false]];
const accountHealth = block("arc-block-account-health", "AccountHealth", 600, [
  title("arc-block-account-health-head", "Grupo Lumen", "Plan Empresa · 120 licencias"),
  line("arc-block-account-health-top", "$arc.space.6", [
    use("arc-block-account-health-gauge", "arc-gauge", { ...gaugeOverrides(0.64, "$arc.warning"), "arc-gauge-status": { text: "En riesgo", color: "$arc.warning" }, "arc-gauge-label": { text: "Salud de la cuenta" }, "arc-gauge-detail": { text: "Bajó 11 puntos en 30 días" } }),
    col("arc-block-account-health-renewal", 2, [small("arc-block-account-health-renewal-l", "Renovación"), figure("arc-block-account-health-renewal-v", "38 días"), small("arc-block-account-health-renewal-d", "7 de diciembre · 86.400 €/año")], { width: "fill" }),
  ], { width: "fill" }),
  col("arc-block-account-health-signals", 0, SIGNALS.map(([n, src, vals, v, ok], i) => line(`arc-block-account-health-s-${i}`, "$arc.space.3", [
    col(`arc-block-account-health-s-${i}-copy`, 0, [t(`arc-block-account-health-s-${i}-name`, n), small(`arc-block-account-health-s-${i}-src`, src)], { width: "fill" }),
    plot(`arc-block-account-health-s-${i}-spark`, 72, 24, polyline(`arc-block-account-health-s-${i}-line`, scale(vals, 72, 24), ok ? "$arc.success" : "$arc.danger", 2)),
    small(`arc-block-account-health-s-${i}-v`, v, { width: 48, textAlign: "right", fontWeight: "$arc.text.weight.medium", color: ok ? "$arc.success" : "$arc.danger" }),
  ], { width: "fill", padding: [10, 0], stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } })), { width: "fill" }),
  line("arc-block-account-health-ai", "$arc.space.3", [
    icon("arc-block-account-health-ai-icon", "sparkles", 16, "$arc.accent"),
    col("arc-block-account-health-ai-copy", 4, [medium("arc-block-account-health-ai-title", "Riesgo moderado de no renovar"), small("arc-block-account-health-ai-text", "El uso cae desde septiembre y suben los tickets. Agenda una QBR antes del 15 de noviembre.", { width: "fill", color: "$arc.text-secondary" })], { width: "fill" }),
    use("arc-block-account-health-qbr", "arc-button-sm", { "arc-button-sm-label": { text: "Agendar QBR" } }),
  ], { width: "fill", align: "start", padding: "$arc.space.4", radius: "$arc.radius.control", fill: "$arc.surface-muted" }),
]);

// Goal Tracker: objetivo desplegado con sus resultados clave y el registro semanal.
const KRS: [string, string, string, string, number, string][] = [
  ["Reducir el churn mensual al 1,5 %", "LO", "arc-badge-success", "En camino", 72, "1,9 %"],
  ["Lanzar onboarding guiado", "MV", "arc-badge-warning", "En riesgo", 45, "45 %"],
  ["NPS por encima de 50", "SR", "arc-badge-success", "En camino", 80, "45"],
];
const goalTracker = block("arc-block-goal-tracker", "GoalTracker", 640, [
  title("arc-block-goal-tracker-head", "Objetivos del equipo", "Producto · 6 semanas restantes", [use("arc-block-goal-tracker-quarter", "arc-select", { "arc-select-label": { visible: false }, "arc-select-value": { text: "T4 2025" } }, { width: 150 })]),
  col("arc-block-goal-tracker-objective", "$arc.space.4", [
    line("arc-block-goal-tracker-o-head", "$arc.space.3", [icon("arc-block-goal-tracker-o-icon", "chevron-down", 16, "$arc.foreground"), medium("arc-block-goal-tracker-o-title", "Retener mejor a los clientes nuevos", { width: "fill" }), mono("arc-block-goal-tracker-o-pct", "66 %", { fontWeight: "$arc.text.weight.medium" })], { width: "fill" }),
    bar("arc-block-goal-tracker-o-bar", 528, 66, "$arc.accent", 6),
    ...KRS.map(([kr, who, badge, conf, pct, v], i) => line(`arc-block-goal-tracker-kr-${i}`, "$arc.space.3", [
      use(`arc-block-goal-tracker-kr-${i}-owner`, "arc-avatar-sm", { "arc-avatar-sm-initials": { text: who } }),
      col(`arc-block-goal-tracker-kr-${i}-copy`, 6, [t(`arc-block-goal-tracker-kr-${i}-name`, kr, { width: "fill" }), bar(`arc-block-goal-tracker-kr-${i}-bar`, 260, pct, badge === "arc-badge-success" ? "$arc.success" : "$arc.warning", 4)], { width: "fill" }),
      use(`arc-block-goal-tracker-kr-${i}-conf`, badge, { [`${badge}-label`]: { text: conf } }),
      mono(`arc-block-goal-tracker-kr-${i}-v`, v, { width: 44, textAlign: "right", fontSize: "$arc.text.size.xs" }),
    ], { width: "fill", padding: [0, 0, 0, "$arc.space.6"] })),
  ], { width: "fill", padding: "$arc.space.5", radius: "$arc.radius.panel", stroke: { color: "$arc.border", width: 1 } }),
  line("arc-block-goal-tracker-other", "$arc.space.3", [icon("arc-block-goal-tracker-other-icon", "chevron-right", 16), t("arc-block-goal-tracker-other-title", "Duplicar los ingresos de expansión", { width: "fill", color: "$arc.text-secondary" }), mono("arc-block-goal-tracker-other-pct", "41 %", { color: "$arc.text-secondary" })], { width: "fill", padding: [0, "$arc.space.5"] }),
  use("arc-block-goal-tracker-checkin", "arc-button-secondary", { "arc-button-secondary-label": { text: "Registro semanal" } }),
]);

// Spend Alert: el umbral se fija sobre la barra de gasto; canales, corte automático y vista previa en Slack.
const SA_W = 456;
const spendAlert = block("arc-block-spend-alert", "SpendAlert", 520, [
  title("arc-block-spend-alert-head", "Alerta de gasto", "Proyecto Atlas · noviembre"),
  col("arc-block-spend-alert-meter", 8, [
    line("arc-block-spend-alert-figures", 8, [figure("arc-block-spend-alert-spent", "3.240 €", "$arc.text.size.2xl"), small("arc-block-spend-alert-forecast", "Previsión 4.900 € a fin de mes", { width: "fill" })], { width: "fill", align: "end" }),
    plot("arc-block-spend-alert-bar", SA_W, 40, [
      box("arc-block-spend-alert-track", 0, 14, SA_W, 12, "$arc.track", { radius: 99 }),
      box("arc-block-spend-alert-forecast-bar", 0, 14, SA_W * 0.82, 12, "$arc.accent-subtle", { radius: 99 }),
      box("arc-block-spend-alert-spent-bar", 0, 14, SA_W * 0.54, 12, "$arc.accent", { radius: 99 }),
      box("arc-block-spend-alert-threshold", SA_W * 0.75 - 2, 6, 4, 28, "$arc.danger", { radius: 2 }),
      at("arc-block-spend-alert-threshold-label", SA_W * 0.75 - 100, 0, "Avisar a 4.500 €", { width: 94, textAlign: "right", color: "$arc.danger", fontWeight: "$arc.text.weight.medium" }),
    ]),
  ], { width: "fill" }),
  col("arc-block-spend-alert-channels", 0, [
    use("arc-block-spend-alert-email", "arc-switch", { "arc-switch-label": { text: "Correo a facturación" } }),
    use("arc-block-spend-alert-slack", "arc-switch", { "arc-switch-label": { text: "Slack · #finanzas" } }),
    use("arc-block-spend-alert-pager", "arc-switch-off", { "arc-switch-off-label": { text: "PagerDuty" } }),
    use("arc-block-spend-alert-stop", "arc-switch-off", { "arc-switch-off-label": { text: "Parar el servicio al llegar a 5.000 €" } }),
  ], { width: "fill" }),
  line("arc-block-spend-alert-preview", "$arc.space.3", [
    { id: "arc-block-spend-alert-preview-mark", type: "frame", name: "App", width: 32, height: 32, layout: "horizontal", align: "center", justify: "center", radius: 8, fill: "$arc.accent", children: [icon("arc-block-spend-alert-preview-icon", "bell", 16, "$arc.accent-foreground")] },
    col("arc-block-spend-alert-preview-copy", 2, [medium("arc-block-spend-alert-preview-name", "Arc Billing"), small("arc-block-spend-alert-preview-text", "Atlas ha gastado 4.500 € (90 % del límite). Previsión: 4.900 € el 30 de noviembre.", { width: "fill", color: "$arc.text-secondary" })], { width: "fill" }),
  ], { width: "fill", align: "start", padding: "$arc.space.4", radius: "$arc.radius.control", fill: "$arc.surface-muted" }),
]);

export const ARC_ANALYTICS_2 = { marketTerminal, budgetVariance, smallMultiples, connectedScatter, horizonChart, lineReplay, leadScoring, accountHealth, goalTracker, spendAlert };
