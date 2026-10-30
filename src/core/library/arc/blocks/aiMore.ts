import type { JavNode } from "../../../model/types.ts";
import { siteMark } from "../aiTools.ts";
import { col, icon, line, medium, SHADOW_RAISED, small, t } from "../parts.ts";
import { button, use } from "./shell.ts";

/**
 * Más bloques de IA de Arc (Pro), en reposo: Agent Builder, Agent Memory, Agent Orchestrator, Prompt Studio,
 * Eval Suite, MCP Servers, AI Search Bar y AI Setup Wizard. Compuestos con instancias del kit.
 */

const card = (radius: number | string = "$arc.radius.surface"): Partial<JavNode> => ({ radius, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } });
const mono = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { fontFamily: "$arc.font.mono", fontSize: 12, letterSpacing: 0, ...extra });
const spacer = (id: string): JavNode => ({ id, type: "frame", name: "Hueco", width: "fill", height: 1 });
const title = (id: string, text: string, sub?: string): JavNode =>
  col(id, 2, [t(`${id}-text`, text, { fontSize: "$arc.text.size.base", fontWeight: "$arc.text.weight.medium" }), ...(sub ? [small(`${id}-sub`, sub, { fontSize: "$arc.text.size.sm" })] : [])], { width: "fill" });
const toggle = (id: string, on: boolean): JavNode => use(id, on ? "arc-switch" : "arc-switch-off", { [`${on ? "arc-switch" : "arc-switch-off"}-label`]: { visible: false } });
const rowSep = (first: boolean): Partial<JavNode> => (first ? {} : { stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } });
const pill = (id: string, text: string, fill: string, ink: string): JavNode => line(id, 0, [small(`${id}-text`, text, { fontWeight: "$arc.text.weight.medium", color: ink })], { height: 22, padding: [0, 8], radius: 999, fill });

const tool = (id: string, letter: string, color: string, name: string, on: boolean, first = false): JavNode =>
  line(id, "$arc.space.3", [siteMark(`${id}-mark`, letter, color, 24), t(`${id}-name`, name, { width: "fill" }), toggle(`${id}-toggle`, on)], { name, width: "fill", padding: [6, 0], ...rowSep(first) });

const agentBuilder = col(
  "arc-block-agent-builder",
  "$arc.space.5",
  [
    line("arc-block-agent-builder-head", "$arc.space.3", [
      siteMark("arc-block-agent-builder-mark", "S", "$arc.accent", 36),
      col("arc-block-agent-builder-name", 0, [line("arc-block-agent-builder-name-row", 6, [medium("arc-block-agent-builder-name-text", "Agente de soporte", { fontSize: "$arc.text.size.base" }), icon("arc-block-agent-builder-edit", "pencil", 13)]), small("arc-block-agent-builder-state", "Cambios sin publicar")], { width: "fill" }),
      use("arc-block-agent-builder-mode", "arc-segmented", { "arc-segmented-day-label": { text: "Configurar" }, "arc-segmented-week-label": { text: "Probar" }, "arc-segmented-month": { visible: false } }),
    ], { width: "fill" }),
    use("arc-block-agent-builder-model", "arc-select", { "arc-select-label": { text: "Modelo" }, "arc-select-value": { text: "Sonnet 5 · esfuerzo medio" } }, { width: "fill" }),
    use("arc-block-agent-builder-instructions", "arc-textarea", { "arc-textarea-label": { text: "Instrucciones" }, "arc-textarea-value": { text: "Responde con calma y en frases cortas. Si no sabes algo, pásalo a una persona.", color: "$arc.foreground" } }, { width: "fill" }),
    col("arc-block-agent-builder-tools", 0, [
      medium("arc-block-agent-builder-tools-title", "Herramientas"),
      tool("arc-block-agent-builder-zendesk", "Z", "$arc.success", "Zendesk · tickets", true, true),
      tool("arc-block-agent-builder-stripe", "S", "$arc.code.keyword", "Stripe · reembolsos", true),
      tool("arc-block-agent-builder-slack", "S", "$arc.code.function", "Slack · avisar al equipo", false),
    ], { width: "fill" }),
    line("arc-block-agent-builder-foot", "$arc.space.2", [spacer("arc-block-agent-builder-spacer"), button("arc-block-agent-builder-discard", "arc-button-ghost", "Descartar"), button("arc-block-agent-builder-publish", "arc-button", "Publicar")], { width: "fill" }),
  ],
  { name: "Arc/Block/AgentBuilder", reusable: true, width: 480, padding: "$arc.space.6", ...card() },
);

