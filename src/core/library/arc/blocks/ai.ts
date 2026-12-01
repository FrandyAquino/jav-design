import type { JavNode } from "../../../model/types.ts";
import { siteMark } from "../aiTools.ts";
import { col, icon, line, medium, SHADOW_FLOATING, SHADOW_RAISED, small, t } from "../parts.ts";
import { button, heading, use } from "./shell.ts";

/**
 * Bloques de IA de Arc (Pro), en reposo: AI Chat, AI Composer, AI Side Panel, Model Picker, Agent Tasks,
 * Agent Approvals, Knowledge Base y AI Answer. Compuestos con instancias del kit y de los widgets de IA.
 */

const card = (radius: number | string = "$arc.radius.panel"): Partial<JavNode> => ({ radius, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } });
const mono = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { fontFamily: "$arc.font.mono", fontSize: 12, letterSpacing: 0, ...extra });
const spacer = (id: string): JavNode => ({ id, type: "frame", name: "Hueco", width: "fill", height: 1 });
const iconButton = (id: string, glyph: string, ink = "$arc.text-secondary"): JavNode => ({ id, type: "frame", name: glyph, width: 32, height: 32, layout: "horizontal", align: "center", justify: "center", radius: 10, children: [icon(`${id}-icon`, glyph, 16, ink)] });
const para = (id: string, text: string) => t(id, text, { width: "fill", lineHeight: 1.6 });

/** Píldora de modelo (el disparador del Model Picker). */
const modelPill = (id: string, text = "Opus 5 · medio"): JavNode =>
  line(id, 6, [siteMark(`${id}-mark`, "C", "$arc.code.function", 18), medium(`${id}-name`, text), icon(`${id}-chevron`, "chevron-down", 14)], { name: "Modelo", height: 32, padding: [0, 10, 0, 7], radius: 999, fill: "$arc.surface-muted" });

const sendButton = (id: string): JavNode => ({ id, type: "frame", name: "Enviar", width: 36, height: 36, layout: "horizontal", align: "center", justify: "center", radius: 999, fill: "$arc.foreground", children: [icon(`${id}-icon`, "arrow-up", 18, "$arc.background")] });

const composer = col(
  "arc-block-composer",
  "$arc.space.3",
  [
    line("arc-block-composer-files", 8, [
      line("arc-block-composer-file", 8, [{ id: "arc-block-composer-file-icon-box", type: "frame", name: "Icono", width: 28, height: 28, layout: "horizontal", align: "center", justify: "center", radius: 8, fill: "$arc.danger-subtle", children: [icon("arc-block-composer-file-icon", "file-text", 14, "$arc.danger")] }, col("arc-block-composer-file-copy", 0, [medium("arc-block-composer-file-name", "notas-reunión.pdf", { fontSize: "$arc.text.size.xs", letterSpacing: 0 }), small("arc-block-composer-file-size", "PDF · 240 KB")]), icon("arc-block-composer-file-x", "x", 14)], { padding: [6, 10, 6, 6], radius: 12, fill: "$arc.surface-muted" }),
    ]),
    line("arc-block-composer-text", 4, [t("arc-block-composer-text-1", "Resume las notas de"), line("arc-block-composer-mention", 0, [medium("arc-block-composer-mention-text", "@Lucía", { color: "$arc.accent-strong" })], { padding: [0, 4], radius: 6, fill: "$arc.accent-subtle" }), t("arc-block-composer-text-2", "y propón tareas para el sprint.")], { width: "fill", wrap: true }),
    line("arc-block-composer-toolbar", "$arc.space.2", [iconButton("arc-block-composer-attach", "paperclip"), iconButton("arc-block-composer-slash", "slash"), spacer("arc-block-composer-spacer"), modelPill("arc-block-composer-model"), sendButton("arc-block-composer-send")], { width: "fill" }),
  ],
  { name: "Arc/Block/AiComposer", reusable: true, width: 720, padding: [14, 12, 12, 16], ...card("$arc.radius.surface"), shadow: SHADOW_RAISED },
);

