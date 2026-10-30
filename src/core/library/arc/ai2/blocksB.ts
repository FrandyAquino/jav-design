import type { JavNode } from "../../../model/types.ts";
import { siteMark } from "../aiTools.ts";
import { button, heading, use } from "../blocks/shell.ts";
import { col, icon, line, medium, SHADOW_RAISED, small, t } from "../parts.ts";
import { at, bar, card, chip, dot, head, mono, para, stage } from "./common.ts";

/**
 * Bloques de IA de Arc (Pro), en reposo: Catch-up, Agent Gallery, AI Feature Launch, Smart Scheduler,
 * Task Breakdown y Call Insights. Compuestos con instancias del kit y de los widgets de IA.
 */

const block = (id: string, name: string, width: number, children: JavNode[], extra: Partial<JavNode> = {}): JavNode =>
  col(id, "$arc.space.5", children, { name, reusable: true, width, padding: "$arc.space.6", ...card("$arc.radius.surface"), shadow: SHADOW_RAISED, ...extra });
const label = (id: string, text: string) => small(id, text, { fontWeight: "$arc.text.weight.medium" });
const segmented = (id: string, a: string, b: string, c: string) => use(id, "arc-segmented", { "arc-segmented-day-label": { text: a }, "arc-segmented-week-label": { text: b }, "arc-segmented-month-label": { text: c } });

const digestItem = (id: string, letter: string, color: string, text: string): JavNode =>
  line(id, 10, [siteMark(`${id}-mark`, letter, color, 18), t(`${id}-text`, text, { width: "fill", maxLines: 2 }), icon(`${id}-jump`, "arrow-up-right", 14)], { name: text, width: "fill", padding: [8, 10], radius: 12, align: "start" });
const digestGroup = (id: string, title: string, items: JavNode[]): JavNode => col(id, 2, [label(`${id}-title`, title), ...items], { name: title, width: "fill" });

const catchUp = block("arc-block-catch-up", "Arc/Block/CatchUp", 600, [
  head("arc-block-catch-up-head", "Ponte al día", "Slack, Linear, GitHub y Gmail desde el viernes", [segmented("arc-block-catch-up-range", "Desde ayer", "3 días", "Semana")]),
  digestGroup("arc-block-catch-up-needs", "Te necesitan · 2", [
    digestItem("arc-block-catch-up-n1", "G", "$arc.foreground", "Lucía espera tu revisión de la PR de facturación antes del despliegue de hoy."),
    digestItem("arc-block-catch-up-n2", "M", "$arc.code.function", "Carlos pide que confirmes el presupuesto de diseño para noviembre."),
  ]),
  digestGroup("arc-block-catch-up-decisions", "Decisiones", [digestItem("arc-block-catch-up-d1", "S", "$arc.code.keyword", "Se aplaza la app móvil al T1; el equipo se centra en la API pública.")]),
  digestGroup("arc-block-catch-up-shipped", "Publicado", [digestItem("arc-block-catch-up-s1", "L", "$arc.code.type", "Exportar a CSV ya está en producción para todos los planes.")]),
  digestGroup("arc-block-catch-up-fyi", "Para tu información", [digestItem("arc-block-catch-up-f1", "S", "$arc.code.keyword", "Marta se incorpora el lunes al equipo de soporte.")]),
  line("arc-block-catch-up-foot", "$arc.space.2", [small("arc-block-catch-up-foot-text", "5 elementos · hace 1 min", { width: "fill" }), button("arc-block-catch-up-read", "arc-button-ghost", "Marcar todo como leído", { height: 36 })], { width: "fill" }),
]);