const memory = (id: string, text: string, when: string, tag: string, first = false): JavNode =>
  line(id, "$arc.space.3", [col(`${id}-copy`, 4, [t(`${id}-text`, text, { width: "fill" }), line(`${id}-meta`, 6, [pill(`${id}-tag`, tag, "$arc.surface-muted", "$arc.text-secondary"), small(`${id}-when`, when)])], { width: "fill" }), icon(`${id}-forget`, "trash-2", 15, "$arc.text-muted")], { name: text, width: "fill", align: "start", padding: ["$arc.space.3", 0], ...rowSep(first) });

const agentMemory = col(
  "arc-block-agent-memory",
  "$arc.space.4",
  [
    title("arc-block-agent-memory-title", "Memoria", "Lo que el asistente recuerda de ti"),
    use("arc-block-agent-memory-search", "arc-search", { "arc-search-value": { text: "Buscar recuerdos" } }, { width: "fill" }),
    col("arc-block-agent-memory-list", 0, [
      memory("arc-block-agent-memory-1", "Prefieres respuestas cortas, con una lista al final.", "hace 3 días", "Estilo", true),
      memory("arc-block-agent-memory-2", "Trabajas en Atlas con Lucía y Andrés.", "hace 1 semana", "Trabajo"),
      memory("arc-block-agent-memory-3", "Tu zona horaria es Madrid.", "hace 2 semanas", "Perfil"),
    ], { width: "fill" }),
    col("arc-block-agent-memory-settings", 0, [
      line("arc-block-agent-memory-saved", "$arc.space.3", [t("arc-block-agent-memory-saved-text", "Usar recuerdos guardados", { width: "fill" }), toggle("arc-block-agent-memory-saved-toggle", true)], { width: "fill" }),
      line("arc-block-agent-memory-history", "$arc.space.3", [t("arc-block-agent-memory-history-text", "Usar el historial de chats", { width: "fill" }), toggle("arc-block-agent-memory-history-toggle", false)], { width: "fill" }),
    ], { width: "fill", padding: ["$arc.space.3", 0, 0, 0], stroke: { color: "$arc.border", width: 1, sides: ["top"] } }),
  ],
  { name: "Arc/Block/AgentMemory", reusable: true, width: 440, padding: "$arc.space.6", ...card() },
);

const worker = (id: string, letter: string, name: string, task: string, model: string, progress: number, done = false): JavNode =>
  col(id, "$arc.space.3", [
    line(`${id}-head`, 8, [siteMark(`${id}-mark`, letter, done ? "$arc.success" : "$arc.text-secondary", 22), medium(`${id}-name`, name, { width: "fill" }), mono(`${id}-model`, model, { color: "$arc.text-muted" })], { width: "fill" }),
    t(`${id}-task`, task, { color: "$arc.text-secondary", width: "fill" }),
    line(`${id}-bar`, 0, [{ id: `${id}-fill`, type: "frame", name: "Progreso", width: progress, height: "fill", radius: 999, fill: done ? "$arc.success" : "$arc.accent" }], { width: "fill", height: 4, radius: 999, fill: "$arc.track", clip: true }),
    small(`${id}-state`, done ? "Terminado · 3 hallazgos" : "Trabajando…", done ? { color: "$arc.success" } : {}),
  ], { name, width: "fill", padding: "$arc.space.4", ...card("$arc.radius.panel") });

const agentOrchestrator = col(
  "arc-block-orchestrator",
  "$arc.space.5",
  [
    col("arc-block-orchestrator-goal", "$arc.space.2", [
      line("arc-block-orchestrator-lead", 8, [siteMark("arc-block-orchestrator-lead-mark", "O", "$arc.foreground", 24), medium("arc-block-orchestrator-lead-name", "Orquestador"), use("arc-block-orchestrator-lead-badge", "arc-badge-info", { "arc-badge-info-label": { text: "Repartiendo" } })]),
      t("arc-block-orchestrator-goal-text", "Objetivo: preparar el informe de churn de octubre con causas y propuestas.", { width: "fill" }),
    ], { width: "fill" }),
    line("arc-block-orchestrator-lanes", "$arc.space.3", [
      worker("arc-block-orchestrator-w1", "D", "Datos", "Extraer bajas y cohortes de octubre", "haiku", 220, true),
      worker("arc-block-orchestrator-w2", "E", "Encuestas", "Agrupar los motivos de cancelación", "sonnet", 140),
      worker("arc-block-orchestrator-w3", "R", "Redacción", "Esperando a los otros dos", "opus", 24),
    ], { width: "fill", align: "start" }),
    line("arc-block-orchestrator-merge", "$arc.space.2", [icon("arc-block-orchestrator-merge-icon", "git-merge", 16, "$arc.text-secondary"), t("arc-block-orchestrator-merge-text", "Se combinarán en un informe cuando terminen los 3 carriles", { color: "$arc.text-secondary", width: "fill" })], { width: "fill", padding: "$arc.space.3", radius: 14, fill: "$arc.surface-muted" }),
  ],
  { name: "Arc/Block/AgentOrchestrator", reusable: true, width: 960, padding: "$arc.space.6", ...card() },
);