const chatItem = (id: string, text: string, active = false): JavNode =>
  line(id, 0, [t(`${id}-text`, text, { color: active ? "$arc.foreground" : "$arc.text-secondary", width: "fill", maxLines: 1, ...(active ? { fontWeight: "$arc.text.weight.medium" } : {}) })], { name: text, width: "fill", height: 34, padding: [0, 12], radius: 12, ...(active ? { fill: "$arc.surface" } : {}) });

const aiChat = line(
  "arc-block-ai-chat",
  0,
  [
    col("arc-block-ai-chat-side", 2, [
      button("arc-block-ai-chat-new", "arc-button-secondary", "Nueva conversación", { width: "fill" }),
      small("arc-block-ai-chat-today", "Hoy", { fontWeight: "$arc.text.weight.medium" }),
      chatItem("arc-block-ai-chat-c1", "Plan Pro o plan Equipo", true),
      chatItem("arc-block-ai-chat-c2", "Filtros de la tabla de facturas"),
      small("arc-block-ai-chat-week", "Esta semana", { fontWeight: "$arc.text.weight.medium" }),
      chatItem("arc-block-ai-chat-c3", "Copy del onboarding"),
      chatItem("arc-block-ai-chat-c4", "Ideas para el changelog"),
    ], { width: 260, height: "fill", padding: "$arc.space.3", gap: 4, fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1, sides: ["right"] } }),
    col("arc-block-ai-chat-main", 0, [
      line("arc-block-ai-chat-head", "$arc.space.3", [modelPill("arc-block-ai-chat-model"), spacer("arc-block-ai-chat-head-spacer"), iconButton("arc-block-ai-chat-share", "share")], { width: "fill", padding: ["$arc.space.4", "$arc.space.6"] }),
      col("arc-block-ai-chat-thread", "$arc.space.5", [
        line("arc-block-ai-chat-user", 0, [line("arc-block-ai-chat-user-bubble", 0, [t("arc-block-ai-chat-user-text", "Somos seis. ¿Nos sale mejor el plan Pro o el de Equipo?")], { padding: [10, 16], radius: 20, fill: "$arc.surface-muted" })], { width: "fill", justify: "end" }),
        use("arc-block-ai-chat-reasoning", "arc-reasoning", { "arc-reasoning-steps": { visible: false }, "arc-reasoning-chevron": { visible: false } }),
        use("arc-block-ai-chat-tool", "arc-tool-call"),
        para("arc-block-ai-chat-answer-1", "El plan Equipo os sale más barato: 39 € al mes fijos frente a 72 € con seis asientos Pro. Además incluye facturación centralizada."),
        para("arc-block-ai-chat-answer-2", "Solo compensa el Pro si alguien va a usar Arc fuera del equipo."),
        use("arc-block-ai-chat-sources", "arc-sources"),
        use("arc-block-ai-chat-feedback", "arc-response-feedback", { "arc-response-feedback-panel": { visible: false } }),
      ], { width: "fill", height: "fill", padding: [0, 96] }),
      line("arc-block-ai-chat-composer-row", 0, [use("arc-block-ai-chat-composer", "arc-block-composer", { "arc-block-composer-files": { visible: false } }, { width: "fill" })], { width: "fill", padding: [0, 64, "$arc.space.6", 64] }),
    ], { width: "fill", height: "fill" }),
  ],
  { name: "Arc/Block/AiChat", reusable: true, width: 1200, height: 760, align: "start", fill: "$arc.background" },
);

