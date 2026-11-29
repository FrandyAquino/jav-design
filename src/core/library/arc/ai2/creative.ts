import type { JavNode } from "../../../model/types.ts";
import { siteMark } from "../aiTools.ts";
import { button, use } from "../blocks/shell.ts";
import { col, icon, line, medium, SHADOW_FLOATING, small, t } from "../parts.ts";
import { at, bar, card, chip, component, dot, head, hline, mono, para, spacer, stage } from "./common.ts";

/**
 * Piezas visuales de IA de Arc (Pro), en un fotograma representativo: Agent Cursor, Training Run,
 * Design to Code, Sketch to Image y Building Blocks. Dibujadas a partir de su descripción, sin su código.
 */

/** Cursor con etiqueta (agente o compañero): barra de inserción y píldora con el nombre. */
const cursorTag = (id: string, name: string, fill: string, ink: string): JavNode =>
  line(id, 0, [bar(`${id}-caret`, 2, 20, fill, 1), line(`${id}-tag`, 0, [small(`${id}-name`, name, { color: ink, fontWeight: "$arc.text.weight.medium" })], { height: 20, padding: [0, 6], radius: [2, 8, 8, 8], fill })], { name: `Cursor de ${name}`, align: "start" });

const agentCursor = component("arc-agent-cursor", "Arc/AgentCursor", 560, [
  line("arc-agent-cursor-top", "$arc.space.2", [small("arc-agent-cursor-doc", "Documentos / Lanzamiento Q4", { width: "fill" }), siteMark("arc-agent-cursor-claude", "C", "$arc.code.function", 22), use("arc-agent-cursor-lucia", "arc-avatar-sm", { "arc-avatar-sm-initials": { text: "LF" } }, { width: 22, height: 22 })], { width: "fill" }),
  medium("arc-agent-cursor-title", "Plan de lanzamiento", { fontSize: "$arc.text.size.xl" }),
  line("arc-agent-cursor-added", 6, [medium("arc-agent-cursor-added-text", "Objetivos del trimestre", { fontSize: "$arc.text.size.lg" })], { padding: [2, 6], radius: 6, fill: "$arc.success-subtle" }),
  col("arc-agent-cursor-rewrite", 4, [
    para("arc-agent-cursor-rewrite-text", "Queremos llegar a 2.000 equipos de pago antes de enero, con la integración de Slack como gancho principal y un precio de lanzamiento para los primeros tres meses."),
    cursorTag("arc-agent-cursor-agent", "Claude", "$arc.code.function", "$arc.background"),
  ], { width: "fill", padding: [6, 8], radius: 8, fill: "$arc.accent-subtle" }),
  line("arc-agent-cursor-p2", 0, [para("arc-agent-cursor-p2-text", "El equipo de soporte prepara la guía de migración y las respuestas a las dudas más habituales sobre facturación.", { color: "$arc.text-secondary" })], { width: "fill" }),
  cursorTag("arc-agent-cursor-mate", "Lucía", "$arc.series-4", "$arc.background"),
  line("arc-agent-cursor-review", "$arc.space.3", [
    siteMark("arc-agent-cursor-review-mark", "C", "$arc.code.function", 20),
    small("arc-agent-cursor-review-text", "3 cambios de Claude", { color: "$arc.foreground", width: "fill" }),
    button("arc-agent-cursor-undo", "arc-button-ghost", "Deshacer", { height: 32 }),
    button("arc-agent-cursor-accept", "arc-button-sm", "Aceptar todo", { height: 32 }),
  ], { width: "fill", padding: [6, 6, 6, 12], radius: 999, fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING }),
]);

