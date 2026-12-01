import type { JavNode } from "../../../model/types.ts";
import { siteMark } from "../aiTools.ts";
import { button, heading, use } from "../blocks/shell.ts";
import { col, icon, line, medium, SHADOW_RAISED, small, t } from "../parts.ts";
import { at, bar, card, chip, dot, head, iconBox, mono, para, spacer, stage } from "./common.ts";

/**
 * Bloques de IA de Arc (Pro), en reposo: Agent Run, Research Run, Model Arena, Document Extract,
 * Agent Routines y AI Insight Card. Compuestos con instancias del kit y de los widgets de IA.
 */

const block = (id: string, name: string, width: number, children: JavNode[], extra: Partial<JavNode> = {}): JavNode =>
  col(id, "$arc.space.5", children, { name, reusable: true, width, padding: "$arc.space.6", ...card("$arc.radius.surface"), shadow: SHADOW_RAISED, ...extra });

const doneStep = (id: string, text: string): JavNode => line(id, 10, [icon(`${id}-icon`, "circle-check", 16, "$arc.success"), t(`${id}-text`, text, { color: "$arc.text-secondary", width: "fill" })], { name: text, width: "fill" });
const diffLine = (id: string, kind: "add" | "del" | "ctx", code: string): JavNode =>
  line(id, 10, [mono(`${id}-sign`, kind === "add" ? "+" : kind === "del" ? "−" : " ", { width: 10, color: kind === "add" ? "$arc.success" : kind === "del" ? "$arc.danger" : "$arc.text-muted" }), mono(`${id}-code`, code, { width: "fill" })], {
    name: "Línea", width: "fill", height: 24, padding: [0, 12], ...(kind === "ctx" ? {} : { fill: kind === "add" ? "$arc.success-subtle" : "$arc.danger-subtle" }),
  });
const fileHead = (id: string, name: string, plus: string, minus: string, open: boolean): JavNode =>
  line(id, 8, [icon(`${id}-chevron`, open ? "chevron-down" : "chevron-right", 14), mono(`${id}-name`, name, { width: "fill" }), mono(`${id}-plus`, plus, { color: "$arc.success" }), mono(`${id}-minus`, minus, { color: "$arc.danger" })], { name, width: "fill", height: 36, padding: [0, 12], ...(open ? { stroke: { color: "$arc.border-subtle", width: 1, sides: ["bottom"] } } : { stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }) });

const agentRun = block("arc-block-agent-run", "Arc/Block/AgentRun", 600, [
  line("arc-block-agent-run-head", "$arc.space.3", [
    siteMark("arc-block-agent-run-mark", "C", "$arc.code.function", 32),
    col("arc-block-agent-run-copy", 2, [medium("arc-block-agent-run-title", "Añadir filtros a la tabla de facturas"), small("arc-block-agent-run-sub", "Agente de código · jav/atlas · rama feat/filtros")], { width: "fill" }),
    mono("arc-block-agent-run-timer", "2:14", { color: "$arc.text-secondary" }),
  ], { width: "fill" }),
  col("arc-block-agent-run-steps", 10, [
    doneStep("arc-block-agent-run-s1", "Leí InvoiceTable.tsx y useInvoices.ts"),
    use("arc-block-agent-run-tool", "arc-tool-call", { "arc-tool-call-mark-icon": { icon: "terminal" }, "arc-tool-call-verb": { text: "Ejecutó" }, "arc-tool-call-query": { text: "npm test -- invoices" }, "arc-tool-call-state-text": { text: "12 pruebas · 4,1 s" } }, { width: "fill" }),
    line("arc-block-agent-run-live", 10, [dot("arc-block-agent-run-live-dot", 8, "$arc.accent"), medium("arc-block-agent-run-live-text", "Esperando tu aprobación para escribir 2 archivos", { width: "fill" })], { width: "fill", padding: [0, 4] }),
  ], { width: "fill" }),
  col("arc-block-agent-run-diff", 0, [
    fileHead("arc-block-agent-run-f1", "src/billing/InvoiceTable.tsx", "+3", "−1", true),
    col("arc-block-agent-run-f1-lines", 0, [
      diffLine("arc-block-agent-run-d1", "ctx", "const rows = useInvoices();"),
      diffLine("arc-block-agent-run-d2", "del", "const [status, setStatus] = useState(\"all\");"),
      diffLine("arc-block-agent-run-d3", "add", "const [status, setStatus] = useQueryState(\"status\");"),
      diffLine("arc-block-agent-run-d4", "add", "const [plan, setPlan] = useQueryState(\"plan\");"),
    ], { width: "fill", padding: [6, 0] }),
    fileHead("arc-block-agent-run-f2", "src/billing/filters.ts", "+18", "−0", false),
  ], { width: "fill", radius: 16, clip: true, stroke: { color: "$arc.border", width: 1 } }),
  line("arc-block-agent-run-actions", "$arc.space.2", [small("arc-block-agent-run-note", "No se escribe nada hasta que apruebes.", { width: "fill" }), button("arc-block-agent-run-back", "arc-button-secondary", "Pedir cambios"), button("arc-block-agent-run-approve", "arc-button", "Aprobar y escribir")], { width: "fill" }),
]);