const sidePanel = col(
  "arc-block-ai-side",
  0,
  [
    line("arc-block-ai-side-head", "$arc.space.2", [icon("arc-block-ai-side-icon", "sparkles", 16, "$arc.accent"), medium("arc-block-ai-side-title", "Asistente", { width: "fill" }), iconButton("arc-block-ai-side-close", "x")], { width: "fill", padding: [12, 10, 12, 16], stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } }),
    col("arc-block-ai-side-body", "$arc.space.4", [
      line("arc-block-ai-side-context", 6, [icon("arc-block-ai-side-context-icon", "file-text", 14), small("arc-block-ai-side-context-text", "Leyendo: Ajustes del proyecto")], { height: 28, padding: [0, 10], radius: 999, fill: "$arc.surface-muted" }),
      line("arc-block-ai-side-q", 0, [line("arc-block-ai-side-q-bubble", 0, [t("arc-block-ai-side-q-text", "Haz la descripción más corta y directa.")], { padding: [10, 14], radius: "$arc.radius.control", fill: "$arc.surface-muted" })], { width: "fill", justify: "end" }),
      col("arc-block-ai-side-edit", "$arc.space.3", [
        small("arc-block-ai-side-edit-label", "Cambio propuesto", { fontWeight: "$arc.text.weight.medium" }),
        line("arc-block-ai-side-diff", 4, [
          t("arc-block-ai-side-diff-del", "Cambia el nombre, el plan y cómo trabaja tu equipo.", { color: "$arc.danger", textDecoration: "line-through" }),
          t("arc-block-ai-side-diff-add", "Nombre, plan y equipo, en un sitio.", { color: "$arc.success" }),
        ], { width: "fill", wrap: true }),
        line("arc-block-ai-side-actions", "$arc.space.2", [button("arc-block-ai-side-discard", "arc-button-ghost", "Descartar"), button("arc-block-ai-side-apply", "arc-button-sm", "Aplicar")], { width: "fill", justify: "end" }),
      ], { width: "fill", padding: "$arc.space.4", ...card("$arc.radius.control") }),
    ], { width: "fill", height: "fill", padding: "$arc.space.4" }),
    line("arc-block-ai-side-input", "$arc.space.2", [t("arc-block-ai-side-input-text", "Pregunta sobre esta página…", { color: "$arc.text-muted", width: "fill" }), sendButton("arc-block-ai-side-send")], { width: "fill", padding: [6, 6, 6, 14], radius: "$arc.radius.panel", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } }),
  ],
  { name: "Arc/Block/AiSidePanel", reusable: true, width: 400, height: 640, padding: [0, 0, 12, 0], fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1, sides: ["left"] } },
);

const modelOption = (id: string, letter: string, color: string, name: string, note: string, selected = false): JavNode =>
  line(id, 10, [siteMark(`${id}-mark`, letter, color, 24), col(`${id}-copy`, 0, [medium(`${id}-name`, name), small(`${id}-note`, note)], { width: "fill" }), ...(selected ? [icon(`${id}-check`, "check", 16, "$arc.foreground")] : [])], { name, width: "fill", padding: [8, 11], radius: 20, ...(selected ? { fill: "$arc.surface-muted" } : {}) });

const modelPicker = col(
  "arc-block-model-picker",
  "$arc.space.2",
  [
    modelPill("arc-block-model-picker-trigger"),
    col("arc-block-model-picker-menu", 2, [
      modelOption("arc-block-model-picker-opus", "C", "$arc.code.function", "Opus 5", "El más capaz para tareas largas", true),
      modelOption("arc-block-model-picker-sonnet", "C", "$arc.code.function", "Sonnet 5", "Rápido y equilibrado"),
      modelOption("arc-block-model-picker-haiku", "C", "$arc.code.function", "Haiku 5", "Respuestas instantáneas"),
      { id: "arc-block-model-picker-sep", type: "frame", name: "Separador", width: "fill", height: 1, fill: "$arc.border-subtle" },
      line("arc-block-model-picker-effort", "$arc.space.3", [t("arc-block-model-picker-effort-label", "Esfuerzo", { color: "$arc.text-secondary", width: "fill" }), use("arc-block-model-picker-effort-control", "arc-segmented", { "arc-segmented-day-label": { text: "Bajo" }, "arc-segmented-week-label": { text: "Medio" }, "arc-segmented-month-label": { text: "Alto" } })], { width: "fill", padding: [6, 11] }),
      line("arc-block-model-picker-more", 0, [t("arc-block-model-picker-more-text", "Más modelos", { width: "fill" }), icon("arc-block-model-picker-more-icon", "chevron-right", 16)], { width: "fill", height: 36, padding: [0, 11], radius: 20 }),
    ], { width: "fill", padding: 5, radius: "$arc.radius.panel", fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING }),
  ],
  { name: "Arc/Block/ModelPicker", reusable: true, width: 340 },
);

