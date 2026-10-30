import type { JavNode } from "../../model/types.ts";
import { icon, SHADOW_RESTING, t } from "./parts.ts";

/**
 * Data de Arc: Pagination, Avatar Group, Card, Metric Card, Empty State, Timeline, Comment Thread,
 * Code Block, Sortable Data Table, Tree View y Filter Toolbar.
 */

const small = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { fontSize: "$arc.text.size.xs", letterSpacing: 0, color: "$arc.text-muted", ...extra });
const medium = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { fontWeight: "$arc.text.weight.medium", ...extra });
const col = (id: string, gap: number | string, children: JavNode[], extra: Partial<JavNode> = {}): JavNode => ({ id, type: "frame", layout: "vertical", gap, children, ...extra });
const line = (id: string, gap: number | string, children: JavNode[], extra: Partial<JavNode> = {}): JavNode => ({ id, type: "frame", layout: "horizontal", align: "center", gap, children, ...extra });

const pageButton = (id: string, content: string, current = false): JavNode => ({
  id,
  type: "frame",
  name: current ? "Página actual" : "Página",
  width: 36,
  height: 36,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: "$arc.radius.control",
  ...(current ? { fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RESTING } : {}),
  children: [
    content.startsWith("chevron")
      ? icon(`${id}-icon`, content, 16, "$arc.text-secondary")
      : t(`${id}-label`, content, current ? { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" } : { color: "$arc.text-secondary" }),
  ],
});

const pagination: JavNode = {
  id: "arc-pagination",
  type: "frame",
  name: "Arc/Pagination",
  reusable: true,
  layout: "horizontal",
  align: "center",
  gap: "$arc.space.1",
  children: [
    pageButton("arc-pagination-prev", "chevron-left"),
    pageButton("arc-pagination-1", "1"),
    pageButton("arc-pagination-2", "2", true),
    pageButton("arc-pagination-3", "3"),
    pageButton("arc-pagination-gap", "…"),
    pageButton("arc-pagination-10", "10"),
    pageButton("arc-pagination-next", "chevron-right"),
  ],
};

// Solapadas 6px como en Arc: `gap` negativo no existe en CSS, así que el grupo coloca cada avatar con x.
const AVATAR_STEP = 28;
const groupAvatar = (id: string, i: number, text: string, more = false): JavNode => ({
  id,
  type: "frame",
  name: more ? "Más" : `Avatar ${text}`,
  x: i * AVATAR_STEP,
  y: 0,
  width: 36,
  height: 36,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: "$arc.radius.pill",
  fill: "$arc.surface-muted",
  stroke: [
    { color: "$arc.surface", width: 2 },
    { color: "$arc.border", width: 1, align: "outside" },
  ] as unknown as JavNode["stroke"],
  children: [t(`${id}-text`, text, { fontSize: "$arc.text.size.xs", fontWeight: "$arc.text.weight.medium", letterSpacing: 0, color: more ? "$arc.text-secondary" : "$arc.foreground" })],
});

const avatarGroup: JavNode = {
  id: "arc-avatar-group",
  type: "frame",
  name: "Arc/AvatarGroup",
  reusable: true,
  width: 4 * AVATAR_STEP + 36,
  height: 36,
  layout: "none",
  children: [groupAvatar("arc-avatar-group-1", 0, "JV"), groupAvatar("arc-avatar-group-2", 1, "AM"), groupAvatar("arc-avatar-group-3", 2, "LC"), groupAvatar("arc-avatar-group-4", 3, "RS"), groupAvatar("arc-avatar-group-more", 4, "+5", true)],
};

const card: JavNode = {
  id: "arc-card",
  type: "frame",
  name: "Arc/Card",
  reusable: true,
  width: 320,
  layout: "vertical",
  radius: "$arc.radius.panel",
  fill: "$arc.surface",
  stroke: { color: "$arc.border", width: 1 },
  clip: true,
  children: [
    { id: "arc-card-media", type: "frame", name: "Media", width: "fill", height: 140, layout: "horizontal", align: "center", justify: "center", fill: "$arc.surface-muted", children: [icon("arc-card-media-icon", "image", 24)] },
    col("arc-card-content", 0, [
      t("arc-card-title", "Guía de componentes", { fontSize: "$arc.text.size.lg", fontWeight: "$arc.text.weight.medium", lineHeight: 1.3, width: "fill" }),
      t("arc-card-description", "Todo lo que necesitas para maquetar una app en una tarde.", { color: "$arc.text-secondary", width: "fill" }),
      line("arc-card-footer", "$arc.space.3", [
        line("arc-card-byline", "$arc.space.3", [
          { id: "arc-card-avatar", type: "frame", name: "Avatar", width: 32, height: 32, layout: "horizontal", align: "center", justify: "center", radius: "$arc.radius.pill", fill: "$arc.surface-muted", children: [small("arc-card-avatar-text", "JV", { fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" })] },
          col("arc-card-byline-text", 0, [small("arc-card-meta", "Jav Studio", { fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" }), small("arc-card-status", "Hace 2 días")]),
        ], { width: "fill" }),
        icon("arc-card-action", "arrow-up-right", 16, "$arc.text-secondary"),
      ], { width: "fill", padding: ["$arc.space.3", 0, 0, 0] }),
    ], { width: "fill", gap: "$arc.space.2", padding: "$arc.space.5" }),
  ],
};

const metricCard: JavNode = {
  id: "arc-metric-card",
  type: "frame",
  name: "Arc/MetricCard",
  reusable: true,
  width: 280,
  layout: "vertical",
  padding: "$arc.space.6",
  radius: "$arc.radius.surface",
  fill: "$arc.surface",
  stroke: { color: "$arc.border", width: 1 },
  shadow: SHADOW_RESTING,
  children: [
    line("arc-metric-card-top", "$arc.space.3", [
      t("arc-metric-card-label", "Ingresos", { color: "$arc.text-secondary", width: "fill" }),
      { id: "arc-metric-card-trend", type: "frame", name: "Tendencia", layout: "horizontal", padding: [3, 8], radius: "$arc.radius.pill", fill: "$arc.success-subtle", children: [t("arc-metric-card-trend-text", "+12,4 %", { color: "$arc.success" })] },
    ], { width: "fill", padding: [0, 0, "$arc.space.8", 0] }),
    t("arc-metric-card-value", "48.290 €", { fontFamily: "$arc.font.display", fontSize: "$arc.text.size.3xl", fontWeight: "$arc.text.weight.medium", letterSpacing: "$arc.text.tracking.display", lineHeight: "$arc.text.leading.display" }),
    t("arc-metric-card-note", "Frente a 42.960 € el mes pasado.", { color: "$arc.text-muted", width: "fill" }),
  ],
};

const emptyState: JavNode = {
  id: "arc-empty-state",
  type: "frame",
  name: "Arc/EmptyState",
  reusable: true,
  width: 360,
  layout: "vertical",
  align: "center",
  gap: "$arc.space.2",
  padding: ["$arc.space.10", "$arc.space.5"],
  children: [
    { id: "arc-empty-state-glyph", type: "frame", name: "Glifo", width: 48, height: 48, layout: "horizontal", align: "center", justify: "center", radius: 14, fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 }, children: [icon("arc-empty-state-icon", "inbox", 22, "$arc.text-secondary")] },
    t("arc-empty-state-title", "Aún no hay proyectos", { fontSize: "$arc.text.size.base", fontWeight: "$arc.text.weight.medium" }),
    t("arc-empty-state-text", "Crea el primero o importa uno desde Figma.", { color: "$arc.text-secondary", width: 288, textAlign: "center" }),
    line("arc-empty-state-actions", "$arc.space.3", [
      { id: "arc-empty-state-import", type: "instance", ref: "arc-button-secondary", overrides: { "arc-button-secondary-label": { text: "Importar" } } },
      { id: "arc-empty-state-create", type: "instance", ref: "arc-button", overrides: { "arc-button-label": { text: "Nuevo proyecto" } } },
    ], { padding: ["$arc.space.3", 0, 0, 0] }),
  ],
};

type Tone = "neutral" | "success" | "danger";
const MARKER: Record<Tone, { fill: string; ink: string }> = {
  neutral: { fill: "$arc.surface", ink: "$arc.text-secondary" },
  success: { fill: "$arc.success-subtle", ink: "$arc.success" },
  danger: { fill: "$arc.danger-subtle", ink: "$arc.danger" },
};

function timelineItem(id: string, glyph: string, tone: Tone, title: string, time: string, last = false): JavNode {
  return line(id, "$arc.space.2", [
    col(`${id}-rail`, 4, [
      { id: `${id}-marker`, type: "frame", name: "Marcador", width: 28, height: 28, layout: "horizontal", align: "center", justify: "center", radius: "$arc.radius.pill", fill: MARKER[tone].fill, stroke: { color: "$arc.border", width: 1 }, children: [icon(`${id}-icon`, glyph, 14, MARKER[tone].ink)] },
      ...(last ? [] : [{ id: `${id}-segment`, type: "frame" as const, name: "Línea", width: 1, height: "fill" as const, fill: "$arc.border-strong" }]),
    ], { width: 28, height: "fill", align: "center", padding: [8, 0, last ? 0 : 4, 0] }),
    col(`${id}-copy`, 2, [medium(`${id}-title`, title, { width: "fill" }), small(`${id}-time`, time)], { width: "fill", padding: [12, 0, last ? 0 : 20, 0] }),
  ], { width: "fill", align: "start", name: title });
}

const timeline: JavNode = {
  id: "arc-timeline",
  type: "frame",
  name: "Arc/Timeline",
  reusable: true,
  width: 360,
  layout: "vertical",
  children: [
    line("arc-timeline-day", "$arc.space.3", [medium("arc-timeline-day-label", "Hoy", { width: "fill" }), small("arc-timeline-day-count", "3 eventos")], { width: "fill", padding: ["$arc.space.2", 0] }),
    timelineItem("arc-timeline-deploy", "rocket", "success", "Despliegue en producción", "10:42 · Lucía"),
    timelineItem("arc-timeline-review", "git-pull-request", "neutral", "Revisión aprobada", "09:15 · Andrés"),
    timelineItem("arc-timeline-fail", "x", "danger", "Pruebas fallidas en main", "08:03 · CI", true),
  ],
};

function comment(id: string, initials: string, name: string, time: string, text: string): JavNode {
  return line(id, 10, [
    { id: `${id}-avatar`, type: "frame", name: "Avatar", width: 28, height: 28, layout: "horizontal", align: "center", justify: "center", radius: 999, fill: "$arc.surface-muted", children: [small(`${id}-initials`, initials, { fontWeight: "$arc.text.weight.medium", color: "$arc.text-secondary" })] },
    col(`${id}-body`, 2, [line(`${id}-head`, 6, [medium(`${id}-name`, name), small(`${id}-time`, time)]), t(`${id}-text`, text, { width: "fill" })], { width: "fill" }),
  ], { width: "fill", align: "start", padding: 10, name });
}

const commentThread: JavNode = {
  id: "arc-comment-thread",
  type: "frame",
  name: "Arc/CommentThread",
  reusable: true,
  width: 420,
  layout: "vertical",
  padding: [0, 0, 8, 0],
  radius: "$arc.radius.panel",
  fill: "$arc.surface",
  stroke: { color: "$arc.border", width: 1 },
  children: [
    line("arc-comment-thread-header", 12, [
      col("arc-comment-thread-heading", 0, [medium("arc-comment-thread-title", "Botón principal"), small("arc-comment-thread-subtitle", "3 comentarios")], { width: "fill" }),
      line("arc-comment-thread-resolve", 6, [icon("arc-comment-thread-resolve-icon", "check", 14, "$arc.success"), medium("arc-comment-thread-resolve-label", "Resolver")], { height: 32, padding: [0, 12, 0, 10], radius: "$arc.radius.pill", stroke: { color: "$arc.border", width: 1 } }),
    ], { width: "fill", padding: [12, 12, 8, 18] }),
    col("arc-comment-thread-list", 0, [
      comment("arc-comment-1", "LC", "Lucía", "hace 2 h", "¿Lo subimos a 48 px en móvil?"),
      col("arc-comment-replies", 0, [
        comment("arc-comment-2", "AM", "Andrés", "hace 1 h", "Sí, y con el radio de control."),
        comment("arc-comment-3", "JV", "Jav", "ahora", "Hecho en la versión 3."),
      ], { width: "fill", padding: [0, 0, 0, 12], stroke: { color: "$arc.border", width: 1, sides: ["left"] } }),
    ], { width: "fill", padding: [0, 8, 0, 32] }),
  ],
};

// Una línea de código: trozos [texto, color]; `null` es el color normal del texto.
type Span = [string, string | null];
const codeLine = (id: string, spans: Span[]): JavNode =>
  line(id, 0, spans.map(([text, color], i) => t(`${id}-${i}`, text, { fontFamily: "$arc.font.mono", fontSize: 13, lineHeight: 1.7, letterSpacing: 0, color: color ?? "$arc.foreground" })), { name: "Línea" });

const K = "$arc.code.keyword", S = "$arc.code.string", F = "$arc.code.function", P = "$arc.text-secondary", N = "$arc.code.number";

const codeBlock: JavNode = {
  id: "arc-code-block",
  type: "frame",
  name: "Arc/CodeBlock",
  reusable: true,
  width: 440,
  layout: "vertical",
  radius: "$arc.radius.panel",
  fill: "$arc.surface",
  stroke: { color: "$arc.border", width: 1 },
  clip: true,
  children: [
    line("arc-code-block-header", "$arc.space.3", [
      line("arc-code-block-file", "$arc.space.2", [icon("arc-code-block-file-icon", "file-code", 16), medium("arc-code-block-filename", "button.tsx"), t("arc-code-block-language", "· tsx", { fontFamily: "$arc.font.mono", fontSize: "$arc.text.size.xs", letterSpacing: 0, color: "$arc.text-muted" })], { width: "fill" }),
      { id: "arc-code-block-copy", type: "frame", name: "Copiar", width: 32, height: 32, layout: "horizontal", align: "center", justify: "center", radius: "$arc.radius.control", children: [icon("arc-code-block-copy-icon", "copy", 16, "$arc.text-secondary")] },
    ], { width: "fill", height: 52, padding: [0, 10, 0, 16], stroke: { color: "$arc.border-subtle", width: 1, sides: ["bottom"] } }),
    col("arc-code-block-code", 0, [
      codeLine("arc-code-1", [["import", K], [" { Button } ", null], ["from", K], [' "@/components/arc"', S], [";", P]]),
      codeLine("arc-code-2", [[" ", null]]),
      codeLine("arc-code-3", [["export function ", K], ["Save", F], ["() {", P]]),
      codeLine("arc-code-4", [["  return ", K], ["<Button size=", P], ['"lg"', S], [" tabIndex={", P], ["0", N], ["}>", P]]),
      codeLine("arc-code-5", [["    Guardar", null]]),
      codeLine("arc-code-6", [["  </Button>;", P]]),
      codeLine("arc-code-7", [["}", P]]),
    ], { width: "fill", padding: "$arc.space.5" }),
  ],
};

export const ARC_DATA = { pagination, avatarGroup, card, metricCard, emptyState, timeline, commentThread, codeBlock };