// Curvas de pérdida: [paso de 0 a 100, pérdida de 0 a 2,4]. El eje mide 440 × 120 px.
const TRAIN = [2.3, 1.9, 1.62, 1.41, 1.25, 1.14, 1.04, 0.97, 0.92, 0.88, 0.85, 0.82, 0.8, 0.78];
const VAL = [2.35, 1.72, 1.36, 1.18, 1.07, 1.01, 0.98];
const W = 440;
const H = 120;
const py = (loss: number) => Math.round(H - (loss / 2.4) * H);
const trainingRun = component("arc-training-run", "Arc/TrainingRun", 520, [
  head("arc-training-run-head", "atlas-soporte-v3", "Ajuste fino sobre Llama 3.1 8B · 42.000 ejemplos", [use("arc-training-run-badge", "arc-badge-info", { "arc-badge-info-label": { text: "Entrenando" } })]),
  line("arc-training-run-stats", "$arc.space.6", [
    col("arc-training-run-lr", 2, [small("arc-training-run-lr-l", "Tasa de aprendizaje"), mono("arc-training-run-lr-v", "2e-5", { fontSize: 13 })]),
    col("arc-training-run-elapsed", 2, [small("arc-training-run-elapsed-l", "Transcurrido"), mono("arc-training-run-elapsed-v", "38:12", { fontSize: 13 })]),
    col("arc-training-run-eta", 2, [small("arc-training-run-eta-l", "Restante"), mono("arc-training-run-eta-v", "≈ 21 min", { fontSize: 13 })]),
    col("arc-training-run-loss", 2, [small("arc-training-run-loss-l", "Pérdida val."), mono("arc-training-run-loss-v", "0,98", { fontSize: 13 })]),
  ], { width: "fill" }),
  stage("arc-training-run-chart", W, H + 30, [
    hline("arc-training-run-grid-1", 0, py(0.8), W, "$arc.border-subtle", 1),
    hline("arc-training-run-grid-2", 0, py(1.6), W, "$arc.border-subtle", 1),
    ...TRAIN.map((l, i) => at(dot(`arc-training-run-t${i}`, 6, "$arc.accent"), Math.round(i * (W * 0.62 / (TRAIN.length - 1))), py(l) - 3)),
    ...VAL.map((l, i) => at(dot(`arc-training-run-v${i}`, 6, "$arc.warning"), Math.round(i * 2 * (W * 0.62 / (TRAIN.length - 1))) + 1, py(l) - 3)),
    at(bar("arc-training-run-axis", W, 4, "$arc.track"), 0, H + 8),
    at(bar("arc-training-run-progress", Math.round(W * 0.62), 4, "$arc.accent"), 0, H + 8),
    at(small("arc-training-run-epoch", "Época 2 de 3 · paso 1.860 de 3.000"), 0, H + 14),
  ]),
  line("arc-training-run-foot", "$arc.space.2", [
    line("arc-training-run-legend", "$arc.space.3", [line("arc-training-run-k1", 4, [dot("arc-training-run-k1-dot", 6, "$arc.accent"), small("arc-training-run-k1-t", "Entrenamiento")]), line("arc-training-run-k2", 4, [dot("arc-training-run-k2-dot", 6, "$arc.warning"), small("arc-training-run-k2-t", "Validación")])], { width: "fill" }),
    button("arc-training-run-cancel", "arc-button-ghost", "Cancelar", { height: 36 }),
    button("arc-training-run-pause", "arc-button-secondary", "Pausar", { height: 36 }),
  ], { width: "fill" }),
]);

/** Región detectada en la captura: caja con borde discontinuo y número. */
const region = (id: string, n: number, x: number, y: number, w: number, h: number, on = false): JavNode => ({
  id, type: "frame", name: `Región ${n}`, x, y, width: w, height: h, layout: "horizontal", padding: 4, radius: 6,
  ...(on ? { fill: "$arc.accent-subtle" } : {}),
  stroke: { color: on ? "$arc.accent" : "$arc.border-strong", width: 1, style: "dashed" },
  children: [small(`${id}-n`, String(n), { fontSize: 10, color: on ? "$arc.accent-strong" : "$arc.text-muted" })],
});
const codeLine = (id: string, indent: number, parts: [string, string?][], on = false): JavNode =>
  line(id, 0, parts.map(([text, color], i) => mono(`${id}-${i}`, text, color ? { color } : {})), { width: "fill", height: 22, padding: [0, 8, 0, 8 + indent * 14], ...(on ? { fill: "$arc.accent-subtle" } : {}) });