type TaskState = ["En cola", "arc-badge"] | ["Ejecutando", "arc-badge-info"] | ["Lista para revisar", "arc-badge-success"];
const agentTask = (id: string, state: TaskState, title: string, branch: string, diff?: string): JavNode =>
  col(id, "$arc.space.3", [
    line(`${id}-head`, "$arc.space.2", [use(`${id}-state`, state[1], { [`${state[1]}-label`]: { text: state[0] } }), spacer(`${id}-spacer`), small(`${id}-time`, state[0] === "En cola" ? "hace 1 min" : state[0] === "Ejecutando" ? "4 min" : "12 min")], { width: "fill" }),
    medium(`${id}-title`, title, { width: "fill" }),
    line(`${id}-repo`, 6, [icon(`${id}-repo-icon`, "git-branch", 14), mono(`${id}-branch`, branch, { color: "$arc.text-muted" })]),
    ...(state[0] === "Ejecutando" ? [line(`${id}-progress`, 0, [{ id: `${id}-progress-fill`, type: "frame" as const, name: "Progreso", width: 150, height: "fill" as const, radius: 999, fill: "$arc.accent" }], { width: "fill", height: 4, radius: 999, fill: "$arc.track", clip: true })] : []),
    ...(diff ? [line(`${id}-foot`, "$arc.space.2", [mono(`${id}-diff`, diff, { color: "$arc.success" }), spacer(`${id}-foot-spacer`), button(`${id}-pr`, "arc-button-sm", "Abrir PR")], { width: "fill" })] : []),
  ], { name: title, width: "fill", padding: "$arc.space.4", ...card() });

const agentTasks = col(
  "arc-block-agent-tasks",
  "$arc.space.5",
  [
    heading("arc-block-agent-tasks-title", "Agentes"),
    line("arc-block-agent-tasks-new", "$arc.space.2", [
      line("arc-block-agent-tasks-repo", 6, [icon("arc-block-agent-tasks-repo-icon", "folder-git-2", 14, "$arc.text-secondary"), mono("arc-block-agent-tasks-repo-name", "jav/atlas"), icon("arc-block-agent-tasks-repo-chevron", "chevron-down", 14)], { height: 32, padding: [0, 10], radius: 999, fill: "$arc.surface-muted" }),
      line("arc-block-agent-tasks-branch", 6, [icon("arc-block-agent-tasks-branch-icon", "git-branch", 14, "$arc.text-secondary"), mono("arc-block-agent-tasks-branch-name", "main")], { height: 32, padding: [0, 10], radius: 999, fill: "$arc.surface-muted" }),
      t("arc-block-agent-tasks-prompt", "Describe una tarea para un agente…", { color: "$arc.text-muted", width: "fill" }),
      button("arc-block-agent-tasks-start", "arc-button-sm", "Iniciar"),
    ], { width: "fill", padding: [6, 6, 6, 8], radius: "$arc.radius.panel", fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } }),
    line("arc-block-agent-tasks-list", "$arc.space.3", [
      agentTask("arc-block-agent-tasks-t1", ["En cola", "arc-badge"], "Actualizar dependencias", "chore/deps"),
      agentTask("arc-block-agent-tasks-t2", ["Ejecutando", "arc-badge-info"], "Filtros en la URL", "feat/filters"),
      agentTask("arc-block-agent-tasks-t3", ["Lista para revisar", "arc-badge-success"], "Corregir el toast en móvil", "fix/toast", "+42 −18"),
    ], { width: "fill", align: "start" }),
  ],
  { name: "Arc/Block/AgentTasks", reusable: true, width: 960, padding: "$arc.space.8", fill: "$arc.background" },
);

