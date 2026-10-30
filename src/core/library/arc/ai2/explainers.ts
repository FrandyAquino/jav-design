import type { JavNode } from "../../../model/types.ts";
import { siteMark } from "../aiTools.ts";
import { col, icon, line, medium, small, t } from "../parts.ts";
import { at, bar, card, chip, component, dot, head, hline, mono, nodeBox, stage, vline } from "./common.ts";

/**
 * Ilustraciones explicativas de IA de Arc (Pro), en un fotograma: Agent Loop, Mixture of Experts,
 * Speculative Decoding, Prompt Cache y Reasoning Tree. Dibujadas a partir de su descripción, sin su código.
 */

const ACCENT = "$arc.accent";

// Pista circular de 220 px centrada en (210, 150), con tres estaciones y la cabeza brillante en -30°.
const agentLoop = component("arc-agent-loop", "Arc/AgentLoop", 460, [
  head("arc-agent-loop-head", "El bucle del agente", "Iteración 3 · comprobando el resultado"),
  stage("arc-agent-loop-stage", 420, 260, [
    at(dot("arc-agent-loop-track", 220, "$arc.surface", { stroke: { color: "$arc.border-strong", width: 1.5 } }), 100, 30),
    col("arc-agent-loop-model", 4, [icon("arc-agent-loop-model-icon", "sparkles", 20, "$arc.background"), small("arc-agent-loop-model-text", "Modelo", { color: "$arc.background", fontWeight: "$arc.text.weight.medium" })], { x: 166, y: 96, width: 88, height: 88, align: "center", justify: "center", radius: 999, fill: "$arc.foreground" }),
    at(nodeBox("arc-agent-loop-gather", "search", "Reunir contexto", 150), 135, 14),
    at(nodeBox("arc-agent-loop-act", "wrench", "Actuar", 110), 270, 180),
    at(nodeBox("arc-agent-loop-verify", "circle-check", "Verificar", 110, { fill: "$arc.accent-tint", stroke: { color: "$arc.accent-tint-border", width: 1 } }, "$arc.accent-strong"), 40, 180),
    at(dot("arc-agent-loop-trail", 8, "$arc.accent", { opacity: 0.4 }), 143, 46),
    at(dot("arc-agent-loop-head-dot", 14, ACCENT, { stroke: { color: "$arc.surface", width: 3, align: "outside" } }), 108, 78),
  ]),
  line("arc-agent-loop-legend", "$arc.space.2", [chip("arc-agent-loop-n", "Repetir hasta que pase", "outline", "repeat")]),
], { align: "center" });

const EXPERTS: [string, string, boolean][] = [["E1 · Sintaxis", "0,02", false], ["E2 · Código", "0,01", false], ["E3 · Geografía", "0,62", true], ["E4 · Matemáticas", "0,02", false], ["E5 · Historia", "0,31", true], ["E6 · Diálogo", "0,02", false]];
const arrow = (id: string) => line(id, 0, [icon(`${id}-icon`, "arrow-right", 16, ACCENT)], {});

const mixtureOfExperts = component("arc-mixture-of-experts", "Arc/MixtureOfExperts", 600, [
  head("arc-mixture-of-experts-head", "Mezcla de expertos", "El router elige los 2 mejores expertos para cada token"),
  line("arc-mixture-of-experts-flow", "$arc.space.3", [
    col("arc-mixture-of-experts-token", 6, [small("arc-mixture-of-experts-token-label", "Token"), line("arc-mixture-of-experts-token-box", 0, [medium("arc-mixture-of-experts-token-text", "Lisboa")], { height: 36, padding: [0, 12], radius: 10, ...card(10) })], { align: "center" }),
    arrow("arc-mixture-of-experts-a1"),
    col("arc-mixture-of-experts-experts", 4, [
      line("arc-mixture-of-experts-router", 6, [icon("arc-mixture-of-experts-router-icon", "split", 14, "$arc.text-secondary"), small("arc-mixture-of-experts-router-text", "Router · puntuación", { fontWeight: "$arc.text.weight.medium" })], { padding: [0, 0, 4, 0] }),
      ...EXPERTS.map(([name, score, on], i) => line(`arc-mixture-of-experts-e${i}`, 8, [t(`arc-mixture-of-experts-e${i}-name`, name, { width: "fill", ...(on ? { fontWeight: "$arc.text.weight.medium" } : { color: "$arc.text-muted" }) }), mono(`arc-mixture-of-experts-e${i}-score`, score, { color: on ? "$arc.accent-strong" : "$arc.text-muted" })], { name, width: 200, height: 30, padding: [0, 10], radius: 9, ...(on ? { fill: "$arc.accent-tint", stroke: { color: "$arc.accent-tint-border", width: 1 } } : {}) })),
    ]),
    arrow("arc-mixture-of-experts-a2"),
    col("arc-mixture-of-experts-out", 6, [small("arc-mixture-of-experts-out-label", "Salida combinada"), mono("arc-mixture-of-experts-out-formula", "0,62·E3 + 0,31·E5", { color: "$arc.foreground" }), small("arc-mixture-of-experts-out-note", "Solo 2 de 6 expertos trabajan")], { width: "fill", padding: 12, radius: 14, fill: "$arc.surface-muted" }),
  ], { width: "fill" }),
]);

