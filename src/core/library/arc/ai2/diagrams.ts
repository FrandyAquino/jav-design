import type { JavNode } from "../../../model/types.ts";
import { use } from "../blocks/shell.ts";
import { col, icon, line, medium, small, t } from "../parts.ts";
import { at, bar, card, chip, component, dot, head, hline, iconBox, mono, nodeBox, stage, vline } from "./common.ts";

/**
 * Diagramas animados de Arc (Pro) en un fotograma representativo: Data Flow, Payment Flow, Model Training,
 * Multi-region Failover y Vector Search. Conectores ortogonales; dibujados a partir de su descripción.
 */

const ACCENT_LINE = "$arc.accent";
const hollow = (id: string, x: number, y: number): JavNode => at(dot(id, 9, "$arc.surface", { stroke: { color: "$arc.accent", width: 1.5 } }), x, y);
const square = (id: string, x: number, y: number): JavNode => ({ id, type: "frame", name: "Registro", x, y, width: 8, height: 8, radius: 2, fill: "$arc.accent" });

// Fuentes a la izquierda, núcleo en el centro y destinos a la derecha; filas centradas en y = 36, 110 y 184.
const ROWS = [20, 94, 168];
const dataFlow = component("arc-data-flow", "Arc/DataFlow", 640, [
  head("arc-data-flow-head", "Flujo de datos", "En directo · 214 registros por segundo"),
  stage("arc-data-flow-stage", 600, 220, [
    ...[["smartphone", "App"], ["database", "Base de datos"], ["zap", "Eventos"]].map(([g, n], i) => at(nodeBox(`arc-data-flow-src-${i}`, g, n, 130), 0, ROWS[i])),
    hline("arc-data-flow-l1", 130, 36, 52), hline("arc-data-flow-l2", 130, 110, 105), hline("arc-data-flow-l3", 130, 184, 52), vline("arc-data-flow-l4", 182, 36, 149.5),
    col("arc-data-flow-core", 4, [line("arc-data-flow-core-head", 6, [icon("arc-data-flow-core-icon", "cpu", 14, "$arc.accent-strong"), small("arc-data-flow-core-label", "Procesando", { color: "$arc.accent-strong", fontWeight: "$arc.text.weight.medium" })]), mono("arc-data-flow-core-count", "12.480", { fontSize: "$arc.text.size.lg", color: "$arc.foreground" }), small("arc-data-flow-core-unit", "registros hoy")], { x: 235, y: 62, width: 130, height: 96, align: "center", justify: "center", radius: 16, fill: "$arc.accent-tint", stroke: { color: "$arc.accent-tint-border", width: 1 } }),
    hline("arc-data-flow-r1", 418, 36, 52, ACCENT_LINE), hline("arc-data-flow-r2", 365, 110, 105, ACCENT_LINE), hline("arc-data-flow-r3", 418, 184, 52, ACCENT_LINE), vline("arc-data-flow-r4", 418, 36, 149.5, ACCENT_LINE),
    ...[["warehouse", "Almacén"], ["layout-dashboard", "Panel"], ["bell", "Alertas"]].map(([g, n], i) => at(nodeBox(`arc-data-flow-dst-${i}`, g, n, 130), 470, ROWS[i])),
    hollow("arc-data-flow-d1", 150, 32), hollow("arc-data-flow-d2", 205, 106), hollow("arc-data-flow-d3", 178, 150),
    square("arc-data-flow-s1", 388, 106), square("arc-data-flow-s2", 440, 32), square("arc-data-flow-s3", 414, 160),
  ]),
]);