const source = (id: string, letter: string, color: string, domain: string, on = false): JavNode =>
  line(id, 6, [siteMark(`${id}-mark`, letter, color, 16), small(`${id}-domain`, domain, { color: on ? "$arc.foreground" : "$arc.text-secondary" })], { name: domain, height: 28, padding: [0, 10, 0, 6], radius: 999, ...(on ? { fill: "$arc.accent-tint", stroke: { color: "$arc.accent-tint-border", width: 1 } } : { stroke: { color: "$arc.border", width: 1 } }) });

const researchRun = block("arc-block-research-run", "Arc/Block/ResearchRun", 600, [
  heading("arc-block-research-run-question", "¿Qué subvenciones hay para digitalizar una pyme en Aragón en 2026?", "$arc.text.size.lg"),
  col("arc-block-research-run-plan", 8, [
    small("arc-block-research-run-plan-label", "Búsquedas · 3 de 3", { fontWeight: "$arc.text.weight.medium" }),
    line("arc-block-research-run-plan-chips", 6, [chip("arc-block-research-run-q1", "Kit Digital 2026", "muted", "check"), chip("arc-block-research-run-q2", "ayudas IAF Aragón", "muted", "check"), chip("arc-block-research-run-q3", "plazos convocatoria", "muted", "check")], { width: "fill", wrap: true }),
  ], { width: "fill" }),
  col("arc-block-research-run-sources", 8, [
    small("arc-block-research-run-sources-label", "Leídas 9 fuentes", { fontWeight: "$arc.text.weight.medium" }),
    line("arc-block-research-run-sources-row", 6, [source("arc-block-research-run-s1", "A", "$arc.code.type", "acelerapyme.gob.es", true), source("arc-block-research-run-s2", "I", "$arc.code.string", "iaf.es"), source("arc-block-research-run-s3", "B", "$arc.code.function", "boa.aragon.es")], { width: "fill", wrap: true }),
  ], { width: "fill" }),
  col("arc-block-research-run-answer", 8, [
    para("arc-block-research-run-a1", "Tienes dos vías compatibles entre sí. El Kit Digital sigue abierto para empresas de 0 a 49 empleados, con bonos de 2.000 a 12.000 € según el tamaño."),
    line("arc-block-research-run-a2", 8, [para("arc-block-research-run-a2-text", "El IAF suma una línea propia de hasta el 50 % del proyecto, con plazo hasta el 30 de noviembre."), chip("arc-block-research-run-a2-cite", "1", "accent", undefined, 20)], { width: "fill", padding: [4, 8], radius: 8, fill: "$arc.accent-subtle", align: "start" }),
  ], { width: "fill" }),
]);

const answer = (id: string, labelText: string, lines: [string, string], streaming: boolean): JavNode =>
  col(id, "$arc.space.3", [
    line(`${id}-head`, 8, [chip(`${id}-label`, labelText, "outline", "eye-off"), spacer(`${id}-spacer`), small(`${id}-tokens`, streaming ? "Escribiendo…" : "Terminado")], { width: "fill" }),
    para(`${id}-p1`, lines[0]),
    para(`${id}-p2`, lines[1], streaming ? { color: "$arc.text-muted" } : {}),
  ], { width: "fill", height: "fill", padding: "$arc.space.4", radius: "$arc.radius.control", fill: "$arc.surface-muted" });

