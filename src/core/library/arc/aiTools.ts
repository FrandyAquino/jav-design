import type { JavNode } from "../../model/types.ts";
import { col, icon, line, medium, SHADOW_RESTING, small, t } from "./parts.ts";

/**
 * Widgets de IA de Arc (Pro), en reposo: Tool Call, Reasoning Block, Agent Plan, Agent Status, Source Cards,
 * Code Suggestion y Response Feedback. Dibujados a partir de su descripción, sin su código.
 */

const card = (radius: number | string = 16): Partial<JavNode> => ({ radius, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } });
const mono = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { fontFamily: "$arc.font.mono", fontSize: 12, letterSpacing: 0, ...extra });

/** Marca redonda con una letra (sitio, proveedor o herramienta). */
export const siteMark = (id: string, letter: string, color: string, size = 20): JavNode => ({
  id,
  type: "frame",
  name: "Marca",
  width: size,
  height: size,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: 999,
  fill: color,
  children: [t(`${id}-letter`, letter, { fontSize: Math.round(size * 0.5), fontWeight: "$arc.text.weight.medium", letterSpacing: 0, lineHeight: 1, color: "$arc.background" })],
});

const toolMark = (id: string, glyph: string): JavNode => ({ id, type: "frame", name: "Herramienta", width: 28, height: 28, layout: "horizontal", align: "center", justify: "center", radius: 9, fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 }, children: [icon(`${id}-icon`, glyph, 15, "$arc.foreground")] });

const toolCall = line(
  "arc-tool-call",
  10,
  [
    toolMark("arc-tool-call-mark", "globe"),
    line("arc-tool-call-text", 6, [medium("arc-tool-call-verb", "Buscó en la web"), t("arc-tool-call-query", "«precios de Arc Pro 2026»", { color: "$arc.text-muted" })], { width: "fill" }),
    line("arc-tool-call-state", 4, [icon("arc-tool-call-state-icon", "check", 14, "$arc.success"), small("arc-tool-call-state-text", "1,2 s")]),
    icon("arc-tool-call-chevron", "chevron-down", 16),
  ],
  { name: "Arc/ToolCall", reusable: true, width: 440, padding: [8, 12, 8, 8], ...card(14) },
);

const reasoningBlock = col(
  "arc-reasoning",
  "$arc.space.3",
  [
    line("arc-reasoning-head", 8, [icon("arc-reasoning-icon", "brain", 16, "$arc.text-secondary"), medium("arc-reasoning-label", "Pensó durante 7 s", { color: "$arc.text-secondary" }), icon("arc-reasoning-chevron", "chevron-up", 14)]),
    col("arc-reasoning-steps", "$arc.space.3", [
      col("arc-reasoning-step-1", 2, [medium("arc-reasoning-step-1-title", "Entender la pregunta", { fontSize: "$arc.text.size.xs", letterSpacing: 0 }), t("arc-reasoning-step-1-text", "Quiere comparar el plan Pro con el de Equipo para seis personas.", { color: "$arc.text-muted", width: "fill" })], { width: "fill" }),
      col("arc-reasoning-step-2", 2, [medium("arc-reasoning-step-2-title", "Calcular el coste", { fontSize: "$arc.text.size.xs", letterSpacing: 0 }), t("arc-reasoning-step-2-text", "6 × 12 € = 72 € al mes frente a 39 € fijos del plan Equipo.", { color: "$arc.text-muted", width: "fill" })], { width: "fill" }),
    ], { width: "fill", padding: [0, 0, 0, 14], stroke: { color: "$arc.border", width: 1, sides: ["left"] } }),
  ],
  { name: "Arc/ReasoningBlock", reusable: true, width: 440 },
);

type StepState = "done" | "running" | "todo";
const planStep = (id: string, text: string, state: StepState): JavNode =>
  line(id, 10, [
    {
      id: `${id}-mark`,
      type: "frame",
      name: "Estado",
      width: 18,
      height: 18,
      layout: "horizontal",
      align: "center",
      justify: "center",
      radius: 999,
      ...(state === "done" ? { fill: "$arc.accent" } : { stroke: { color: state === "running" ? "$arc.accent" : "$arc.border-strong", width: 1.5 } }),
      children: state === "done" ? [icon(`${id}-check`, "check", 12, "$arc.accent-foreground")] : state === "running" ? [{ id: `${id}-dot`, type: "ellipse", name: "Punto", width: 6, height: 6, fill: "$arc.accent" }] : [],
    },
    t(`${id}-text`, text, { width: "fill", color: state === "todo" ? "$arc.text-muted" : "$arc.foreground", ...(state === "done" ? { textDecoration: "line-through" } : {}), ...(state === "running" ? { fontWeight: "$arc.text.weight.medium" } : {}) }),
  ], { name: text, width: "fill", height: 32 });