const hop = (id: string, glyph: string, name: string, status: string, state: "done" | "active" | "todo"): JavNode =>
  col(id, 8, [
    iconBox(`${id}-icon`, glyph, 40, state === "active" ? "$arc.accent" : "$arc.surface-muted", state === "active" ? "$arc.accent-foreground" : state === "done" ? "$arc.foreground" : "$arc.text-muted", 14),
    medium(`${id}-name`, name, { fontSize: "$arc.text.size.xs", letterSpacing: 0, color: state === "todo" ? "$arc.text-muted" : "$arc.foreground" }),
    chip(`${id}-status`, status, state === "done" ? "success" : state === "active" ? "accent" : "outline", state === "done" ? "check" : undefined, 22),
  ], { name, width: 100, align: "center" });
const arrow = (id: string, on: boolean) => line(id, 0, [icon(`${id}-icon`, "arrow-right", 16, on ? "$arc.accent" : "$arc.border-strong")], { height: 40 });

const paymentFlow = component("arc-payment-flow", "Arc/PaymentFlow", 560, [
  head("arc-payment-flow-head", "Pago con tarjeta", "Autorización en curso · 0,8 s", [chip("arc-payment-flow-amount", "49,90 €", "accent", "credit-card", 28)]),
  line("arc-payment-flow-hops", 4, [
    hop("arc-payment-flow-card", "credit-card", "Tarjeta", "Leída", "done"), arrow("arc-payment-flow-a1", true),
    hop("arc-payment-flow-proc", "server", "Procesador", "Enviado", "done"), arrow("arc-payment-flow-a2", true),
    hop("arc-payment-flow-net", "network", "Red Visa", "Enrutado", "done"), arrow("arc-payment-flow-a3", true),
    hop("arc-payment-flow-bank", "landmark", "Banco emisor", "Autorizando", "active"),
  ], { width: "fill", align: "start", justify: "between" }),
  line("arc-payment-flow-settle", 8, [icon("arc-payment-flow-settle-icon", "clock", 14), small("arc-payment-flow-settle-text", "Liquidación prevista: mañana, 6:00", { width: "fill" }), small("arc-payment-flow-settle-ref", "ref. 7F2K-91")], { width: "fill", padding: ["$arc.space.3", 0, 0, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
]);

// Red de 3-4-2 neuronas unida por buses verticales (conexiones más fuertes en acento).
const L1 = [60, 100, 140];
const L2 = [40, 80, 120, 160];
const L3 = [80, 120];
const neuron = (id: string, x: number, y: number, on = false) => at(dot(id, 14, on ? "$arc.accent" : "$arc.surface", { stroke: { color: on ? "$arc.accent" : "$arc.border-strong", width: 1.5 } }), x, y);
const LOSS = [96, 70, 54, 44, 37, 33, 30, 29];
const modelTraining = component("arc-model-training", "Arc/ModelTraining", 560, [
  head("arc-model-training-head", "Entrenando el modelo", "Época 3 · lote 14 de 20"),
  stage("arc-model-training-stage", 520, 200, [
    ...[12, 13, 14].map((n, i) => line(`arc-model-training-batch-${i}`, 0, [mono(`arc-model-training-batch-${i}-t`, `Lote ${n}`, { color: i === 2 ? "$arc.foreground" : "$arc.text-muted" })], { x: 0, y: 52 + i * 40, width: 76, height: 28, justify: "center", radius: 8, ...card(8), ...(i === 2 ? { stroke: { color: "$arc.accent", width: 1 } } : {}) })),
    hline("arc-model-training-in", 76, 106, 34, ACCENT_LINE),
    ...L1.map((y, i) => hline(`arc-model-training-a${i}`, 124, y + 6, 26, i === 1 ? ACCENT_LINE : "$arc.border-strong")),
    vline("arc-model-training-bus-1", 150, 46, 121.5),
    ...L2.map((y, i) => hline(`arc-model-training-b${i}`, 150, y + 6, 40, i === 2 ? ACCENT_LINE : "$arc.border-strong", i === 2 ? 2.5 : 1.5)),
    ...L2.map((y, i) => hline(`arc-model-training-c${i}`, 204, y + 6, 26, i === 2 ? ACCENT_LINE : "$arc.border-strong")),
    vline("arc-model-training-bus-2", 230, 46, 121.5),
    ...L3.map((y, i) => hline(`arc-model-training-d${i}`, 230, y + 6, 40, i === 1 ? ACCENT_LINE : "$arc.border-strong", i === 1 ? 2.5 : 1.5)),
    ...L1.map((y, i) => neuron(`arc-model-training-n1-${i}`, 110, y, i === 1)),
    ...L2.map((y, i) => neuron(`arc-model-training-n2-${i}`, 190, y, i === 2)),
    ...L3.map((y, i) => neuron(`arc-model-training-n3-${i}`, 270, y, i === 1)),
    at(small("arc-model-training-loss-label", "Pérdida"), 340, 30),
    hline("arc-model-training-loss-axis", 340, 170, 170, "$arc.border", 1),
    ...LOSS.map((h, i) => at(dot(`arc-model-training-loss-${i}`, 6, "$arc.accent"), 344 + i * 22, 168 - h - 3)),
  ]),
  line("arc-model-training-eval", 8, [icon("arc-model-training-eval-icon", "circle-check", 16, "$arc.success"), t("arc-model-training-eval-text", "Evaluación superada: 94,2 % de acierto", { width: "fill" }), mono("arc-model-training-eval-loss", "pérdida 0,31", { color: "$arc.text-secondary" })], { width: "fill", padding: [10, 12], radius: 12, fill: "$arc.success-subtle" }),
]);

const region = (id: string, x: number, name: string, status: [string, "danger" | "success"], checks: string, traffic: string): JavNode =>
  col(id, 8, [
    line(`${id}-head`, 6, [icon(`${id}-icon`, "server", 14, "$arc.text-secondary"), medium(`${id}-name`, name, { fontSize: "$arc.text.size.xs", letterSpacing: 0, width: "fill" }), chip(`${id}-status`, status[0], status[1], undefined, 20)], { width: "fill" }),
    line(`${id}-checks`, 4, [...[0, 1, 2].map((k) => dot(`${id}-check-${k}`, 8, `$arc.${status[1]}`)), small(`${id}-checks-text`, checks, { width: "fill", padding: [0, 0, 0, 2] }), mono(`${id}-traffic`, traffic, { color: "$arc.foreground" })], { width: "fill" }),
  ], { x, y: 136, width: 200, padding: 12, radius: 14, ...card(14), ...(status[1] === "danger" ? { stroke: { color: "$arc.danger-border", width: 1 } } : {}) });

const multiRegionFailover = component("arc-multi-region-failover", "Arc/MultiRegionFailover", 560, [
  head("arc-multi-region-failover-head", "Conmutación por región", "La principal falló 3 comprobaciones · tráfico desviado", [use("arc-multi-region-failover-badge", "arc-badge-warning", { "arc-badge-warning-label": { text: "Incidencia" } })]),
  stage("arc-multi-region-failover-stage", 520, 222, [
    use("arc-multi-region-failover-users", "arc-avatar-group", undefined, { x: 186, y: 0 }),
    vline("arc-multi-region-failover-l1", 259, 36, 24, ACCENT_LINE, 2),
    at(nodeBox("arc-multi-region-failover-lb", "globe", "Balanceador global", 180), 170, 60),
    vline("arc-multi-region-failover-l2", 259, 92, 22, ACCENT_LINE, 2),
    hline("arc-multi-region-failover-l3", 140, 112, 120, "$arc.border", 1.5),
    hline("arc-multi-region-failover-l4", 260, 112, 120, ACCENT_LINE, 2),
    vline("arc-multi-region-failover-l5", 140, 112, 24, "$arc.border", 1.5),
    vline("arc-multi-region-failover-l6", 379, 112, 24, ACCENT_LINE, 2),
    region("arc-multi-region-failover-eu", 40, "eu-west-1", ["Caída", "danger"], "3 de 3 fallidas", "8 %"),
    region("arc-multi-region-failover-us", 280, "us-east-1", ["Sana", "success"], "3 de 3 correctas", "92 %"),
  ]),
  line("arc-multi-region-failover-split", 2, [bar("arc-multi-region-failover-split-eu", 40, 6, "$arc.danger", 3), bar("arc-multi-region-failover-split-us", "fill", 6, "$arc.accent", 3)], { width: "fill" }),
]);

// Plano de embeddings: tres grupos por tema y la consulta en el centro del anillo.
const CLUSTERS: [string, string, [number, number][], [number, number]][] = [
  ["Facturación", "$arc.series-1", [[40, 50], [62, 38], [70, 66], [48, 78], [86, 52]], [30, 18]],
  ["Envíos", "$arc.series-3", [[200, 40], [222, 58], [238, 34], [214, 80], [250, 62]], [196, 14]],
  ["Devoluciones", "$arc.series-4", [[120, 150], [146, 170], [166, 140], [104, 176], [140, 196]], [196, 200]],
];
const result = (id: string, n: number, text: string, score: string, on: boolean): JavNode =>
  line(id, 8, [small(`${id}-n`, String(n), { width: 10 }), t(`${id}-text`, text, { width: "fill", maxLines: 1, ...(on ? {} : { color: "$arc.text-secondary" }) }), mono(`${id}-score`, score, { color: on ? "$arc.accent-strong" : "$arc.text-muted" })], { name: text, width: "fill", height: 34, padding: [0, 10], radius: 10, ...(on ? { fill: "$arc.surface-muted" } : {}) });

const vectorSearch = component("arc-vector-search", "Arc/VectorSearch", 640, [
  line("arc-vector-search-query", 8, [icon("arc-vector-search-query-icon", "search", 16), t("arc-vector-search-query-text", "¿Cómo devuelvo un pedido roto?", { width: "fill" }), small("arc-vector-search-query-dims", "1.536 dim.")], { width: "fill", height: 44, padding: [0, 14], radius: "$arc.radius.control", stroke: { color: "$arc.border-strong", width: 1 } }),
  line("arc-vector-search-body", "$arc.space.4", [
    stage("arc-vector-search-plane", 290, 230, [
      ...CLUSTERS.flatMap(([name, color, pts, [lx, ly]], c) => [
        ...pts.map(([x, y], k) => at(dot(`arc-vector-search-p${c}-${k}`, 9, color, c === 2 && k < 3 ? {} : { opacity: c === 2 ? 1 : 0.55 }), x, y)),
        at(small(`arc-vector-search-label-${c}`, name), lx, ly),
      ]),
      at(dot("arc-vector-search-ring", 96, "$arc.accent-subtle", { stroke: { color: "$arc.accent", width: 1.5, style: "dashed" } }), 90, 112),
      at(dot("arc-vector-search-q", 12, "$arc.foreground", { stroke: { color: "$arc.surface", width: 2 } }), 132, 154),
    ], { radius: "$arc.radius.control", fill: "$arc.surface-muted", clip: true }),
    col("arc-vector-search-results", 4, [
      small("arc-vector-search-results-title", "Vecinos más cercanos", { fontWeight: "$arc.text.weight.medium", padding: [0, 10, 4, 10] }),
      result("arc-vector-search-r1", 1, "Política de devoluciones", "0,91", true),
      result("arc-vector-search-r2", 2, "Producto dañado al llegar", "0,88", true),
      result("arc-vector-search-r3", 3, "Reembolso en 5 días", "0,84", true),
      result("arc-vector-search-r4", 4, "Cambiar dirección de envío", "0,52", false),
    ], { width: "fill" }),
  ], { width: "fill", align: "start" }),
]);

export const ARC_AI2_DIAGRAMS = { dataFlow, paymentFlow, modelTraining, multiRegionFailover, vectorSearch };
