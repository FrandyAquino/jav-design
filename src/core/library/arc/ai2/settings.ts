import type { JavNode } from "../../../model/types.ts";
import { siteMark } from "../aiTools.ts";
import { button, use } from "../blocks/shell.ts";
import { col, icon, line, medium, small, t } from "../parts.ts";
import { bar, card, chip, component, dot, head, mono, roundButton, spacer } from "./common.ts";

/**
 * Widgets de IA de Arc (Pro), en reposo: LLM Cost Calculator, Provider Keys, Connector Setup, Install Snippet,
 * AI Workflow, Ticket Router y Ask Your Data. Dibujados a partir de su descripción, sin su código.
 */

// [modelo, color, coste mensual en €]: ya ordenados de más barato a más caro.
const MODELS: [string, string, number][] = [
  ["Gemini Flash", "$arc.code.type", 86],
  ["Haiku 4.5", "$arc.code.function", 142],
  ["GPT-5 mini", "$arc.foreground", 168],
  ["Mistral Medium", "$arc.code.number", 231],
  ["Sonnet 4.5", "$arc.code.function", 498],
  ["Gemini Pro", "$arc.code.type", 610],
  ["GPT-5", "$arc.foreground", 702],
  ["Opus 4.5", "$arc.code.function", 1240],
];
// Con separador de miles también en cuatro cifras (toLocaleString de es-ES no lo pone).
const euros = (n: number) => `${String(n).replace(/\B(?=(\d{3})+$)/g, ".")} €`;