const designToCode = component("arc-design-to-code", "Arc/DesignToCode", 680, [
  head("arc-design-to-code-head", "De captura a código", "React + Tailwind · 4 regiones detectadas", [use("arc-design-to-code-tabs", "arc-segmented", { "arc-segmented-day": { visible: false }, "arc-segmented-week-label": { text: "Código" }, "arc-segmented-month-label": { text: "Vista previa" } })]),
  line("arc-design-to-code-body", "$arc.space.4", [
    stage("arc-design-to-code-shot", 260, 220, [
      region("arc-design-to-code-r1", 1, 10, 10, 240, 30),
      region("arc-design-to-code-r2", 2, 10, 50, 240, 70, true),
      region("arc-design-to-code-r3", 3, 10, 130, 115, 80),
      region("arc-design-to-code-r4", 4, 135, 130, 115, 80),
      hline("arc-design-to-code-scan", 0, 150, 260, "$arc.accent", 2),
    ], { radius: 14, fill: "$arc.surface-muted", clip: true }),
    col("arc-design-to-code-code", 0, [
      codeLine("arc-design-to-code-c1", 0, [["<", "$arc.text-muted"], ["section", "$arc.code.type"], [" className=", "$arc.code.property"], ["\"py-16\"", "$arc.code.string"], [">", "$arc.text-muted"]]),
      codeLine("arc-design-to-code-c2", 1, [["<", "$arc.text-muted"], ["h1", "$arc.code.type"], [" className=", "$arc.code.property"], ["\"text-4xl\"", "$arc.code.string"], [">", "$arc.text-muted"]], true),
      codeLine("arc-design-to-code-c3", 2, [["Diseña más rápido"]], true),
      codeLine("arc-design-to-code-c4", 1, [["</", "$arc.text-muted"], ["h1", "$arc.code.type"], [">", "$arc.text-muted"]], true),
      codeLine("arc-design-to-code-c5", 1, [["<", "$arc.text-muted"], ["Button", "$arc.code.function"], [">", "$arc.text-muted"], ["Empezar"], ["</", "$arc.text-muted"], ["Button", "$arc.code.function"], [">", "$arc.text-muted"]], true),
      codeLine("arc-design-to-code-c6", 0, [["</", "$arc.text-muted"], ["section", "$arc.code.type"], [">", "$arc.text-muted"]]),
    ], { width: "fill", padding: [8, 0], radius: 14, stroke: { color: "$arc.border", width: 1 } }),
  ], { width: "fill", align: "start" }),
]);