type Tok = [string, "ok" | "bad" | "draft"];
const token = (id: string, [text, state]: Tok): JavNode =>
  line(id, 4, [...(state === "draft" ? [] : [icon(`${id}-icon`, state === "ok" ? "check" : "x", 12, state === "ok" ? "$arc.success" : "$arc.danger")]), mono(`${id}-text`, text, { color: state === "bad" ? "$arc.danger" : "$arc.foreground", ...(state === "bad" ? { textDecoration: "line-through" } : {}) })], {
    name: text, height: 28, padding: [0, 8], radius: 8,
    ...(state === "ok" ? { fill: "$arc.success-subtle" } : state === "bad" ? { fill: "$arc.danger-subtle" } : { stroke: { color: "$arc.border-strong", width: 1, style: "dashed" } }),
  });
const DRAFT = ["es", "Madrid", ",", "una", "ciudad"];
const specRow = (id: string, mark: [string, string], labelText: string, sub: string, tokens: JavNode[]): JavNode =>
  line(id, "$arc.space.3", [line(`${id}-who`, 8, [siteMark(`${id}-mark`, mark[0], mark[1], 22), col(`${id}-copy`, 0, [medium(`${id}-label`, labelText, { fontSize: "$arc.text.size.xs", letterSpacing: 0 }), small(`${id}-sub`, sub)])], { width: 150 }), line(`${id}-tokens`, 6, tokens, { width: "fill", wrap: true })], { name: labelText, width: "fill" });

const speculativeDecoding = component("arc-speculative-decoding", "Arc/SpeculativeDecoding", 600, [
  head("arc-speculative-decoding-head", "Decodificación especulativa", "Un modelo rápido adivina y el grande verifica en una pasada"),
  specRow("arc-speculative-decoding-draft", ["H", "$arc.code.type"], "Borrador", "Modelo rápido", DRAFT.map((w, i) => token(`arc-speculative-decoding-d${i}`, [w, "draft"]))),
  specRow("arc-speculative-decoding-check", ["O", "$arc.code.function"], "Verificación", "Modelo objetivo", DRAFT.map((w, i) => token(`arc-speculative-decoding-c${i}`, [w, i < 4 ? "ok" : "bad"]))),
  line("arc-speculative-decoding-answer", 6, [t("arc-speculative-decoding-answer-text", "La capital de España es Madrid, una", { color: "$arc.text-secondary" }), line("arc-speculative-decoding-answer-new", 0, [medium("arc-speculative-decoding-answer-new-text", "gran", { color: "$arc.accent-strong" })], { padding: [0, 4], radius: 5, fill: "$arc.accent-subtle" })], { width: "fill", padding: 12, radius: 12, fill: "$arc.surface-muted" }),
  line("arc-speculative-decoding-stats", "$arc.space.3", [chip("arc-speculative-decoding-accepted", "4 de 5 aceptados", "success", "check"), chip("arc-speculative-decoding-speed", "2,4× más rápido", "accent", "zap")]),
]);