const llmCostCalculator = component("arc-llm-cost-calculator", "Arc/LlmCostCalculator", 520, [
  head("arc-llm-cost-calculator-head", "Coste mensual estimado", "Con caché de prompts, 30 días al mes"),
  line("arc-llm-cost-calculator-controls", "$arc.space.4", [
    use("arc-llm-cost-calculator-tokens", "arc-slider", { "arc-slider-label": { text: "Tokens por petición" }, "arc-slider-readout": { text: "2.400" }, "arc-slider-fill": { width: 70 } }, { width: "fill" }),
    use("arc-llm-cost-calculator-requests", "arc-slider", { "arc-slider-label": { text: "Peticiones al día" }, "arc-slider-readout": { text: "12.000" }, "arc-slider-fill": { width: 120 } }, { width: "fill" }),
  ], { width: "fill" }),
  use("arc-llm-cost-calculator-cache", "arc-switch", { "arc-switch-label": { text: "Caché de prompts (60 % del prompt repetido)" } }),
  col("arc-llm-cost-calculator-rank", 6, MODELS.map(([name, color, cost], i) =>
    line(`arc-llm-cost-calculator-m${i}`, 10, [
      dot(`arc-llm-cost-calculator-m${i}-dot`, 8, color),
      t(`arc-llm-cost-calculator-m${i}-name`, name, { width: 120, ...(i === 0 ? { fontWeight: "$arc.text.weight.medium" } : { color: "$arc.text-secondary" }) }),
      line(`arc-llm-cost-calculator-m${i}-track`, 0, [bar(`arc-llm-cost-calculator-m${i}-bar`, Math.max(4, Math.round((cost / 1240) * 220)), 8, i === 0 ? "$arc.accent" : "$arc.meter-2")], { width: "fill", height: 8 }),
      mono(`arc-llm-cost-calculator-m${i}-cost`, euros(cost), { width: 64, textAlign: "right", color: i === 0 ? "$arc.foreground" : "$arc.text-secondary" }),
    ], { name, width: "fill" }),
  ), { width: "fill", padding: ["$arc.space.4", 0, 0, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
]);

const keyRow = (id: string, letter: string, color: string, name: string, key: string, badge: [string, string], used: string): JavNode =>
  line(id, "$arc.space.3", [
    siteMark(`${id}-mark`, letter, color, 28),
    col(`${id}-copy`, 2, [medium(`${id}-name`, name), mono(`${id}-key`, key, { color: "$arc.text-secondary" })], { width: "fill" }),
    col(`${id}-meta`, 2, [use(`${id}-badge`, badge[0], { [`${badge[0]}-label`]: { text: badge[1] } }), small(`${id}-used`, used)], { align: "end" }),
    line(`${id}-actions`, 2, [roundButton(`${id}-reveal`, "eye", "$arc.surface", "$arc.text-secondary", 28), roundButton(`${id}-copy-btn`, "copy", "$arc.surface", "$arc.text-secondary", 28), roundButton(`${id}-more`, "ellipsis", "$arc.surface", "$arc.text-secondary", 28)]),
  ], { name, width: "fill", padding: ["$arc.space.3", 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } });

const providerKeys = component("arc-provider-keys", "Arc/ProviderKeys", 600, [
  head("arc-provider-keys-head", "Claves de API", "Tus claves se cifran y solo se usan en tus peticiones.", [button("arc-provider-keys-add", "arc-button-sm", "Añadir clave")]),
  col("arc-provider-keys-list", 0, [
    keyRow("arc-provider-keys-anthropic", "A", "$arc.code.function", "Anthropic", "sk-ant-••••••••••••4f2c", ["arc-badge-success", "Activa"], "Usada hace 2 min"),
    keyRow("arc-provider-keys-openai", "O", "$arc.foreground", "OpenAI", "sk-proj-••••••••••9a1e", ["arc-badge-warning", "Caduca en 6 días"], "Usada ayer"),
    col("arc-provider-keys-form", "$arc.space.3", [
      line("arc-provider-keys-form-head", "$arc.space.3", [siteMark("arc-provider-keys-form-mark", "G", "$arc.code.type", 28), medium("arc-provider-keys-form-title", "Google AI", { width: "fill" }), small("arc-provider-keys-form-step", "Probando la conexión…")], { width: "fill" }),
      use("arc-provider-keys-form-input", "arc-input", { "arc-input-label": { visible: false }, "arc-input-value": { text: "AIzaSyB4-••••••••••••••••Q8", fontFamily: "$arc.font.mono", fontSize: 13 }, "arc-input-hint": { text: "Formato correcto", color: "$arc.success" } }, { width: "fill" }),
      line("arc-provider-keys-form-actions", "$arc.space.2", [spacer("arc-provider-keys-form-spacer"), button("arc-provider-keys-form-cancel", "arc-button-ghost", "Cancelar"), button("arc-provider-keys-form-save", "arc-button-sm", "Probar y guardar")], { width: "fill" }),
    ], { width: "fill", padding: "$arc.space.4", radius: "$arc.radius.control", fill: "$arc.surface-muted" }),
  ], { width: "fill" }),
]);

const connector = (id: string, letter: string, color: string, name: string, sub: string, trailing: JavNode[], extra: JavNode[] = []): JavNode =>
  col(id, 10, [
    line(`${id}-row`, "$arc.space.3", [siteMark(`${id}-mark`, letter, color, 32), col(`${id}-copy`, 2, [medium(`${id}-name`, name), small(`${id}-sub`, sub, { width: "fill" })], { width: "fill" }), ...trailing], { width: "fill" }),
    ...extra,
  ], { name, width: "fill", padding: ["$arc.space.3", 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } });

const connectorSetup = component("arc-connector-setup", "Arc/ConnectorSetup", 520, [
  head("arc-connector-setup-head", "Conecta tus herramientas", "El asistente solo lee lo que autorices."),
  col("arc-connector-setup-list", 0, [
    connector("arc-connector-setup-slack", "S", "$arc.code.keyword", "Slack", "Conectado · 14 canales", [small("arc-connector-setup-slack-off", "Desconectar", { color: "$arc.text-secondary", fontWeight: "$arc.text.weight.medium" })], [
      line("arc-connector-setup-slack-scopes", 6, [chip("arc-connector-setup-slack-s1", "Leer canales", "muted", "check"), chip("arc-connector-setup-slack-s2", "Leer hilos", "muted", "check"), chip("arc-connector-setup-slack-s3", "Ver perfiles", "muted", "check")], { padding: [0, 0, 0, 44], wrap: true }),
    ]),
    connector("arc-connector-setup-drive", "D", "$arc.code.string", "Google Drive", "Primera sincronización · 1.240 de 3.100 archivos", [small("arc-connector-setup-drive-pct", "40 %")], [
      line("arc-connector-setup-drive-track", 0, [bar("arc-connector-setup-drive-fill", 170, 2, "$arc.accent", 0)], { width: "fill", height: 2, fill: "$arc.track" }),
    ]),
    connector("arc-connector-setup-linear", "L", "$arc.code.type", "Linear", "Issues, proyectos y ciclos", [button("arc-connector-setup-linear-btn", "arc-button-secondary", "Conectar", { height: 36 })]),
    connector("arc-connector-setup-notion", "N", "$arc.foreground", "Notion", "Páginas y bases de datos", [button("arc-connector-setup-notion-btn", "arc-button-secondary", "Conectar", { height: 36 })]),
  ], { width: "fill" }),
]);

const step = (id: string, n: number, text: string, code: JavNode[], trailing: JavNode[] = []): JavNode =>
  line(id, "$arc.space.3", [
    line(`${id}-n`, 0, [small(`${id}-n-text`, String(n), { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" })], { width: 24, height: 24, justify: "center", radius: 999, stroke: { color: "$arc.border-strong", width: 1 } }),
    col(`${id}-body`, 8, [medium(`${id}-title`, text), line(`${id}-code`, 0, [...code, spacer(`${id}-code-spacer`), ...trailing], { width: "fill", height: 40, padding: [0, 6, 0, 12], radius: 12, fill: "$arc.surface-muted" })], { width: "fill" }),
  ], { name: text, width: "fill", align: "start" });

const installSnippet = component("arc-install-snippet", "Arc/InstallSnippet", 520, [
  head("arc-install-snippet-head", "Empieza en 30 segundos", "Del paquete a tu primer evento."),
  use("arc-install-snippet-tabs", "arc-segmented", { "arc-segmented-day-label": { text: "Next.js" }, "arc-segmented-week-label": { text: "React" }, "arc-segmented-month-label": { text: "Node" } }),
  step("arc-install-snippet-s1", 1, "Instala el SDK", [mono("arc-install-snippet-s1-a", "npm install ", { color: "$arc.code.keyword" }), mono("arc-install-snippet-s1-b", "@atlas/analytics")], [roundButton("arc-install-snippet-s1-copy", "copy", "$arc.surface-muted", "$arc.text-secondary", 28)]),
  step("arc-install-snippet-s2", 2, "Inicialízalo con tu clave", [mono("arc-install-snippet-s2-a", "init", { color: "$arc.code.function" }), mono("arc-install-snippet-s2-b", "({ apiKey: "), mono("arc-install-snippet-s2-c", "\"atl_live_8f2kQ9…\"", { color: "$arc.code.string" }), mono("arc-install-snippet-s2-d", " })")], [chip("arc-install-snippet-s2-new", "Clave generada", "success", "check")]),
  step("arc-install-snippet-s3", 3, "Envía tu primer evento", [mono("arc-install-snippet-s3-a", "track", { color: "$arc.code.function" }), mono("arc-install-snippet-s3-b", "("), mono("arc-install-snippet-s3-c", "\"registro_completado\"", { color: "$arc.code.string" }), mono("arc-install-snippet-s3-d", ")")]),
]);

// Paso del flujo sobre el raíl: marca, raíl vertical hasta el siguiente paso y texto.
// `rail` es el alto del tramo de raíl bajo la marca: llega hasta la marca del paso siguiente.
const flowStep = (id: string, letter: string, color: string, kind: string, text: string, rail: number, extra: JavNode[] = []): JavNode =>
  line(id, "$arc.space.3", [
    col(`${id}-rail`, 0, [siteMark(`${id}-mark`, letter, color, 26), ...(rail ? [{ id: `${id}-line`, type: "frame" as const, name: "Raíl", width: 1.5, height: rail, fill: "$arc.border" }] : [])], { width: 26, align: "center" }),
    col(`${id}-body`, 4, [small(`${id}-kind`, kind), medium(`${id}-text`, text, { width: "fill" }), ...extra], { width: "fill", padding: [0, 0, rail ? "$arc.space.4" : 0, 0] }),
  ], { name: text, width: "fill", align: "start" });

const aiWorkflow = component("arc-ai-workflow", "Arc/AiWorkflow", 480, [
  head("arc-ai-workflow-head", "Triaje de soporte", "Ejecución de prueba · paso 2 de 5", [chip("arc-ai-workflow-run", "Probando", "accent", "play")]),
  col("arc-ai-workflow-steps", 0, [
    flowStep("arc-ai-workflow-s1", "G", "$arc.code.function", "Disparador · Gmail", "Llega un correo a soporte@atlas.es", 31),
    flowStep("arc-ai-workflow-s2", "C", "$arc.code.number", "Claude", "Clasifica la intención y el tono", 87, [
      col("arc-ai-workflow-s2-out", 2, [mono("arc-ai-workflow-s2-o1", "intención: \"reembolso\"", { color: "$arc.text-secondary" }), mono("arc-ai-workflow-s2-o2", "confianza: 0.92", { color: "$arc.text-secondary" })], { width: "fill", padding: [8, 10], radius: 10, fill: "$arc.surface-muted" }),
    ]),
    flowStep("arc-ai-workflow-s3", "R", "$arc.text-muted", "Rama", "Si la intención es reembolso", 31),
    flowStep("arc-ai-workflow-s4", "S", "$arc.code.keyword", "Slack", "Avisa en #pagos", 31),
    flowStep("arc-ai-workflow-s5", "L", "$arc.code.type", "Linear", "Crea una issue en Facturación", 0),
  ], { width: "fill" }),
  line("arc-ai-workflow-add", 6, [icon("arc-ai-workflow-add-icon", "plus", 14, "$arc.text-secondary"), small("arc-ai-workflow-add-text", "Añadir paso", { color: "$arc.text-secondary", fontWeight: "$arc.text.weight.medium" })], { height: 32, padding: [0, 12], radius: 999, stroke: { color: "$arc.border", width: 1, style: "dashed" } }),
]);

const ticket = (id: string, letter: string, color: string, text: string, initials: string, extra: Partial<JavNode> = {}): JavNode =>
  line(id, 8, [siteMark(`${id}-mark`, letter, color, 18), small(`${id}-text`, text, { color: "$arc.foreground", width: "fill", maxLines: 1 }), use(`${id}-who`, "arc-avatar-sm", { "arc-avatar-sm-initials": { text: initials } }, { width: 24, height: 24 })], { name: text, width: "fill", padding: [6, 8], radius: 12, ...card(12), ...extra });

const lane = (id: string, name: string, count: string, children: JavNode[], extra: Partial<JavNode> = {}): JavNode =>
  col(id, 8, [line(`${id}-head`, 6, [medium(`${id}-name`, name, { fontSize: "$arc.text.size.xs", letterSpacing: 0, width: "fill" }), small(`${id}-count`, count)], { width: "fill" }), ...children], { name, width: "fill", height: "fill", padding: 10, radius: 16, fill: "$arc.surface-muted", ...extra });

const ticketRouter = component("arc-ticket-router", "Arc/TicketRouter", 720, [
  head("arc-ticket-router-head", "Enrutado de tickets", "Clasificados por IA a medida que llegan"),
  line("arc-ticket-router-incoming", "$arc.space.3", [
    siteMark("arc-ticket-router-in-mark", "I", "$arc.code.type", 28),
    col("arc-ticket-router-in-copy", 2, [medium("arc-ticket-router-in-title", "Me habéis cobrado dos veces este mes", { width: "fill" }), small("arc-ticket-router-in-from", "Intercom · Carmen Ortiz · ahora")], { width: "fill" }),
    chip("arc-ticket-router-in-intent", "Facturación", "accent"),
    chip("arc-ticket-router-in-mood", "Molesta", "warning"),
    mono("arc-ticket-router-in-conf", "94 %", { color: "$arc.text-secondary" }),
  ], { width: "fill", padding: 12, radius: 16, fill: "$arc.surface", stroke: { color: "$arc.accent-tint-border", width: 1 } }),
  line("arc-ticket-router-lanes", "$arc.space.2", [
    lane("arc-ticket-router-billing", "Facturación", "3", [ticket("arc-ticket-router-t1", "G", "$arc.code.function", "Factura sin NIF", "AM"), ticket("arc-ticket-router-t2", "Z", "$arc.code.string", "Cambio de plan", "AM")]),
    lane("arc-ticket-router-tech", "Soporte técnico", "1", [ticket("arc-ticket-router-t3", "S", "$arc.code.keyword", "Error 502 al exportar", "RS")]),
    lane("arc-ticket-router-review", "Revisión", "1", [
      ticket("arc-ticket-router-t4", "G", "$arc.code.function", "Descuento ONG", "?", { stroke: { color: "$arc.warning-border", width: 1 } }),
      line("arc-ticket-router-t4-suggest", 4, [small("arc-ticket-router-t4-suggest-text", "62 % · Enviar a Ventas", { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" }), icon("arc-ticket-router-t4-suggest-icon", "arrow-right", 12, "$arc.foreground")], { padding: [0, 4] }),
    ], { stroke: { color: "$arc.warning-border", width: 1, style: "dashed" } }),
  ], { width: "fill" }),
]);

const BARS: [string, number, number][] = [["May", 40, 18], ["Jun", 46, 22], ["Jul", 44, 30], ["Ago", 38, 26], ["Sep", 54, 38], ["Oct", 62, 48]];
const askYourData = component("arc-ask-your-data", "Arc/AskYourData", 520, [
  line("arc-ask-your-data-question", 10, [icon("arc-ask-your-data-q-icon", "sparkles", 16, "$arc.accent"), t("arc-ask-your-data-q-text", "¿Cuántos registros por plan hubo cada mes?", { width: "fill" })], { width: "fill", height: 44, padding: [0, 14], radius: "$arc.radius.control", stroke: { color: "$arc.border-strong", width: 1 } }),
  col("arc-ask-your-data-sql", 4, [
    line("arc-ask-your-data-sql-head", 6, [icon("arc-ask-your-data-sql-icon", "database", 13), small("arc-ask-your-data-sql-title", "SQL · PostgreSQL", { width: "fill" }), small("arc-ask-your-data-sql-rows", "1.284 filas · 84 ms"), icon("arc-ask-your-data-sql-chevron", "chevron-up", 13)], { width: "fill", padding: [0, 0, 4, 0] }),
    line("arc-ask-your-data-sql-1", 0, [mono("arc-ask-your-data-sql-1a", "SELECT ", { color: "$arc.code.keyword" }), mono("arc-ask-your-data-sql-1b", "date_trunc('month', created_at), plan, count(*)")]),
    line("arc-ask-your-data-sql-2", 0, [mono("arc-ask-your-data-sql-2a", "FROM ", { color: "$arc.code.keyword" }), mono("arc-ask-your-data-sql-2b", "signups "), mono("arc-ask-your-data-sql-2c", "GROUP BY ", { color: "$arc.code.keyword" }), mono("arc-ask-your-data-sql-2d", "1, 2")]),
  ], { width: "fill", padding: 12, radius: 14, fill: "$arc.surface-muted" }),
  line("arc-ask-your-data-chart", "$arc.space.4", BARS.map(([m, a, b], i) =>
    col(`arc-ask-your-data-b${i}`, 2, [bar(`arc-ask-your-data-b${i}-pro`, 28, b, "$arc.accent", 4), bar(`arc-ask-your-data-b${i}-free`, 28, a, "$arc.meter-3", 4), small(`arc-ask-your-data-b${i}-m`, m, { padding: [4, 0, 0, 0] })], { name: m, align: "center" }),
  ), { width: "fill", height: 140, align: "end", justify: "between", padding: [0, 8] }),
  line("arc-ask-your-data-insight", 8, [icon("arc-ask-your-data-insight-icon", "sparkles", 14, "$arc.accent"), t("arc-ask-your-data-insight-text", "Los registros Pro casi se triplican desde mayo; octubre es el mejor mes.", { width: "fill", color: "$arc.text-secondary" })], { width: "fill", align: "start" }),
]);

export const ARC_AI2_SETTINGS = { llmCostCalculator, providerKeys, connectorSetup, installSnippet, aiWorkflow, ticketRouter, askYourData };