const agentApprovals = col(
  "arc-block-approvals",
  "$arc.space.4",
  [
    line("arc-block-approvals-head", "$arc.space.3", [
      { id: "arc-block-approvals-mark", type: "frame", name: "Herramienta", width: 36, height: 36, layout: "horizontal", align: "center", justify: "center", radius: 12, fill: "$arc.warning-subtle", stroke: { color: "$arc.warning-border", width: 1 }, children: [icon("arc-block-approvals-mark-icon", "square-terminal", 18, "$arc.warning")] },
      col("arc-block-approvals-title", 0, [medium("arc-block-approvals-title-text", "Quiere ejecutar un comando"), small("arc-block-approvals-agent", "Agente de despliegue · Terminal")], { width: "fill" }),
    ], { width: "fill" }),
    t("arc-block-approvals-reason", "Las pruebas pasaron. Para terminar la tarea necesito publicar la versión en producción.", { color: "$arc.text-secondary", width: "fill" }),
    line("arc-block-approvals-args", 0, [mono("arc-block-approvals-command", "npm run deploy -- --prod", { width: "fill" })], { width: "fill", padding: [10, 12], radius: 12, fill: "$arc.surface-muted" }),
    line("arc-block-approvals-actions", "$arc.space.2", [button("arc-block-approvals-deny", "arc-button-secondary", "Denegar"), spacer("arc-block-approvals-spacer"), button("arc-block-approvals-always", "arc-button-ghost", "Permitir siempre"), button("arc-block-approvals-ok", "arc-button", "Aprobar")], { width: "fill" }),
  ],
  { name: "Arc/Block/AgentApprovals", reusable: true, width: 480, padding: "$arc.space.5", ...card("$arc.radius.surface"), shadow: SHADOW_RAISED },
);

const STAGES = ["Leer", "Trocear", "Vectorizar", "Indexar"];
const kbSource = (id: string, glyph: string, name: string, done: number): JavNode =>
  line(id, "$arc.space.3", [
    icon(`${id}-icon`, glyph, 16, "$arc.text-secondary"),
    medium(`${id}-name`, name, { width: "fill" }),
    line(`${id}-stages`, 4, STAGES.map((s, i) => line(`${id}-stage-${i}`, 4, [...(i < done ? [icon(`${id}-stage-${i}-icon`, "check", 12, "$arc.success")] : []), small(`${id}-stage-${i}-text`, s, { color: i < done ? "$arc.text-secondary" : i === done ? "$arc.accent-strong" : "$arc.text-muted" })], { height: 22, padding: [0, 8], radius: 999, ...(i === done ? { fill: "$arc.accent-subtle" } : { fill: "$arc.surface-muted" }) }))),
  ], { name, width: "fill" });

const chunk = (id: string, score: string, from: string, text: string): JavNode =>
  col(id, 6, [line(`${id}-head`, "$arc.space.2", [mono(`${id}-score`, score, { color: "$arc.success" }), small(`${id}-from`, from, { width: "fill" })], { width: "fill" }), t(`${id}-text`, text, { color: "$arc.text-secondary", width: "fill", maxLines: 2 })], { name: from, width: "fill", padding: 12, radius: 14, fill: "$arc.surface-muted" });