const template = (id: string, letter: string, color: string, name: string, desc: string, runs: string): JavNode =>
  col(id, 8, [
    siteMark(`${id}-mark`, letter, color, 28),
    medium(`${id}-name`, name, { width: "fill" }),
    small(`${id}-desc`, desc, { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary", width: "fill", maxLines: 2 }),
    line(`${id}-foot`, 8, [small(`${id}-runs`, runs, { width: "fill" }), button(`${id}-install`, "arc-button-secondary", "Instalar", { height: 32 })], { width: "fill", padding: [6, 0, 0, 0] }),
  ], { name, width: "fill", padding: "$arc.space.4", ...card(20) });

const agentGallery = block("arc-block-agent-gallery", "Arc/Block/AgentGallery", 640, [
  head("arc-block-agent-gallery-head", "Agentes", "Plantillas listas para tu espacio", [segmented("arc-block-agent-gallery-team", "Ventas", "Soporte", "Ingeniería")]),
  use("arc-block-agent-gallery-search", "arc-search", { "arc-search-value": { text: "Busca por agente o app" } }, { width: "fill" }),
  line("arc-block-agent-gallery-row-1", "$arc.space.3", [
    template("arc-block-agent-gallery-t1", "Z", "$arc.code.string", "Triaje de tickets", "Clasifica y asigna cada ticket de Zendesk al equipo correcto.", "1,2k equipos"),
    template("arc-block-agent-gallery-t2", "I", "$arc.code.type", "Respuestas con fuentes", "Contesta en Intercom citando tu centro de ayuda.", "860 equipos"),
  ], { width: "fill" }),
  line("arc-block-agent-gallery-row-2", "$arc.space.3", [
    template("arc-block-agent-gallery-t3", "S", "$arc.code.keyword", "Resumen de incidencias", "Agrupa avisos de Slack y abre un informe por incidente.", "540 equipos"),
    template("arc-block-agent-gallery-t4", "G", "$arc.code.function", "Seguimiento de reembolsos", "Lee Gmail, comprueba Stripe y prepara la respuesta.", "410 equipos"),
  ], { width: "fill" }),
]);

const tourStep = (id: string, n: string, text: string, on = false): JavNode =>
  line(id, 6, [small(`${id}-n`, n, { color: on ? "$arc.accent-foreground" : "$arc.text-muted", fontWeight: "$arc.text.weight.medium" }), small(`${id}-text`, text, { color: on ? "$arc.accent-foreground" : "$arc.text-secondary", fontWeight: "$arc.text.weight.medium" })], { name: text, height: 30, padding: [0, 12], radius: 999, ...(on ? { fill: "$arc.accent" } : { stroke: { color: "$arc.border", width: 1 } }) });
const benefit = (id: string, glyph: string, text: string) => line(id, 10, [icon(`${id}-icon`, glyph, 16, "$arc.accent"), t(`${id}-text`, text, { width: "fill", color: "$arc.text-secondary" })], { name: text, width: "fill" });

const aiFeatureLaunch = block("arc-block-ai-feature-launch", "Arc/Block/AiFeatureLaunch", 520, [
  col("arc-block-ai-feature-launch-demo", 8, [
    bar("arc-block-ai-feature-launch-demo-l1", 260, 8, "$arc.border-strong", 4),
    line("arc-block-ai-feature-launch-demo-rewrite", 6, [icon("arc-block-ai-feature-launch-demo-icon", "sparkles", 13, "$arc.accent-strong"), small("arc-block-ai-feature-launch-demo-text", "Te confirmamos la entrega para el jueves.", { color: "$arc.foreground" })], { padding: [4, 8], radius: 8, fill: "$arc.accent-subtle" }),
    bar("arc-block-ai-feature-launch-demo-l2", 200, 8, "$arc.border", 4),
    chip("arc-block-ai-feature-launch-demo-chip", "Reescribir · más claro", "outline", "wand-sparkles"),
  ], { width: "fill", height: 150, justify: "center", padding: "$arc.space.6", radius: 20, fill: { type: "linear", angle: 135, stops: ["$arc.gradient-soft-from", "$arc.gradient-soft-to"] } as unknown as string }),
  col("arc-block-ai-feature-launch-copy", 8, [
    chip("arc-block-ai-feature-launch-new", "Nuevo", "accent"),
    heading("arc-block-ai-feature-launch-title", "Atlas IA ya está en tu espacio"),
    t("arc-block-ai-feature-launch-desc", "Escribe mejor, ponte al día de los hilos y pregunta lo que necesites sin salir de Atlas.", { color: "$arc.text-secondary", width: "fill" }),
  ], { width: "fill" }),
  line("arc-block-ai-feature-launch-tour", 6, [tourStep("arc-block-ai-feature-launch-t1", "1", "Reescribir", true), tourStep("arc-block-ai-feature-launch-t2", "2", "Resumir hilos"), tourStep("arc-block-ai-feature-launch-t3", "3", "Preguntar a tu espacio")], { width: "fill", wrap: true }),
  col("arc-block-ai-feature-launch-benefits", 8, [
    benefit("arc-block-ai-feature-launch-b1", "shield-check", "Tus datos no se usan para entrenar modelos."),
    benefit("arc-block-ai-feature-launch-b2", "users", "Respeta los permisos de cada documento."),
  ], { width: "fill" }),
  line("arc-block-ai-feature-launch-admin", "$arc.space.2", [use("arc-block-ai-feature-launch-switch", "arc-switch-off", { "arc-switch-off-label": { text: "Activar para mi espacio" } }), small("arc-block-ai-feature-launch-admin-note", "Solo administradores", { width: "fill", textAlign: "right" })], { width: "fill", padding: ["$arc.space.3", 0, 0, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
  line("arc-block-ai-feature-launch-actions", "$arc.space.2", [button("arc-block-ai-feature-launch-try", "arc-button", "Probar ahora", { width: "fill" }), button("arc-block-ai-feature-launch-more", "arc-button-secondary", "Más información", { width: "fill" })], { width: "fill" }),
]);

// Disponibilidad de lunes a viernes, 9:00-13:00 (30 px por hora y día); [inicio, fin] en horas desde las 9.
const PEOPLE: [string, [number, number][]][] = [["Tú", [[0, 1.5], [6, 7]]], ["Maya", [[2, 3.5], [8.5, 10]]], ["Leo", [[0.5, 1], [5, 6.5]]]];
const SLOT_X = 100 + 4.5 * 24;
const slot = (id: string, n: string, when: string, note: string, tone: "success" | "warning", on = false): JavNode =>
  line(id, 10, [small(`${id}-n`, n, { width: 10 }), medium(`${id}-when`, when, { width: "fill" }), chip(`${id}-note`, note, tone, tone === "success" ? "check" : "triangle-alert")], { name: when, width: "fill", height: 42, padding: [0, 12], radius: 14, ...(on ? { fill: "$arc.accent-tint", stroke: { color: "$arc.accent-tint-border", width: 1 } } : { stroke: { color: "$arc.border", width: 1 } }) });

const smartScheduler = block("arc-block-smart-scheduler", "Arc/Block/SmartScheduler", 600, [
  line("arc-block-smart-scheduler-ask", 6, [icon("arc-block-smart-scheduler-ask-icon", "sparkles", 15, "$arc.accent"), chip("arc-block-smart-scheduler-c1", "30 min", "accent", "clock"), chip("arc-block-smart-scheduler-c2", "Maya", "accent", "user"), chip("arc-block-smart-scheduler-c3", "Leo", "accent", "user"), chip("arc-block-smart-scheduler-c4", "Próxima semana", "accent", "calendar"), chip("arc-block-smart-scheduler-c5", "Mañanas", "accent", "sun")], { width: "fill", wrap: true, padding: [10, 12], radius: "$arc.radius.control", stroke: { color: "$arc.border-strong", width: 1 } }),
  stage("arc-block-smart-scheduler-strip", 552, 96, [
    { id: "arc-block-smart-scheduler-pick", type: "frame", name: "Hueco elegido", x: SLOT_X, y: 0, width: 12, height: 96, radius: 4, fill: "$arc.accent-subtle", stroke: { color: "$arc.accent", width: 1 } },
    ...PEOPLE.flatMap(([name, busy], r) => [
      at(small(`arc-block-smart-scheduler-p${r}`, name, { color: "$arc.text-secondary" }), 0, 8 + r * 30),
      at(bar(`arc-block-smart-scheduler-p${r}-lane`, 452, 14, "$arc.success-subtle", 4), 100, 10 + r * 30),
      ...busy.map(([a, b], k) => at(bar(`arc-block-smart-scheduler-p${r}-busy-${k}`, (b - a) * 24, 14, "$arc.meter-3", 4), 100 + a * 24, 10 + r * 30)),
    ]),
  ]),
  col("arc-block-smart-scheduler-slots", 6, [
    slot("arc-block-smart-scheduler-s1", "1", "Martes 4 nov · 10:30-11:00", "Todos libres", "success", true),
    slot("arc-block-smart-scheduler-s2", "2", "Jueves 6 nov · 9:30-10:00", "Todos libres", "success"),
    slot("arc-block-smart-scheduler-s3", "3", "Lunes 3 nov · 11:00-11:30", "Leo: choca con «Ventas»", "warning"),
  ], { width: "fill" }),
  line("arc-block-smart-scheduler-invite", "$arc.space.3", [icon("arc-block-smart-scheduler-invite-icon", "video", 16, "$arc.text-secondary"), col("arc-block-smart-scheduler-invite-copy", 0, [medium("arc-block-smart-scheduler-invite-title", "Sincro con Maya y Leo"), small("arc-block-smart-scheduler-invite-meta", "Mar 4 nov, 10:30 · Google Meet · Google Calendar y Outlook")], { width: "fill" }), button("arc-block-smart-scheduler-send", "arc-button-sm", "Enviar invitación")], { width: "fill", padding: ["$arc.space.4", 0, 0, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
]);

// Tareas con su tramo en un calendario de 10 días hábiles hasta el 15 de noviembre (14 px por día).
const TASKS: [string, string, string, number, number][] = [
  ["Definir planes y precios", "1 d", "JV", 0, 1],
  ["Diseñar la página", "2 d", "AM", 1, 2],
  ["Maquetar en Next.js", "3 d", "LC", 3, 3],
  ["Conectar con Stripe", "2 d", "RS", 4, 2],
  ["QA y textos legales", "1 d", "AM", 7, 1],
];
const taskBreakdown = block("arc-block-task-breakdown", "Arc/Block/TaskBreakdown", 640, [
  line("arc-block-task-breakdown-goal", 8, [icon("arc-block-task-breakdown-goal-icon", "target", 16, "$arc.accent"), t("arc-block-task-breakdown-goal-text", "Lanzar la nueva página de precios antes del 15 de noviembre", { width: "fill" }), icon("arc-block-task-breakdown-regen", "refresh-cw", 15)], { width: "fill", height: 44, padding: [0, 14], radius: "$arc.radius.control", stroke: { color: "$arc.border-strong", width: 1 } }),
  col("arc-block-task-breakdown-tasks", 0, TASKS.map(([name, est, who, start, days], i) =>
    line(`arc-block-task-breakdown-t${i}`, "$arc.space.3", [
      t(`arc-block-task-breakdown-t${i}-name`, name, { width: "fill" }),
      mono(`arc-block-task-breakdown-t${i}-est`, est, { color: "$arc.text-secondary", width: 28 }),
      use(`arc-block-task-breakdown-t${i}-who`, "arc-avatar-sm", { "arc-avatar-sm-initials": { text: who } }, { width: 24, height: 24 }),
      stage(`arc-block-task-breakdown-t${i}-lane`, 140, 14, [at(bar(`arc-block-task-breakdown-t${i}-bar`, days * 14 - 2, 14, i === 2 ? "$arc.accent" : "$arc.meter-2", 4), start * 14, 0)], { fill: "$arc.track", radius: 4, stroke: { color: "$arc.success", width: 2, sides: ["right"] } }),
    ], { name, width: "fill", height: 44, stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
  ), { width: "fill" }),
  line("arc-block-task-breakdown-foot", "$arc.space.2", [chip("arc-block-task-breakdown-ok", "Llega a tiempo · 2 días de margen", "success", "check", 28), line("arc-block-task-breakdown-sp", 0, [], { width: "fill" }), button("arc-block-task-breakdown-jira", "arc-button-secondary", "Enviar a Jira"), button("arc-block-task-breakdown-linear", "arc-button", "Enviar a Linear")], { width: "fill" }),
]);

// Momentos sobre la duración de la llamada (32 min → 520 px).
const MOMENTS: [string, number, string, string][] = [["Precio", 0.4, "$arc.warning", "dollar-sign"], ["Competidor", 0.58, "$arc.danger", "swords"], ["Objeción", 0.79, "$arc.series-2", "message-circle-warning"]];
const step = (id: string, ref: string, text: string, note: string): JavNode =>
  use(id, ref, { [`${ref}-label`]: { text }, [`${ref}-description`]: { text: note } });

const callInsights = block("arc-block-call-insights", "Arc/Block/CallInsights", 600, [
  head("arc-block-call-insights-head", "Llamada con Hostelería Ruiz", "Ayer · 32 min · Ana Martín y Pablo Ruiz", [chip("arc-block-call-insights-risk", "Riesgo medio", "warning", "gauge", 28)]),
  col("arc-block-call-insights-talk", 6, [
    line("arc-block-call-insights-talk-head", 0, [label("arc-block-call-insights-talk-label", "Tiempo de palabra"), line("arc-block-call-insights-talk-sp", 0, [], { width: "fill" }), small("arc-block-call-insights-talk-split", "Tú 38 % · Cliente 62 %")], { width: "fill" }),
    line("arc-block-call-insights-talk-bar", 2, [bar("arc-block-call-insights-talk-you", 210, 8, "$arc.accent", 4), bar("arc-block-call-insights-talk-them", "fill", 8, "$arc.meter-3", 4)], { width: "fill" }),
  ], { width: "fill" }),
  col("arc-block-call-insights-moments", 8, [
    stage("arc-block-call-insights-lane", 552, 20, [
      at(bar("arc-block-call-insights-track", 552, 4, "$arc.track"), 0, 8),
      ...MOMENTS.map(([name, pos, color], i) => at(dot(`arc-block-call-insights-m${i}`, 14, color, { stroke: { color: "$arc.surface", width: 2, align: "outside" } }), Math.round(pos * 552) - 7, 3)),
    ]),
    line("arc-block-call-insights-chips", 6, MOMENTS.map(([name, , , glyph], i) => chip(`arc-block-call-insights-c${i}`, name, i === 0 ? "warning" : "outline", glyph, 26))),
    col("arc-block-call-insights-quote", 4, [small("arc-block-call-insights-quote-meta", "12:48 · Pablo Ruiz · Precio"), t("arc-block-call-insights-quote-text", "«Nos encaja, pero 420 € al mes se nos va del presupuesto de este trimestre.»", { width: "fill", fontStyle: "italic" })], { width: "fill", padding: 12, radius: 12, fill: "$arc.warning-subtle" }),
  ], { width: "fill" }),
  line("arc-block-call-insights-summary", 8, [icon("arc-block-call-insights-summary-icon", "sparkles", 15, "$arc.accent"), para("arc-block-call-insights-summary-text", "Interesados en el plan Equipo para 3 locales. Comparan con Lightspeed y piden empezar en enero.")], { width: "fill", align: "start" }),
  col("arc-block-call-insights-steps", 0, [
    label("arc-block-call-insights-steps-label", "Próximos pasos"),
    step("arc-block-call-insights-s1", "arc-checkbox", "Enviar propuesta con precio por local", "Ana · hoy"),
    step("arc-block-call-insights-s2", "arc-checkbox-off", "Preparar comparativa con Lightspeed", "Ana · jueves"),
    step("arc-block-call-insights-s3", "arc-checkbox-off", "Reunión con su gerente en enero", "Pablo · por confirmar"),
  ], { width: "fill" }),
]);

export const ARC_AI2_BLOCKS_B = { catchUp, agentGallery, aiFeatureLaunch, smartScheduler, taskBreakdown, callInsights };