const variable = (id: string, name: string, value: string): JavNode =>
  line(id, 6, [mono(`${id}-name`, `{${name}}`, { color: "$arc.accent-strong" }), small(`${id}-value`, value, { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary" })], { name, height: 28, padding: [0, 10], radius: 999, fill: "$arc.accent-subtle" });

const promptStudio = col(
  "arc-block-prompt-studio",
  "$arc.space.5",
  [
    line("arc-block-prompt-studio-head", "$arc.space.3", [title("arc-block-prompt-studio-title", "Resumen de ticket", "Plantilla · v4 en producción"), line("arc-block-prompt-studio-versions", 6, [pill("arc-block-prompt-studio-v4", "v4", "$arc.success-subtle", "$arc.success"), pill("arc-block-prompt-studio-v5", "v5 borrador", "$arc.surface-muted", "$arc.text-secondary")])], { width: "fill" }),
    col("arc-block-prompt-studio-editor", "$arc.space.3", [
      mono("arc-block-prompt-studio-text", "Resume el ticket de {cliente} en tres frases.\nTono: {tono}. Termina con el siguiente paso.", { width: "fill", fontSize: 13, lineHeight: 1.6 }),
      line("arc-block-prompt-studio-vars", 6, [variable("arc-block-prompt-studio-var-client", "cliente", "Lumen Labs"), variable("arc-block-prompt-studio-var-tone", "tono", "cercano")], { width: "fill", wrap: true }),
    ], { width: "fill", padding: "$arc.space.4", radius: 16, fill: "$arc.surface-muted" }),
    col("arc-block-prompt-studio-run", "$arc.space.2", [
      line("arc-block-prompt-studio-run-head", 8, [siteMark("arc-block-prompt-studio-run-mark", "C", "$arc.code.function", 18), small("arc-block-prompt-studio-run-model", "Sonnet 5 · 1,4 s · 212 tokens", { width: "fill" }), icon("arc-block-prompt-studio-run-ok", "circle-check", 14, "$arc.success")], { width: "fill" }),
      t("arc-block-prompt-studio-run-text", "Lumen Labs reporta un cobro duplicado en octubre. Ya verificó la tarjeta. Siguiente paso: reembolsar y avisar por correo.", { width: "fill", color: "$arc.text-secondary" }),
    ], { width: "fill", padding: "$arc.space.4", radius: 16, stroke: { color: "$arc.border", width: 1 } }),
    line("arc-block-prompt-studio-foot", "$arc.space.2", [button("arc-block-prompt-studio-compare", "arc-button-secondary", "Comparar con v4"), spacer("arc-block-prompt-studio-spacer"), button("arc-block-prompt-studio-test", "arc-button-ghost", "Probar"), button("arc-block-prompt-studio-promote", "arc-button", "Pasar a producción")], { width: "fill" }),
  ],
  { name: "Arc/Block/PromptStudio", reusable: true, width: 560, padding: "$arc.space.6", ...card() },
);

const evalCase = (id: string, name: string, before: string, after: string, kind: "fix" | "regression" | "same", first = false): JavNode => {
  const [glyph, color] = kind === "fix" ? ["arrow-up", "$arc.success"] : kind === "regression" ? ["arrow-down", "$arc.danger"] : ["minus", "$arc.text-muted"];
  return line(id, "$arc.space.3", [t(`${id}-name`, name, { width: "fill" }), mono(`${id}-before`, before, { color: "$arc.text-muted" }), icon(`${id}-arrow`, "arrow-right", 12), mono(`${id}-after`, after), icon(`${id}-delta`, glyph, 14, color)], { name, width: "fill", height: 40, ...rowSep(first) });
};

const evalSuite = col(
  "arc-block-eval-suite",
  "$arc.space.5",
  [
    line("arc-block-eval-suite-head", "$arc.space.3", [title("arc-block-eval-suite-title", "Evaluación · resumen de tickets", "v5 frente a v4 · 48 casos"), button("arc-block-eval-suite-run", "arc-button-secondary", "Repetir")], { width: "fill" }),
    line("arc-block-eval-suite-stats", "$arc.space.3", [
      ...[["Puntuación", "86 %", "+4 pts", "$arc.success"], ["Mejoras", "6", "casos", "$arc.success"], ["Regresiones", "2", "casos", "$arc.danger"]].map(([labelText, value, note, color], i) =>
        col(`arc-block-eval-suite-stat-${i}`, 2, [small(`arc-block-eval-suite-stat-${i}-label`, labelText), line(`arc-block-eval-suite-stat-${i}-row`, 6, [t(`arc-block-eval-suite-stat-${i}-value`, value, { fontFamily: "$arc.font.display", fontSize: "$arc.text.size.xl", fontWeight: "$arc.text.weight.medium" }), small(`arc-block-eval-suite-stat-${i}-note`, note, { color })], { align: "end" })], { width: "fill", padding: "$arc.space.4", radius: 16, fill: "$arc.surface-muted" }),
      ),
    ], { width: "fill" }),
    col("arc-block-eval-suite-cases", 0, [
      evalCase("arc-block-eval-suite-c1", "Ticket con dos idiomas", "0,52", "0,91", "fix", true),
      evalCase("arc-block-eval-suite-c2", "Reembolso parcial", "0,88", "0,61", "regression"),
      evalCase("arc-block-eval-suite-c3", "Cliente enfadado", "0,74", "0,93", "fix"),
      evalCase("arc-block-eval-suite-c4", "Pregunta fuera de tema", "0,95", "0,95", "same"),
    ], { width: "fill" }),
  ],
  { name: "Arc/Block/EvalSuite", reusable: true, width: 560, padding: "$arc.space.6", ...card() },
);

const server = (id: string, letter: string, color: string, name: string, tools: string, tokens: string, on: boolean, first = false): JavNode =>
  line(id, "$arc.space.3", [siteMark(`${id}-mark`, letter, color, 28), col(`${id}-copy`, 0, [medium(`${id}-name`, name), small(`${id}-tools`, tools)], { width: "fill" }), mono(`${id}-tokens`, tokens, { color: "$arc.text-muted" }), toggle(`${id}-toggle`, on)], { name, width: "fill", padding: ["$arc.space.3", 0], ...rowSep(first) });

const mcpServers = col(
  "arc-block-mcp",
  "$arc.space.4",
  [
    line("arc-block-mcp-head", "$arc.space.3", [title("arc-block-mcp-title", "Servidores MCP", "Las herramientas que puede usar tu agente"), button("arc-block-mcp-add", "arc-button-secondary", "Conectar")], { width: "fill" }),
    col("arc-block-mcp-budget", 6, [
      line("arc-block-mcp-budget-row", 0, [small("arc-block-mcp-budget-label", "Contexto que ocupan las herramientas", { width: "fill" }), mono("arc-block-mcp-budget-value", "14,2k / 200k")], { width: "fill" }),
      line("arc-block-mcp-budget-bar", 0, [{ id: "arc-block-mcp-budget-a", type: "frame", name: "GitHub", width: 40, height: "fill", fill: "$arc.accent" }, { id: "arc-block-mcp-budget-b", type: "frame", name: "Linear", width: 18, height: "fill", fill: "$arc.meter-2" }], { width: "fill", height: 6, radius: 999, fill: "$arc.track", clip: true }),
    ], { width: "fill" }),
    col("arc-block-mcp-list", 0, [
      server("arc-block-mcp-github", "G", "$arc.foreground", "GitHub", "26 herramientas", "9,8k", true, true),
      server("arc-block-mcp-linear", "L", "$arc.code.keyword", "Linear", "12 herramientas", "4,4k", true),
      server("arc-block-mcp-figma", "F", "$arc.code.function", "Figma", "En pausa", "0", false),
    ], { width: "fill" }),
  ],
  { name: "Arc/Block/McpServers", reusable: true, width: 480, padding: "$arc.space.6", ...card() },
);

const result = (id: string, glyph: string, text: string, sub: string): JavNode =>
  line(id, 10, [icon(`${id}-icon`, glyph, 16, "$arc.text-secondary"), col(`${id}-copy`, 0, [t(`${id}-text`, text), small(`${id}-sub`, sub)], { width: "fill" })], { name: text, width: "fill", padding: [8, 10], radius: 12 });

const aiSearch = col(
  "arc-block-ai-search",
  "$arc.space.3",
  [
    line("arc-block-ai-search-input", "$arc.space.3", [icon("arc-block-ai-search-icon", "search", 18), t("arc-block-ai-search-query", "reembolsos parciales", { fontSize: "$arc.text.size.base", width: "fill" }), line("arc-block-ai-search-tab", 4, [small("arc-block-ai-search-tab-key", "Tab", { fontSize: 11 }), small("arc-block-ai-search-tab-text", "Preguntar a la IA")], { height: 24, padding: [0, 8], radius: 8, stroke: { color: "$arc.border", width: 1 } })], { width: "fill", height: 52, padding: [0, "$arc.space.4"], stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } }),
    col("arc-block-ai-search-answer", 6, [line("arc-block-ai-search-answer-head", 6, [icon("arc-block-ai-search-answer-icon", "sparkles", 14, "$arc.accent"), small("arc-block-ai-search-answer-label", "Respuesta", { fontWeight: "$arc.text.weight.medium", color: "$arc.accent-strong" })]), t("arc-block-ai-search-answer-text", "Desde Facturación › Pagos puedes devolver parte de un cobro; el cliente lo ve en 3–5 días [1][2].", { width: "fill" })], { width: "fill", padding: "$arc.space.4", radius: 16, fill: "$arc.accent-subtle" }),
    small("arc-block-ai-search-docs", "Documentación", { fontWeight: "$arc.text.weight.medium" }),
    result("arc-block-ai-search-r1", "file-text", "[1] Devolver un pago", "docs · Facturación"),
    result("arc-block-ai-search-r2", "file-text", "[2] Plazos de reembolso", "docs · Pagos"),
    small("arc-block-ai-search-tickets", "Tickets", { fontWeight: "$arc.text.weight.medium" }),
    result("arc-block-ai-search-r3", "ticket", "Reembolso parcial de Lumen Labs", "Abierto · hace 2 h"),
  ],
  { name: "Arc/Block/AiSearchBar", reusable: true, width: 560, padding: [0, "$arc.space.3", "$arc.space.3", "$arc.space.3"], clip: true, ...card(), shadow: SHADOW_RAISED },
);

const source = (id: string, letter: string, color: string, name: string, state: string, done: boolean): JavNode =>
  line(id, "$arc.space.3", [siteMark(`${id}-mark`, letter, color, 24), t(`${id}-name`, name, { width: "fill" }), done ? line(`${id}-ok`, 4, [icon(`${id}-ok-icon`, "check", 14, "$arc.success"), small(`${id}-ok-text`, state, { color: "$arc.success" })]) : small(`${id}-state`, state)], { name, width: "fill", height: 40 });

const setupWizard = col(
  "arc-block-ai-setup",
  "$arc.space.5",
  [
    use("arc-block-ai-setup-steps", "arc-stepper", { "arc-step-1-title": { text: "Conectar" }, "arc-step-1-description": { text: "Tus fuentes" }, "arc-step-2-title": { text: "Ajustar" }, "arc-step-2-description": { text: "Modelo y tono" }, "arc-step-3-title": { text: "Probar" }, "arc-step-3-description": { text: "Una pregunta" }, "arc-step-4-title": { text: "Activar" }, "arc-step-4-description": { text: "Para todos" } }, { width: "fill" }),
    title("arc-block-ai-setup-title", "Conecta tus fuentes", "La IA solo responderá con lo que encuentre aquí."),
    col("arc-block-ai-setup-sources", 0, [
      source("arc-block-ai-setup-notion", "N", "$arc.foreground", "Notion", "1.204 páginas", true),
      source("arc-block-ai-setup-drive", "G", "$arc.code.type", "Google Drive", "Sincronizando 64 %", false),
      source("arc-block-ai-setup-zendesk", "Z", "$arc.success", "Zendesk", "Sin conectar", false),
    ], { width: "fill" }),
    line("arc-block-ai-setup-foot", "$arc.space.2", [button("arc-block-ai-setup-back", "arc-button-ghost", "Atrás"), spacer("arc-block-ai-setup-spacer"), button("arc-block-ai-setup-next", "arc-button", "Continuar")], { width: "fill" }),
  ],
  { name: "Arc/Block/AiSetupWizard", reusable: true, width: 520, padding: "$arc.space.6", ...card() },
);

export const ARC_AI_MORE_BLOCKS = { agentBuilder, agentMemory, agentOrchestrator, promptStudio, evalSuite, mcpServers, aiSearch, setupWizard };