const knowledgeBase = col(
  "arc-block-knowledge",
  "$arc.space.5",
  [
    line("arc-block-knowledge-head", "$arc.space.3", [col("arc-block-knowledge-title", 2, [medium("arc-block-knowledge-title-text", "Base de conocimiento", { fontSize: "$arc.text.size.base" }), small("arc-block-knowledge-sub", "3 fuentes · 1.284 fragmentos", { fontSize: "$arc.text.size.sm" })], { width: "fill" }), button("arc-block-knowledge-add", "arc-button-secondary", "Añadir fuente")], { width: "fill" }),
    col("arc-block-knowledge-sources", "$arc.space.3", [kbSource("arc-block-knowledge-s1", "file-text", "Guía de marca.pdf", 4), kbSource("arc-block-knowledge-s2", "globe", "docs.uiarc.dev", 4), kbSource("arc-block-knowledge-s3", "file-spreadsheet", "Precios 2026.csv", 2)], { width: "fill" }),
    col("arc-block-knowledge-test", "$arc.space.3", [
      line("arc-block-knowledge-question", "$arc.space.2", [icon("arc-block-knowledge-question-icon", "search", 16), t("arc-block-knowledge-question-text", "¿Cuánto cuesta el plan Equipo?", { width: "fill" }), small("arc-block-knowledge-question-hint", "2 resultados")], { width: "fill", height: 44, padding: [0, 12], radius: "$arc.radius.control", fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } }),
      chunk("arc-block-knowledge-c1", "0,92", "Precios 2026.csv · fila 4", "Equipo — 39 € al mes, hasta 10 asientos, facturación centralizada."),
      chunk("arc-block-knowledge-c2", "0,81", "docs.uiarc.dev · /pricing", "El plan Equipo incluye todo lo de Pro y un panel de administración."),
    ], { width: "fill", padding: ["$arc.space.4", 0, 0, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
  ],
  { name: "Arc/Block/KnowledgeBase", reusable: true, width: 640, padding: "$arc.space.6", ...card("$arc.radius.surface") },
);

const cite = (id: string, n: string): JavNode => line(id, 0, [small(`${id}-text`, n, { fontWeight: "$arc.text.weight.medium", color: "$arc.accent-strong" })], { name: "Cita", height: 18, padding: [0, 5], radius: 5, fill: "$arc.accent-subtle" });

const aiAnswer = col(
  "arc-block-ai-answer",
  "$arc.space.5",
  [
    heading("arc-block-ai-answer-question", "¿Qué incluye la licencia Pro de Arc?", "$arc.text.size.2xl"),
    use("arc-block-ai-answer-sources", "arc-sources"),
    line("arc-block-ai-answer-p1", 4, [t("arc-block-ai-answer-p1-text", "La licencia Pro da acceso a todos los componentes y bloques, incluidos los de IA y los efectos especiales.", { lineHeight: 1.6, width: "fill" }), cite("arc-block-ai-answer-cite-1", "1")], { width: "fill", align: "start" }),
    line("arc-block-ai-answer-p2", 4, [t("arc-block-ai-answer-p2-text", "Puedes usarlos en proyectos personales y comerciales, pero no redistribuir el código fuente.", { lineHeight: 1.6, width: "fill" }), cite("arc-block-ai-answer-cite-2", "2")], { width: "fill", align: "start" }),
    line("arc-block-ai-answer-actions", "$arc.space.2", [use("arc-block-ai-answer-feedback", "arc-response-feedback", { "arc-response-feedback-panel": { visible: false } }), spacer("arc-block-ai-answer-spacer"), line("arc-block-ai-answer-versions", 6, [icon("arc-block-ai-answer-prev", "chevron-left", 14), small("arc-block-ai-answer-version", "2 / 3"), icon("arc-block-ai-answer-next", "chevron-right", 14)])], { width: "fill" }),
    line("arc-block-ai-answer-related", "$arc.space.2", [icon("arc-block-ai-answer-related-icon", "corner-down-right", 16), t("arc-block-ai-answer-related-text", "Pregunta algo relacionado…", { color: "$arc.text-muted", width: "fill" })], { width: "fill", height: 44, padding: [0, 14], radius: "$arc.radius.pill", fill: "$arc.surface-muted" }),
  ],
  { name: "Arc/Block/AiAnswer", reusable: true, width: 720, padding: "$arc.space.8", fill: "$arc.background" },
);

export const ARC_AI_BLOCKS = { composer, aiChat, sidePanel, modelPicker, agentTasks, agentApprovals, knowledgeBase, aiAnswer };
