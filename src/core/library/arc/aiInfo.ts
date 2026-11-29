import type { JavNode } from "../../model/types.ts";
import { siteMark } from "./aiTools.ts";
import { col, icon, line, medium, small, t } from "./parts.ts";

/**
 * Widgets de IA de Arc (Pro), en reposo: Model Card, Context Window, Generation Stats, Starter Prompts,
 * Agent Timeline, Provider Status y Ghost Text. Dibujados a partir de su descripción, sin su código.
 */

const card = (radius: number | string = "$arc.radius.panel"): Partial<JavNode> => ({ radius, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } });
const mono = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { fontFamily: "$arc.font.mono", fontSize: 12, letterSpacing: 0, ...extra });
const bar = (id: string, width: number, height: number, fill: string, radius = 999): JavNode => ({ id, type: "frame", name: "Barra", width, height, radius, fill });

const spec = (id: string, labelText: string, value: string): JavNode => col(id, 2, [small(`${id}-label`, labelText), medium(`${id}-value`, value)], { name: labelText, width: "fill" });
const bench = (id: string, labelText: string, score: number): JavNode =>
  line(id, "$arc.space.3", [t(`${id}-label`, labelText, { color: "$arc.text-secondary", width: 110 }), line(`${id}-track`, 0, [bar(`${id}-fill`, Math.round(score * 1.8), 6, "$arc.accent")], { width: "fill", height: 6, radius: 999, fill: "$arc.track", clip: true }), mono(`${id}-score`, `${score}`, { width: 28, textAlign: "right" })], { name: labelText, width: "fill" });