const sketchToImage = component("arc-sketch-to-image", "Arc/SketchToImage", 440, [
  stage("arc-sketch-to-image-canvas", 400, 260, [
    { id: "arc-sketch-to-image-sky", type: "frame", name: "Cielo", x: 0, y: 0, width: 400, height: 260, fill: { type: "linear", angle: 180, stops: ["$arc.gradient-from", "$arc.gradient-to"] } as unknown as string },
    at(dot("arc-sketch-to-image-sun", 56, "$arc.warning", { opacity: 0.7 }), 270, 60),
    at(dot("arc-sketch-to-image-hill-1", 420, "$arc.meter-2"), -150, 170),
    at(dot("arc-sketch-to-image-hill-2", 380, "$arc.accent", { opacity: 0.55 }), 140, 190),
    // Mitad derecha aún en boceto: velo claro con trazos de lápiz.
    { id: "arc-sketch-to-image-veil", type: "frame", name: "Boceto", x: 240, y: 0, width: 160, height: 260, fill: "$arc.surface", opacity: 0.72, stroke: { color: "$arc.border-strong", width: 1, sides: ["left"] } },
    hline("arc-sketch-to-image-pencil-1", 256, 196, 120, "$arc.text-muted", 1),
    hline("arc-sketch-to-image-pencil-2", 270, 214, 110, "$arc.text-muted", 1),
  ], { radius: "$arc.radius.control", clip: true }),
  line("arc-sketch-to-image-stages", "$arc.space.3", [small("arc-sketch-to-image-s1", "Boceto"), small("arc-sketch-to-image-s2", "Color", { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" }), small("arc-sketch-to-image-s3", "Luz"), small("arc-sketch-to-image-s4", "Final"), spacer("arc-sketch-to-image-spacer"), mono("arc-sketch-to-image-pct", "48 %", { color: "$arc.text-secondary" })], { width: "fill" }),
  line("arc-sketch-to-image-track", 0, [bar("arc-sketch-to-image-fill", 192, 2, "$arc.accent", 0)], { width: "fill", height: 2, fill: "$arc.track" }),
], { gap: "$arc.space.3" });

const block = (id: string, name: string, width: number | "fill", height: number, state: "ghost" | "content" | "styled", children: JavNode[] = [], extra: Partial<JavNode> = {}): JavNode => ({
  id, type: "frame", name, width, height, layout: "horizontal", align: "center", gap: 6, padding: [0, 10], radius: 10,
  fill: state === "ghost" ? "$arc.accent-tint" : "$arc.surface",
  stroke: { color: state === "ghost" ? "$arc.accent-tint-border" : "$arc.border", width: 1 },
  children, ...extra,
});

const buildingBlocks = component("arc-building-blocks", "Arc/BuildingBlocks", 440, [
  col("arc-building-blocks-app", 8, [
    block("arc-building-blocks-nav", "Barra", "fill", 32, "styled", [dot("arc-building-blocks-nav-logo", 12, "$arc.accent"), bar("arc-building-blocks-nav-l1", 40, 6, "$arc.border-strong"), bar("arc-building-blocks-nav-l2", 32, 6, "$arc.border"), spacer("arc-building-blocks-nav-sp"), bar("arc-building-blocks-nav-cta", 44, 16, "$arc.accent", 6)]),
    line("arc-building-blocks-row", 8, [
      block("arc-building-blocks-card-1", "Tarjeta", "fill", 64, "content", [col("arc-building-blocks-card-1-c", 6, [small("arc-building-blocks-card-1-l", "Ingresos"), medium("arc-building-blocks-card-1-v", "48.200 €")])]),
      block("arc-building-blocks-card-2", "Tarjeta", "fill", 64, "content", [col("arc-building-blocks-card-2-c", 6, [small("arc-building-blocks-card-2-l", "Clientes"), medium("arc-building-blocks-card-2-v", "1.284")])]),
    ], { width: "fill" }),
    block("arc-building-blocks-chart", "Gráfica", "fill", 96, "content", [8, 14, 11, 20, 17, 26, 22, 32, 28, 40].map((h, i) => bar(`arc-building-blocks-chart-${i}`, 18, h * 2, "$arc.meter-2", 4)), { align: "end", padding: [12, 14], justify: "between" }),
    line("arc-building-blocks-foot", 8, [
      block("arc-building-blocks-avatars", "Avatares", 160, 36, "ghost"),
      spacer("arc-building-blocks-foot-sp"),
      block("arc-building-blocks-button", "Botón", 110, 36, "ghost"),
    ], { width: "fill" }),
  ], { width: "fill", padding: 12, radius: "$arc.radius.control", fill: "$arc.surface-muted" }),
  line("arc-building-blocks-status", 8, [icon("arc-building-blocks-status-icon", "loader", 14, "$arc.accent"), small("arc-building-blocks-status-text", "Rellenando contenido · 3 de 5 bloques", { color: "$arc.text-secondary", width: "fill" }), chip("arc-building-blocks-status-next", "Siguiente: estilo", "outline")], { width: "fill" }),
]);

export const ARC_AI2_CREATIVE = { agentCursor, trainingRun, designToCode, sketchToImage, buildingBlocks };