const modelArena = block("arc-block-model-arena", "Arc/Block/ModelArena", 680, [
  line("arc-block-model-arena-prompt", 0, [line("arc-block-model-arena-bubble", 0, [t("arc-block-model-arena-prompt-text", "Explica qué es un índice de base de datos a alguien de marketing.")], { padding: [10, 16], radius: 20, fill: "$arc.surface-muted" })], { width: "fill", justify: "end" }),
  line("arc-block-model-arena-answers", "$arc.space.3", [
    answer("arc-block-model-arena-a", "Modelo A", ["Es como el índice de un libro: en vez de leer todas las páginas, saltas directo a la que buscas.", "Por eso las consultas van rápidas aunque haya millones de filas."], false),
    answer("arc-block-model-arena-b", "Modelo B", ["Piensa en una agenda ordenada por apellido. Encontrar a alguien es inmediato…", "…pero cada contacto nuevo hay que colocarlo en su sitio"], true),
  ], { width: "fill" }),
  line("arc-block-model-arena-vote", "$arc.space.2", [
    button("arc-block-model-arena-vote-a", "arc-button-secondary", "A es mejor", { width: "fill" }),
    button("arc-block-model-arena-vote-tie", "arc-button-ghost", "Empate"),
    button("arc-block-model-arena-vote-b", "arc-button-secondary", "B es mejor", { width: "fill" }),
  ], { width: "fill" }),
  line("arc-block-model-arena-reveal", 6, [icon("arc-block-model-arena-reveal-icon", "lock", 13), small("arc-block-model-arena-reveal-text", "Verás qué modelo escribió cada respuesta después de votar.")], { width: "fill", justify: "center" }),
]);

// Página del PDF: líneas de texto como barras y la región de origen del valor activo.
const PAGE_LINES = [120, 200, 180, 160, 200, 140];
const FIELDS: [string, string, string, boolean][] = [["Proveedor", "texto", "Suministros Ebro S.L.", false], ["NIF", "texto", "B50123456", false], ["Fecha", "fecha", "14/10/2026", false], ["Total", "importe", "1.842,50 €", true], ["Vencimiento", "fecha", "", false]];
const documentExtract = block("arc-block-document-extract", "Arc/Block/DocumentExtract", 680, [
  head("arc-block-document-extract-head", "factura-0457.pdf", "Extrayendo con Sonnet · 4 de 5 campos", [use("arc-block-document-extract-badge", "arc-badge-info", { "arc-badge-info-label": { text: "Leyendo" } })]),
  line("arc-block-document-extract-body", "$arc.space.5", [
    stage("arc-block-document-extract-page", 240, 300, [
      at(bar("arc-block-document-extract-logo", 60, 14, "$arc.border-strong", 4), 20, 20),
      ...PAGE_LINES.map((w, i) => at(bar(`arc-block-document-extract-l${i}`, w, 6, "$arc.border", 3), 20, 56 + i * 18)),
      line("arc-block-document-extract-source", 0, [mono("arc-block-document-extract-source-text", "TOTAL  1.842,50 €", { color: "$arc.accent-strong" })], { x: 92, y: 236, width: 132, height: 28, justify: "center", radius: 6, fill: "$arc.accent-subtle", stroke: { color: "$arc.accent", width: 1.5 } }),
    ], { radius: 12, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RAISED }),
    col("arc-block-document-extract-fields", 6, FIELDS.map(([name, type, value, on], i) =>
      line(`arc-block-document-extract-f${i}`, 8, [
        small(`arc-block-document-extract-f${i}-name`, name, { color: "$arc.text-secondary", width: 90 }),
        mono(`arc-block-document-extract-f${i}-type`, type, { color: "$arc.text-muted", width: 56 }),
        value ? t(`arc-block-document-extract-f${i}-value`, value, { width: "fill", ...(on ? { fontWeight: "$arc.text.weight.medium" } : {}) }) : bar(`arc-block-document-extract-f${i}-skeleton`, 110, 10, "$arc.surface-muted", 4),
      ], { name, width: "fill", height: 40, padding: [0, 12], radius: 12, ...(on ? { fill: "$arc.accent-tint", stroke: { color: "$arc.accent-tint-border", width: 1 } } : { stroke: { color: "$arc.border-subtle", width: 1 } }) }),
    ), { width: "fill" }),
  ], { width: "fill", align: "start" }),
]);

const routine = (id: string, glyph: string, sentence: string, meta: string, app: [string, string], on: boolean): JavNode =>
  line(id, "$arc.space.3", [
    iconBox(`${id}-icon`, glyph, 36, "$arc.surface-muted", on ? "$arc.foreground" : "$arc.text-muted", 12),
    col(`${id}-copy`, 4, [t(`${id}-sentence`, sentence, { width: "fill", ...(on ? {} : { color: "$arc.text-secondary" }) }), line(`${id}-meta`, 6, [siteMark(`${id}-app`, app[0], app[1], 16), small(`${id}-meta-text`, meta)])], { width: "fill" }),
    use(`${id}-switch`, on ? "arc-switch" : "arc-switch-off", { [on ? "arc-switch-label" : "arc-switch-off-label"]: { visible: false } }),
  ], { name: sentence, width: "fill", padding: ["$arc.space.3", 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } });

const agentRoutines = block("arc-block-agent-routines", "Arc/Block/AgentRoutines", 600, [
  head("arc-block-agent-routines-head", "Rutinas", "Agentes que trabajan solos, a su hora", [button("arc-block-agent-routines-new", "arc-button-sm", "Nueva rutina")]),
  col("arc-block-agent-routines-list", 0, [
    routine("arc-block-agent-routines-r1", "calendar-clock", "Cada lunes a las 9:00, resume los tickets abiertos de Linear y publícalo en #producto.", "Próxima en 2 d 4 h · Linear → Slack", ["L", "$arc.code.type"], true),
    routine("arc-block-agent-routines-r2", "mail", "Cada día a las 18:00, prepara respuestas a los correos sin contestar de soporte.", "Próxima en 3 h 12 min · Gmail", ["G", "$arc.code.function"], true),
    routine("arc-block-agent-routines-r3", "chart-line", "El día 1 de cada mes, compara ingresos con el mes anterior y envía el informe a dirección.", "En pausa · Stripe → Correo", ["S", "$arc.code.keyword"], false),
  ], { width: "fill" }),
]);

// Sparkline de 10 semanas; las anotaciones 1 y 2 marcan las semanas que explican el cambio.
const SPARK = [30, 34, 32, 38, 36, 44, 52, 50, 60, 68];
const driver = (id: string, name: string, pct: number, on = false): JavNode =>
  line(id, "$arc.space.3", [t(`${id}-name`, name, { width: "fill", ...(on ? { fontWeight: "$arc.text.weight.medium" } : { color: "$arc.text-secondary" }) }), line(`${id}-track`, 0, [bar(`${id}-bar`, Math.round(pct * 1.6), 6, on ? "$arc.accent" : "$arc.meter-2")], { width: 160, height: 6, radius: 999, fill: "$arc.track" }), mono(`${id}-pct`, `+${pct} %`, { width: 44, textAlign: "right" })], { name, width: "fill" });
const marker = (id: string, n: string, x: number, y: number, on: boolean): JavNode =>
  line(id, 0, [small(`${id}-n`, n, { fontSize: 10, color: on ? "$arc.accent-foreground" : "$arc.foreground", fontWeight: "$arc.text.weight.medium" })], { x, y, width: 18, height: 18, justify: "center", radius: 999, ...(on ? { fill: "$arc.accent" } : { fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } }) });

const aiInsightCard = block("arc-block-ai-insight-card", "Arc/Block/AiInsightCard", 480, [
  line("arc-block-ai-insight-card-kpi", "$arc.space.3", [col("arc-block-ai-insight-card-kpi-copy", 2, [small("arc-block-ai-insight-card-kpi-label", "Ingresos recurrentes"), heading("arc-block-ai-insight-card-kpi-value", "48.200 €", "$arc.text.size.2xl")], { width: "fill" }), chip("arc-block-ai-insight-card-delta", "+12,4 %", "success", "trending-up", 26)], { width: "fill", align: "start" }),
  stage("arc-block-ai-insight-card-spark", 432, 92, [
    ...SPARK.map((h, i) => at(bar(`arc-block-ai-insight-card-b${i}`, 32, h, i >= 6 ? "$arc.accent" : "$arc.meter-3", 6), i * 44, 92 - h)),
    marker("arc-block-ai-insight-card-m1", "1", 271, 92 - 52 - 22, true),
    marker("arc-block-ai-insight-card-m2", "2", 359, 92 - 60 - 22, false),
  ]),
  line("arc-block-ai-insight-card-why", 8, [icon("arc-block-ai-insight-card-why-icon", "sparkles", 15, "$arc.accent"), para("arc-block-ai-insight-card-why-text", "Sube sobre todo por el plan Equipo: desde que salió la integración con Slack se pasan más cuentas Pro.")], { width: "fill", align: "start" }),
  col("arc-block-ai-insight-card-drivers", 10, [driver("arc-block-ai-insight-card-d1", "Mejoras Pro → Equipo", 58, true), driver("arc-block-ai-insight-card-d2", "Nuevas altas", 29), driver("arc-block-ai-insight-card-d3", "Menos bajas", 13)], { width: "fill" }),
  line("arc-block-ai-insight-card-follow", 6, [chip("arc-block-ai-insight-card-q1", "¿Qué equipos se pasaron?", "outline", "corner-down-right", 28), chip("arc-block-ai-insight-card-q2", "Compara con el T3", "outline", "corner-down-right", 28)], { width: "fill", wrap: true }),
]);

export const ARC_AI2_BLOCKS_A = { agentRun, researchRun, modelArena, documentExtract, agentRoutines, aiInsightCard };