const modelCard = col(
  "arc-model-card",
  "$arc.space.5",
  [
    line("arc-model-card-head", "$arc.space.3", [siteMark("arc-model-card-mark", "C", "$arc.code.function", 32), col("arc-model-card-name", 0, [medium("arc-model-card-title", "Claude Opus", { fontSize: "$arc.text.size.base" }), small("arc-model-card-provider", "Anthropic · razonamiento")], { width: "fill" }), { id: "arc-model-card-compare", type: "instance", ref: "arc-button-ghost", overrides: { "arc-button-ghost-label": { text: "Comparar" } } }], { width: "fill" }),
    line("arc-model-card-specs", "$arc.space.4", [spec("arc-model-card-context", "Contexto", "1M tokens"), spec("arc-model-card-in", "Entrada", "5 $/M"), spec("arc-model-card-out", "Salida", "25 $/M")], { width: "fill", padding: ["$arc.space.4", 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top", "bottom"] } }),
    col("arc-model-card-bench", "$arc.space.3", [bench("arc-model-card-swe", "Código", 82), bench("arc-model-card-reason", "Razonamiento", 76), bench("arc-model-card-vision", "Visión", 64)], { width: "fill" }),
  ],
  { name: "Arc/ModelCard", reusable: true, width: 400, padding: "$arc.space.5", ...card() },
);

// Cuadrícula de 8 × 20 celdas, rellenas en orden: sistema, herramientas, archivos, mensajes y libre.
const SEGMENTS: [string, string, number][] = [
  ["Sistema", "$arc.text-secondary", 10],
  ["Herramientas", "$arc.meter-2", 18],
  ["Archivos", "$arc.meter-3", 34],
  ["Mensajes", "$arc.accent", 37],
];
const COLS = 20;
const ROWS = 8;
const cellColor = (i: number): string => {
  let n = i;
  for (const [, color, count] of SEGMENTS) {
    if (n < count) return color;
    n -= count;
  }
  return "$arc.track";
};

const contextWindow = col(
  "arc-context-window",
  "$arc.space.4",
  [
    line("arc-context-window-head", "$arc.space.3", [medium("arc-context-window-title", "Ventana de contexto", { width: "fill" }), t("arc-context-window-used", "62 % · 124k de 200k", { color: "$arc.text-secondary" })], { width: "fill" }),
    col(
      "arc-context-window-grid",
      3,
      Array.from({ length: ROWS }, (_, r) =>
        line(`arc-context-window-row-${r}`, 3, Array.from({ length: COLS }, (_, c) => bar(`arc-context-window-cell-${r}-${c}`, 14, 14, cellColor(r * COLS + c), 3)), {
          name: `Fila ${r + 1}`,
          // La fila 7 marca dónde empieza la compactación.
          ...(r === 6 ? { padding: [0, 0, 3, 0], stroke: { color: "$arc.warning", width: 1, sides: ["bottom"] } } : {}),
        }),
      ),
    ),
    line("arc-context-window-legend", "$arc.space.4", SEGMENTS.map(([name, color]) => line(`arc-context-window-key-${name}`, 6, [bar(`arc-context-window-key-${name}-swatch`, 8, 8, color, 2), small(`arc-context-window-key-${name}-text`, name, { color: "$arc.text-secondary" })])), { width: "fill", wrap: true }),
  ],
  { name: "Arc/ContextWindow", reusable: true, width: 400, padding: "$arc.space.5", ...card() },
);

const SPARK = [6, 9, 12, 10, 14, 16, 13, 15];
const genStat = (id: string, labelText: string, value: string, extra: JavNode[] = []): JavNode =>
  col(id, 2, [small(`${id}-label`, labelText), line(`${id}-row`, 6, [mono(`${id}-value`, value, { fontSize: 13, color: "$arc.foreground" }), ...extra])], { name: labelText, padding: [0, "$arc.space.4"], stroke: { color: "$arc.border-subtle", width: 1, sides: ["left"] } });

const generationStats = line(
  "arc-generation-stats",
  0,
  [
    line("arc-generation-stats-model", 8, [siteMark("arc-generation-stats-mark", "C", "$arc.code.function", 20), medium("arc-generation-stats-name", "Opus 5")], { padding: [0, "$arc.space.4", 0, 0] }),
    genStat("arc-generation-stats-ttft", "Primer token", "320 ms"),
    genStat("arc-generation-stats-speed", "Velocidad", "92 tok/s", [line("arc-generation-stats-spark", 2, SPARK.map((h, i) => bar(`arc-generation-stats-spark-${i}`, 3, h, "$arc.accent", 1)), { align: "end", height: 16 })]),
    genStat("arc-generation-stats-tokens", "Salida", "1.284"),
    genStat("arc-generation-stats-cost", "Coste", "0,021 $"),
  ],
  { name: "Arc/GenerationStats", reusable: true, padding: [12, 16], ...card(16) },
);

const starter = (id: string, glyph: string, title: string, text: string, app?: [string, string]): JavNode =>
  col(id, "$arc.space.2", [
    line(`${id}-head`, 8, [icon(`${id}-icon`, glyph, 16, "$arc.text-secondary"), { id: `${id}-spacer`, type: "frame", name: "Hueco", width: "fill", height: 1 }, ...(app ? [siteMark(`${id}-app`, app[0], app[1], 18)] : [])], { width: "fill" }),
    medium(`${id}-title`, title, { width: "fill" }),
    small(`${id}-text`, text, { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary", width: "fill", maxLines: 2 }),
  ], { name: title, width: "fill", height: 120, padding: "$arc.space.4", ...card("$arc.radius.control") });

const starterPrompts = col(
  "arc-starter-prompts",
  "$arc.space.5",
  [
    t("arc-starter-prompts-greeting", "¿En qué te ayudo hoy, Jav?", { fontFamily: "$arc.font.display", fontSize: "$arc.text.size.2xl", fontWeight: "$arc.text.weight.medium", letterSpacing: -0.84, lineHeight: "$arc.text.leading.display" }),
    line("arc-starter-prompts-tabs-row", "$arc.space.3", [
      { id: "arc-starter-prompts-tabs", type: "instance", ref: "arc-segmented", overrides: { "arc-segmented-day-label": { text: "Escribir" }, "arc-segmented-week-label": { text: "Programar" }, "arc-segmented-month-label": { text: "Analizar" } } },
      { id: "arc-starter-prompts-spacer", type: "frame", name: "Hueco", width: "fill", height: 1 },
      line("arc-starter-prompts-shuffle", 6, [icon("arc-starter-prompts-shuffle-icon", "shuffle", 14, "$arc.text-secondary"), t("arc-starter-prompts-shuffle-text", "Otras ideas", { color: "$arc.text-secondary" })]),
    ], { width: "fill" }),
    col("arc-starter-prompts-grid", "$arc.space.3", [
      line("arc-starter-prompts-row-1", "$arc.space.3", [starter("arc-starter-prompts-p1", "git-pull-request", "Revisa mi última PR", "Busca bugs y propón mejoras en jav/atlas.", ["G", "$arc.foreground"]), starter("arc-starter-prompts-p2", "bug", "Explica este error", "Pega el stack trace y te digo qué pasa.")], { width: "fill" }),
      line("arc-starter-prompts-row-2", "$arc.space.3", [starter("arc-starter-prompts-p3", "flask-conical", "Escribe pruebas", "Para el módulo de facturación, con casos límite."), starter("arc-starter-prompts-p4", "list-todo", "Convierte notas en tareas", "Lee el doc de Notion y crea issues en Linear.", ["L", "$arc.code.keyword"])], { width: "fill" }),
    ], { width: "fill" }),
  ],
  { name: "Arc/StarterPrompts", reusable: true, width: 560 },
);

// Tramos de cada agente sobre un eje de 0 a 100 s (4 px por segundo): [inicio, duración, tipo].
type Span = [number, number, "think" | "tool" | "wait"];
const SPAN_FILL = { think: "$arc.accent-subtle", tool: "$arc.accent", wait: "$arc.surface-muted" } as const;
const TIMELINE: [string, string, Span[]][] = [
  ["Orquestador", "O", [[0, 12, "think"], [12, 8, "tool"], [20, 52, "wait"], [72, 14, "think"], [86, 10, "tool"]]],
  ["Investigador", "I", [[20, 10, "think"], [30, 22, "tool"], [52, 8, "think"]]],
  ["Programador", "P", [[24, 6, "think"], [30, 34, "tool"], [64, 8, "think"]]],
];
const SCALE = 4;

const agentTimeline = col(
  "arc-agent-timeline",
  "$arc.space.4",
  [
    line("arc-agent-timeline-head", "$arc.space.4", [medium("arc-agent-timeline-title", "Ejecución #128", { width: "fill" }), mono("arc-agent-timeline-time", "1:36", { color: "$arc.text-secondary" }), mono("arc-agent-timeline-tokens", "18,2k tokens", { color: "$arc.text-secondary" }), mono("arc-agent-timeline-cost", "0,31 $", { color: "$arc.text-secondary" })], { width: "fill" }),
    col("arc-agent-timeline-rows", "$arc.space.2", TIMELINE.map(([name, letter, spans], r) =>
      line(`arc-agent-timeline-row-${r}`, "$arc.space.3", [
        line(`arc-agent-timeline-row-${r}-who`, 8, [siteMark(`arc-agent-timeline-row-${r}-mark`, letter, r === 0 ? "$arc.foreground" : "$arc.text-secondary", 20), t(`arc-agent-timeline-row-${r}-name`, name, { color: "$arc.text-secondary" })], { width: 120 }),
        {
          id: `arc-agent-timeline-row-${r}-lane`,
          type: "frame",
          name: "Carril",
          width: 100 * SCALE,
          height: 20,
          layout: "none",
          children: spans.map(([start, dur, kind], k) => ({ id: `arc-agent-timeline-row-${r}-span-${k}`, type: "frame" as const, name: kind, x: start * SCALE, y: 2, width: dur * SCALE - 2, height: 16, radius: 5, fill: SPAN_FILL[kind] })),
        },
      ], { name, width: "fill" }),
    ), { width: "fill" }),
    line("arc-agent-timeline-legend", "$arc.space.4", (["think", "tool", "wait"] as const).map((k) => line(`arc-agent-timeline-key-${k}`, 6, [bar(`arc-agent-timeline-key-${k}-swatch`, 10, 10, SPAN_FILL[k], 3), small(`arc-agent-timeline-key-${k}-text`, { think: "Pensando", tool: "Herramienta", wait: "Esperando" }[k], { color: "$arc.text-secondary" })])), { width: "fill", padding: [0, 0, 0, 132] }),
  ],
  { name: "Arc/AgentTimeline", reusable: true, width: 600, padding: "$arc.space.5", ...card() },
);

// 30 días de disponibilidad por proveedor; los índices marcados tuvieron incidencia.
const uptime = (id: string, bad: number[], warn: number[]): JavNode =>
  line(id, 2, Array.from({ length: 30 }, (_, d) => bar(`${id}-${d}`, 4, 18, bad.includes(d) ? "$arc.danger" : warn.includes(d) ? "$arc.warning" : "$arc.success", 2)), { name: "Disponibilidad" });

const provider = (id: string, letter: string, color: string, name: string, state: [string, string, string], latency: string, bad: number[], warn: number[], first = false): JavNode =>
  line(id, "$arc.space.3", [
    siteMark(`${id}-mark`, letter, color, 24),
    col(`${id}-copy`, 0, [medium(`${id}-name`, name), line(`${id}-state`, 4, [icon(`${id}-state-icon`, state[0], 12, state[2]), small(`${id}-state-text`, state[1], { color: state[2] })])], { width: "fill" }),
    mono(`${id}-latency`, latency, { color: "$arc.text-secondary" }),
    uptime(`${id}-uptime`, bad, warn),
  ], { name, width: "fill", padding: ["$arc.space.3", 0], ...(first ? {} : { stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }) });

const providerStatus = col(
  "arc-provider-status",
  0,
  [
    line("arc-provider-status-head", "$arc.space.3", [medium("arc-provider-status-title", "Proveedores", { width: "fill" }), small("arc-provider-status-check", "Comprobando en 24 s")], { width: "fill", padding: [0, 0, "$arc.space.2", 0] }),
    provider("arc-provider-status-anthropic", "A", "$arc.code.function", "Anthropic", ["circle-check", "Operativo", "$arc.success"], "p50 420 ms", [], [], true),
    provider("arc-provider-status-openai", "O", "$arc.foreground", "OpenAI", ["triangle-alert", "Degradado", "$arc.warning"], "p50 980 ms", [], [27, 28, 29]),
    provider("arc-provider-status-google", "G", "$arc.code.type", "Google", ["circle-check", "Operativo", "$arc.success"], "p50 510 ms", [12], []),
  ],
  { name: "Arc/ProviderStatus", reusable: true, width: 560, padding: "$arc.space.5", ...card() },
);

const ghostText = col(
  "arc-ghost-text",
  "$arc.space.3",
  [
    line("arc-ghost-text-line", 0, [t("arc-ghost-text-typed", "Quedamos el jueves a las "), t("arc-ghost-text-ghost", "10:00 en la oficina de Madrid.", { color: "$arc.text-muted" })], { width: "fill", wrap: true }),
    line("arc-ghost-text-foot", "$arc.space.2", [
      line("arc-ghost-text-hint", 6, [line("arc-ghost-text-kbd", 0, [small("arc-ghost-text-kbd-text", "Tab", { fontSize: 11 })], { height: 20, padding: [0, 6], radius: 6, stroke: { color: "$arc.border", width: 1 } }), small("arc-ghost-text-hint-text", "para aceptar")]),
      { id: "arc-ghost-text-spacer", type: "frame", name: "Hueco", width: "fill", height: 1 },
      line("arc-ghost-text-model", 6, [icon("arc-ghost-text-model-icon", "sparkles", 12), small("arc-ghost-text-model-text", "Haiku")], { height: 24, padding: [0, 10], radius: 999, fill: "$arc.surface-muted" }),
    ], { width: "fill" }),
  ],
  { name: "Arc/GhostText", reusable: true, width: 440, padding: "$arc.space.4", radius: "$arc.radius.control", fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } },
);

export const ARC_AI_INFO = { modelCard, contextWindow, generationStats, starterPrompts, agentTimeline, providerStatus, ghostText };