const agentPlan = col(
  "arc-agent-plan",
  "$arc.space.2",
  [
    line("arc-agent-plan-head", "$arc.space.2", [medium("arc-agent-plan-title", "Plan", { width: "fill" }), small("arc-agent-plan-progress", "2 de 5", { fontSize: "$arc.text.size.sm" }), { id: "arc-agent-plan-badge", type: "instance", ref: "arc-badge-info", overrides: { "arc-badge-info-label": { text: "En curso" } } }], { width: "fill", padding: [0, 0, 6, 0] }),
    planStep("arc-agent-plan-1", "Leer la tabla de facturas actual", "done"),
    planStep("arc-agent-plan-2", "Añadir filtros por estado y plan", "done"),
    planStep("arc-agent-plan-3", "Conectar los filtros a la URL", "running"),
    planStep("arc-agent-plan-4", "Escribir pruebas", "todo"),
    planStep("arc-agent-plan-5", "Abrir la PR", "todo"),
  ],
  { name: "Arc/AgentPlan", reusable: true, width: 400, padding: "$arc.space.4", ...card("$arc.radius.panel") },
);

const agentStatus = line(
  "arc-agent-status",
  10,
  [
    { id: "arc-agent-status-ring", type: "frame", name: "Anillo", width: 28, height: 28, layout: "horizontal", align: "center", justify: "center", radius: 999, stroke: { color: "$arc.accent", width: 2 }, children: [siteMark("arc-agent-status-mark", "A", "$arc.foreground", 20)] },
    t("arc-agent-status-activity", "Leyendo src/billing/table.tsx", { maxLines: 1 }),
    mono("arc-agent-status-timer", "0:42", { color: "$arc.text-muted" }),
    icon("arc-agent-status-chevron", "chevron-down", 14),
  ],
  { name: "Arc/AgentStatus", reusable: true, height: 40, padding: [0, 14, 0, 6], radius: "$arc.radius.pill", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RESTING },
);

const source = (id: string, n: number, letter: string, color: string, domain: string, title: string): JavNode =>
  col(id, 8, [
    line(`${id}-head`, 6, [siteMark(`${id}-mark`, letter, color, 16), small(`${id}-domain`, domain, { width: "fill" }), small(`${id}-n`, String(n))], { width: "fill" }),
    medium(`${id}-title`, title, { fontSize: "$arc.text.size.xs", letterSpacing: 0, width: "fill", maxLines: 2 }),
  ], { name: domain, width: 150, height: 84, padding: 12, ...card() });

// El desborde se apila: favicons solapados con x en un marco sin layout.
const moreSources: JavNode = col(
  "arc-sources-more",
  6,
  [
    { id: "arc-sources-more-stack", type: "frame", name: "Pila", width: 44, height: 18, layout: "none", children: [["V", "$arc.code.type"], ["M", "$arc.code.string"], ["G", "$arc.code.function"]].map(([l, c], i) => ({ ...siteMark(`arc-sources-more-${i}`, l, c, 18), x: i * 13, y: 0, stroke: { color: "$arc.surface", width: 2, align: "outside" } as JavNode["stroke"] })) },
    small("arc-sources-more-text", "+4 fuentes"),
  ],
  { name: "Más fuentes", width: 96, height: 84, padding: 12, justify: "center", ...card() },
);

const sourceCards = line(
  "arc-sources",
  8,
  [
    source("arc-sources-1", 1, "U", "$arc.foreground", "uiarc.dev", "Precios: planes Gratis, Pro y Equipo"),
    source("arc-sources-2", 2, "D", "$arc.code.keyword", "docs.uiarc.dev", "Licencia Pro: uso personal y comercial"),
    moreSources,
  ],
  { name: "Arc/SourceCards", reusable: true },
);

type Diff = "ctx" | "del" | "add";
const DIFF_STYLE: Record<Diff, [string, string]> = { ctx: ["$arc.surface", " "], del: ["$arc.danger-subtle", "−"], add: ["$arc.success-subtle", "+"] };
const diffLine = (id: string, kind: Diff, code: string): JavNode => {
  const [fill, sign] = DIFF_STYLE[kind];
  return line(id, 10, [mono(`${id}-sign`, sign, { color: kind === "del" ? "$arc.danger" : kind === "add" ? "$arc.success" : "$arc.text-muted", width: 10 }), mono(`${id}-code`, code, { width: "fill" })], { name: "Línea", width: "fill", height: 24, padding: [0, 14], fill });
};