// Cada petición: prefijo compartido (tamaño en px) y parte nueva.
const REQUESTS: [string, string, "write" | "read", string][] = [["Petición 1", "Escribe en caché", "write", "0,042 $"], ["Petición 2", "Lee de caché", "read", "0,006 $"], ["Petición 3", "Lee de caché", "read", "0,007 $"]];
const promptCache = component("arc-prompt-cache", "Arc/PromptCache", 560, [
  head("arc-prompt-cache-head", "Caché de prompts", "El prefijo común se guarda una vez y se reutiliza"),
  col("arc-prompt-cache-rows", "$arc.space.3", REQUESTS.map(([name, sub, kind, cost], i) =>
    line(`arc-prompt-cache-r${i}`, "$arc.space.3", [
      col(`arc-prompt-cache-r${i}-who`, 0, [medium(`arc-prompt-cache-r${i}-name`, name, { fontSize: "$arc.text.size.xs", letterSpacing: 0 }), small(`arc-prompt-cache-r${i}-sub`, sub)], { width: 110 }),
      line(`arc-prompt-cache-r${i}-bar`, 2, [
        bar(`arc-prompt-cache-r${i}-prefix`, 220, 20, kind === "write" ? "$arc.meter-2" : "$arc.accent", 6),
        bar(`arc-prompt-cache-r${i}-new`, [48, 64, 36][i], 20, "$arc.meter-4", 6),
      ], { width: "fill" }),
      mono(`arc-prompt-cache-r${i}-cost`, cost, { width: 60, textAlign: "right" }),
    ], { name, width: "fill" }),
  ), { width: "fill" }),
  line("arc-prompt-cache-legend", "$arc.space.4", [
    line("arc-prompt-cache-k1", 6, [bar("arc-prompt-cache-k1-sw", 10, 10, "$arc.meter-2", 3), small("arc-prompt-cache-k1-t", "Escritura")]),
    line("arc-prompt-cache-k2", 6, [bar("arc-prompt-cache-k2-sw", 10, 10, ACCENT, 3), small("arc-prompt-cache-k2-t", "Lectura (−90 %)")]),
    line("arc-prompt-cache-k3", 6, [bar("arc-prompt-cache-k3-sw", 10, 10, "$arc.meter-4", 3), small("arc-prompt-cache-k3-t", "Tokens nuevos")]),
  ], { width: "fill", padding: [0, 0, 0, 122] }),
  line("arc-prompt-cache-total", "$arc.space.3", [medium("arc-prompt-cache-total-label", "Ahorro acumulado", { width: "fill" }), chip("arc-prompt-cache-total-cost", "−68 % coste", "success"), chip("arc-prompt-cache-total-time", "−1,9 s", "success")], { width: "fill", padding: ["$arc.space.3", 0, 0, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
]);

const thought = (id: string, x: number, y: number, w: number, text: string, score: string, state: "best" | "ok" | "weak" | "answer" = "ok"): JavNode =>
  line(id, 6, [small(`${id}-text`, text, { color: state === "answer" ? "$arc.accent-foreground" : "$arc.foreground", width: "fill", maxLines: 1 }), ...(score ? [mono(`${id}-score`, score, { fontSize: 11, color: state === "answer" ? "$arc.accent-foreground" : state === "best" ? "$arc.accent-strong" : "$arc.text-muted" })] : [])], {
    name: text, x, y, width: w, height: 36, padding: [0, 10], radius: 10,
    ...(state === "answer" ? { fill: ACCENT } : state === "best" ? { fill: "$arc.accent-tint", stroke: { color: "$arc.accent", width: 1 } } : card(10)),
    ...(state === "weak" ? { opacity: 0.4 } : {}),
  });

const reasoningTree = component("arc-reasoning-tree", "Arc/ReasoningTree", 560, [
  head("arc-reasoning-tree-head", "Árbol de pensamientos", "Puntúa candidatos, poda las ramas débiles y amplía las mejores"),
  stage("arc-reasoning-tree-stage", 520, 262, [
    thought("arc-reasoning-tree-root", 120, 0, 280, "¿Cuántas cajas caben en el camión?", "", "ok"),
    vline("arc-reasoning-tree-l1", 259, 36, 22, ACCENT),
    hline("arc-reasoning-tree-l2", 75, 58, 371),
    vline("arc-reasoning-tree-l3", 75, 58, 22), vline("arc-reasoning-tree-l4", 259, 58, 22, ACCENT), vline("arc-reasoning-tree-l5", 445, 58, 22),
    thought("arc-reasoning-tree-a", 0, 80, 150, "Por peso", "0,41", "weak"),
    thought("arc-reasoning-tree-b", 185, 80, 150, "Por volumen", "0,82", "best"),
    thought("arc-reasoning-tree-c", 370, 80, 150, "Por palés", "0,67"),
    vline("arc-reasoning-tree-l6", 259, 116, 22, ACCENT),
    hline("arc-reasoning-tree-l7", 175, 138, 171),
    vline("arc-reasoning-tree-l8", 175, 138, 22, ACCENT), vline("arc-reasoning-tree-l9", 345, 138, 22),
    thought("arc-reasoning-tree-b1", 100, 160, 150, "Restar huecos", "0,88", "best"),
    thought("arc-reasoning-tree-b2", 270, 160, 150, "Medidas exactas", "0,54", "weak"),
    vline("arc-reasoning-tree-l10", 175, 196, 30, ACCENT),
    thought("arc-reasoning-tree-answer", 85, 226, 180, "Respuesta: 1.240 cajas", "", "answer"),
  ]),
]);

export const ARC_AI2_EXPLAINERS = { agentLoop, mixtureOfExperts, speculativeDecoding, promptCache, reasoningTree };