const codeSuggestion = col(
  "arc-code-suggestion",
  0,
  [
    line("arc-code-suggestion-head", "$arc.space.2", [
      icon("arc-code-suggestion-icon", "sparkles", 15, "$arc.accent"),
      medium("arc-code-suggestion-file", "table.tsx", { width: "fill" }),
      { id: "arc-code-suggestion-reject", type: "instance", ref: "arc-button-ghost", overrides: { "arc-button-ghost-label": { text: "Rechazar" } } },
      { id: "arc-code-suggestion-accept", type: "instance", ref: "arc-button-sm", overrides: { "arc-button-sm-label": { text: "Aceptar todo ⌘↵" } } },
    ], { width: "fill", padding: [6, 6, 6, 14], stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } }),
    col("arc-code-suggestion-hunk", 0, [
      diffLine("arc-code-suggestion-l1", "ctx", "const rows = useInvoices();"),
      diffLine("arc-code-suggestion-l2", "del", "const [status, setStatus] = useState(\"all\");"),
      diffLine("arc-code-suggestion-l3", "add", "const [status, setStatus] = useQueryState(\"status\");"),
      diffLine("arc-code-suggestion-l4", "add", "const [plan, setPlan] = useQueryState(\"plan\");"),
      diffLine("arc-code-suggestion-l5", "ctx", "return <Table rows={filter(rows, status, plan)} />;"),
    ], { width: "fill", padding: [8, 0] }),
    line("arc-code-suggestion-hunk-actions", 12, [small("arc-code-suggestion-hunk-info", "Cambio 1 de 2", { width: "fill" }), medium("arc-code-suggestion-hunk-reject", "Rechazar", { fontSize: "$arc.text.size.xs", color: "$arc.text-secondary" }), medium("arc-code-suggestion-hunk-accept", "Aceptar", { fontSize: "$arc.text.size.xs", color: "$arc.accent-strong" })], { width: "fill", padding: [8, 14], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
  ],
  { name: "Arc/CodeSuggestion", reusable: true, width: 480, clip: true, ...card("$arc.radius.panel") },
);

const iconButton = (id: string, glyph: string, active = false): JavNode => ({ id, type: "frame", name: glyph, width: 32, height: 32, layout: "horizontal", align: "center", justify: "center", radius: 10, ...(active ? { fill: "$arc.surface-muted" } : {}), children: [icon(`${id}-icon`, glyph, 16, active ? "$arc.foreground" : "$arc.text-secondary")] });
const reason = (id: string, text: string, on = false): JavNode =>
  line(id, 0, [t(`${id}-text`, text, { color: on ? "$arc.foreground" : "$arc.text-secondary" })], { name: text, height: 30, padding: [0, 12], radius: 999, ...(on ? { fill: "$arc.accent-tint", stroke: { color: "$arc.accent-tint-border", width: 1 } } : { stroke: { color: "$arc.border", width: 1 } }) });

const responseFeedback = col(
  "arc-response-feedback",
  "$arc.space.2",
  [
    line("arc-response-feedback-row", 2, [iconButton("arc-response-feedback-copy", "copy"), iconButton("arc-response-feedback-up", "thumbs-up"), iconButton("arc-response-feedback-down", "thumbs-down", true), iconButton("arc-response-feedback-retry", "refresh-cw")]),
    col("arc-response-feedback-panel", "$arc.space.3", [
      medium("arc-response-feedback-question", "¿Qué falló?"),
      line("arc-response-feedback-reasons", 6, [reason("arc-response-feedback-r1", "Inexacta", true), reason("arc-response-feedback-r2", "Incompleta"), reason("arc-response-feedback-r3", "No siguió lo que pedí"), reason("arc-response-feedback-r4", "Otra")], { width: "fill", wrap: true }),
      line("arc-response-feedback-note", "$arc.space.2", [t("arc-response-feedback-note-text", "Añade un comentario (opcional)", { color: "$arc.text-muted", width: "fill" }), { id: "arc-response-feedback-send", type: "instance", ref: "arc-button-sm", overrides: { "arc-button-sm-label": { text: "Enviar" } } }], { width: "fill", padding: [4, 4, 4, 12], radius: "$arc.radius.control", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } }),
    ], { width: "fill", padding: "$arc.space.4", ...card("$arc.radius.panel") }),
  ],
  { name: "Arc/ResponseFeedback", reusable: true, width: 420 },
);

export const ARC_AI_TOOLS = { toolCall, reasoningBlock, agentPlan, agentStatus, sourceCards, codeSuggestion, responseFeedback };
