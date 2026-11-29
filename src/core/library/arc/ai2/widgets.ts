import type { JavNode } from "../../../model/types.ts";
import { siteMark } from "../aiTools.ts";
import { use } from "../blocks/shell.ts";
import { col, icon, line, medium, SHADOW_RESTING, small, t } from "../parts.ts";
import { at, bar, card, chip, component, dot, head, mono, para, roundButton, spacer, stage } from "./common.ts";

/**
 * Widgets de IA de Arc (Pro), en reposo: Dictation Button, Speech Player, AI Translate, TL;DR Toggle,
 * Smart Form Fill, Enrich Column, AI Spark y AI Mascot. Dibujados a partir de su descripción, sin su código.
 */

// Onda de voz: alturas de las barras en px.
const WAVE = [6, 10, 16, 22, 14, 8, 12, 20, 26, 18, 10, 6, 12, 18, 14, 8, 5, 4];

const dictationButton = col(
  "arc-dictation-button",
  "$arc.space.3",
  [
    line("arc-dictation-button-text", 0, [t("arc-dictation-button-said", "Resume la reunión de ayer y ", { width: "hug" }), t("arc-dictation-button-pending", "manda las tareas a Lucía", { color: "$arc.text-muted" })], { width: "fill", wrap: true, padding: [4, 4, 0, 4] }),
    line("arc-dictation-button-bar", "$arc.space.2", [
      spacer("arc-dictation-button-spacer"),
      line("arc-dictation-button-pill", 10, [
        roundButton("arc-dictation-button-cancel", "x", "$arc.surface", "$arc.text-secondary", 28),
        dot("arc-dictation-button-rec", 8, "$arc.danger"),
        line("arc-dictation-button-wave", 2, WAVE.map((h, i) => bar(`arc-dictation-button-wave-${i}`, 3, h, i < 12 ? "$arc.accent" : "$arc.border-strong")), { height: 28 }),
        mono("arc-dictation-button-timer", "0:07", { color: "$arc.text-secondary" }),
        roundButton("arc-dictation-button-insert", "arrow-up", "$arc.foreground", "$arc.background", 28),
      ], { name: "Grabando", height: 40, padding: [0, 6, 0, 6], radius: "$arc.radius.pill", fill: "$arc.surface-muted" }),
    ], { width: "fill" }),
  ],
  { name: "Arc/DictationButton", reusable: true, width: 460, padding: [14, 12, 12, 14], ...card("$arc.radius.surface"), shadow: SHADOW_RESTING },
);

const speechPlayer = col(
  "arc-speech-player",
  "$arc.space.3",
  [
    para("arc-speech-player-p1", "El plan Equipo os sale más barato: 39 € al mes fijos frente a 72 € con seis asientos Pro."),
    line("arc-speech-player-p2", 0, [
      t("arc-speech-player-p2a", "Además incluye "),
      line("arc-speech-player-word", 0, [t("arc-speech-player-word-text", "facturación", { color: "$arc.accent-strong" })], { padding: [0, 3], radius: 5, fill: "$arc.accent-subtle" }),
      t("arc-speech-player-p2b", " centralizada.", { color: "$arc.text-muted" }),
    ], { width: "fill", wrap: true }),
    line("arc-speech-player-bar", 10, [
      roundButton("arc-speech-player-play", "pause", "$arc.foreground", "$arc.background", 32),
      stage("arc-speech-player-progress", 150, 14, [
        at(bar("arc-speech-player-track", 150, 4, "$arc.track"), 0, 5),
        at(bar("arc-speech-player-fill", 96, 4, "$arc.accent"), 0, 5),
        at(dot("arc-speech-player-thumb", 12, "$arc.control-thumb", { stroke: { color: "$arc.border-strong", width: 1 } }), 90, 1),
      ]),
      mono("arc-speech-player-time", "0:21 / 0:34", { color: "$arc.text-secondary" }),
      spacer("arc-speech-player-spacer"),
      chip("arc-speech-player-speed", "1,25×", "outline"),
      line("arc-speech-player-voice", 4, [small("arc-speech-player-voice-text", "Voz: Lucía", { color: "$arc.text-secondary" }), icon("arc-speech-player-voice-chevron", "chevron-down", 12)]),
    ], { width: "fill", padding: [6, 10, 6, 6], radius: "$arc.radius.pill", stroke: { color: "$arc.border", width: 1 } }),
  ],
  { name: "Arc/SpeechPlayer", reusable: true, width: 460, padding: "$arc.space.4", ...card() },
);

const aiTranslate = component("arc-ai-translate", "Arc/AiTranslate", 440, [
  line("arc-ai-translate-head", 10, [
    use("arc-ai-translate-avatar", "arc-avatar-sm", { "arc-avatar-sm-initials": { text: "MR" } }),
    col("arc-ai-translate-who", 0, [medium("arc-ai-translate-name", "Marco Rossi"), small("arc-ai-translate-time", "Hace 4 min")], { width: "fill" }),
    chip("arc-ai-translate-detected", "Italiano detectado", "muted", "languages"),
  ], { width: "fill" }),
  col("arc-ai-translate-body", 6, [
    para("arc-ai-translate-done", "Hola a todos, el proveedor ha confirmado la entrega para el jueves por la mañana."),
    para("arc-ai-translate-original", "Vi chiedo di controllare gli ordini aperti entro mercoledì sera.", { color: "$arc.text-muted" }),
  ], { width: "fill" }),
  line("arc-ai-translate-foot", "$arc.space.2", [
    line("arc-ai-translate-status", 6, [siteMark("arc-ai-translate-mark", "C", "$arc.code.function", 16), small("arc-ai-translate-status-text", "Traduciendo con Haiku · 1 de 2 frases")], { width: "fill" }),
    small("arc-ai-translate-toggle", "Ver original", { color: "$arc.text-secondary", fontWeight: "$arc.text.weight.medium" }),
    line("arc-ai-translate-lang", 4, [small("arc-ai-translate-lang-text", "Español", { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" }), icon("arc-ai-translate-lang-chevron", "chevron-down", 12)], { height: 28, padding: [0, 10], radius: 999, stroke: { color: "$arc.border", width: 1 } }),
  ], { width: "fill" }),
]);

const point = (id: string, n: number, text: string, ref: string, on = false): JavNode =>
  line(id, 10, [
    small(`${id}-n`, String(n), { color: on ? "$arc.accent-strong" : "$arc.text-muted", fontWeight: "$arc.text.weight.medium", width: 10 }),
    t(`${id}-text`, text, { width: "fill" }),
    chip(`${id}-ref`, ref, on ? "accent" : "outline", "corner-down-right", 22),
  ], { name: text, width: "fill", padding: [8, 10], radius: 12, ...(on ? { fill: "$arc.surface-muted" } : {}) });

const tldrToggle = component("arc-tldr-toggle", "Arc/TldrToggle", 480, [
  col("arc-tldr-toggle-head", 4, [small("arc-tldr-toggle-meta", "Blog de ingeniería · 9 min de lectura"), medium("arc-tldr-toggle-title", "Cómo redujimos a la mitad el coste de nuestra API", { fontSize: "$arc.text.size.lg", width: "fill" })], { width: "fill" }),
  line("arc-tldr-toggle-controls", "$arc.space.3", [
    use("arc-tldr-toggle-mode", "arc-segmented", { "arc-segmented-day-label": { text: "Completo" }, "arc-segmented-week-label": { text: "Resumen" }, "arc-segmented-month-label": { text: "Puntos clave" } }),
    use("arc-tldr-toggle-length", "arc-slider", { "arc-slider-label": { text: "Longitud" }, "arc-slider-readout": { text: "Corta" }, "arc-slider-fill": { width: 40 } }, { width: "fill" }),
  ], { width: "fill", align: "end" }),
  col("arc-tldr-toggle-points", 2, [
    point("arc-tldr-toggle-p1", 1, "Cacheamos el prefijo del sistema y bajó un 41 % el gasto en entrada.", "¶ 3", true),
    point("arc-tldr-toggle-p2", 2, "Las tareas de clasificación pasaron a un modelo pequeño.", "¶ 5"),
    point("arc-tldr-toggle-p3", 3, "Agrupar peticiones nocturnas ahorró otro 12 %.", "¶ 8"),
  ], { width: "fill" }),
]);

type Fill = [string, string, "high" | "low"];
const FORM: Fill[] = [["Nombre", "Lucía Fernández", "high"], ["Empresa", "Ebro Logística", "high"], ["Cargo", "Directora de operaciones", "high"], ["Teléfono", "+34 976 41 82 07", "low"]];
const formField = (id: string, [labelText, value, conf]: Fill): JavNode =>
  col(id, 4, [
    small(`${id}-label`, labelText, { color: "$arc.text-secondary", fontWeight: "$arc.text.weight.medium" }),
    line(`${id}-control`, 8, [t(`${id}-value`, value, { width: "fill", maxLines: 1 }), conf === "low" ? chip(`${id}-review`, "Revisar", "warning", undefined, 20) : dot(`${id}-dot`, 7, "$arc.success")], {
      width: "fill",
      height: 38,
      padding: [0, 10, 0, 12],
      radius: 12,
      fill: "$arc.surface",
      stroke: { color: conf === "low" ? "$arc.warning-border" : "$arc.border-strong", width: 1 },
    }),
  ], { name: labelText, width: "fill" });

const smartFormFill = component("arc-smart-form-fill", "Arc/SmartFormFill", 620, [
  head("arc-smart-form-fill-head", "Nuevo contacto", "Pega una firma o unas notas y lo relleno por ti.", [use("arc-smart-form-fill-undo", "arc-button-ghost", { "arc-button-ghost-label": { text: "Deshacer" } })]),
  line("arc-smart-form-fill-body", "$arc.space.4", [
    col("arc-smart-form-fill-paste", 2, [
      mono("arc-smart-form-fill-paste-1", "Un saludo,", { color: "$arc.text-muted" }),
      line("arc-smart-form-fill-paste-2", 0, [mono("arc-smart-form-fill-paste-2-text", "Lucía Fernández", { color: "$arc.accent-strong" })], { padding: [0, 3], radius: 4, fill: "$arc.accent-subtle" }),
      mono("arc-smart-form-fill-paste-3", "Dir. Operaciones | Ebro Logística", { width: "fill" }),
      mono("arc-smart-form-fill-paste-4", "T. 976 41 82 07 (oficina)", { width: "fill" }),
      mono("arc-smart-form-fill-paste-5", "lfernandez@ebrolog.es", { width: "fill" }),
    ], { width: 220, height: "fill", padding: 12, radius: 14, fill: "$arc.surface-muted" }),
    col("arc-smart-form-fill-form", "$arc.space.3", FORM.map((f, i) => formField(`arc-smart-form-fill-f${i}`, f)), { width: "fill" }),
  ], { width: "fill" }),
]);

type Enrich = [string, "done" | "work" | "fail", string?, string?];
const ENRICH: Enrich[] = [["Holded", "done", "Software de gestión", "holded.com"], ["Glovo", "done", "Reparto a domicilio", "glovoapp.com"], ["Cabify", "work"], ["Lánzate Bilbao", "fail"], ["Factorial", "work"]];
const enrichRow = (id: string, [company, state, value, source]: Enrich, i: number): JavNode =>
  line(id, 0, [
    t(`${id}-company`, company, { width: 150 }),
    line(`${id}-cell`, 8, state === "done"
      ? [t(`${id}-value`, value ?? "", { width: "fill" }), small(`${id}-source`, source ?? "")]
      : state === "work"
        ? [bar(`${id}-shimmer`, i === 2 ? 150 : 110, 10, "$arc.meter-3", 4)]
        : [icon(`${id}-fail-icon`, "circle-alert", 14, "$arc.danger"), small(`${id}-fail`, "Sin resultados", { color: "$arc.danger", width: "fill" }), small(`${id}-retry`, "Reintentar", { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" })],
    { width: "fill", height: "fill", padding: [0, 12], fill: "$arc.accent-tint", stroke: { color: "$arc.accent-tint-border", width: 1, sides: ["left"] } }),
  ], { name: company, width: "fill", height: 40, padding: [0, 0, 0, 14], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } });

const enrichColumn = col(
  "arc-enrich-column",
  0,
  [
    line("arc-enrich-column-head", 0, [
      small("arc-enrich-column-h1", "Empresa", { width: 150, fontWeight: "$arc.text.weight.medium" }),
      line("arc-enrich-column-h2", 6, [icon("arc-enrich-column-h2-icon", "sparkles", 13, "$arc.accent"), small("arc-enrich-column-h2-text", "Sector · «¿A qué se dedica?»", { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium", width: "fill" }), small("arc-enrich-column-h2-count", "2 de 5")], { width: "fill", height: "fill", padding: [0, 12], fill: "$arc.accent-tint", stroke: { color: "$arc.accent-tint-border", width: 1, sides: ["left"] } }),
    ], { width: "fill", height: 40, padding: [0, 0, 0, 14], fill: "$arc.surface-muted" }),
    ...ENRICH.map((r, i) => enrichRow(`arc-enrich-column-r${i}`, r, i)),
  ],
  { name: "Arc/EnrichColumn", reusable: true, width: 520, clip: true, ...card("$arc.radius.control") },
);

// Marca de chispa: cuatro rayos y cuatro diagonales más claras, girados alrededor del centro (48, 48).
const ray = (id: string, w: number, h: number, rotation: number, fill: string): JavNode => ({ id, type: "frame", name: "Rayo", x: 48 - w / 2, y: 48 - h / 2, width: w, height: h, radius: 999, fill, rotation });
const aiSpark = col(
  "arc-ai-spark",
  "$arc.space.4",
  [
    stage("arc-ai-spark-mark", 96, 96, [
      ray("arc-ai-spark-d1", 5, 54, 45, "$arc.meter-3"),
      ray("arc-ai-spark-d2", 5, 54, -45, "$arc.meter-3"),
      ray("arc-ai-spark-v", 9, 88, 0, "$arc.accent"),
      ray("arc-ai-spark-h", 9, 88, 90, "$arc.accent"),
      at(dot("arc-ai-spark-core", 14, "$arc.accent"), 41, 41),
    ]),
    line("arc-ai-spark-states", 4, [chip("arc-ai-spark-s1", "En reposo", "outline"), chip("arc-ai-spark-s2", "Pensando", "accent"), chip("arc-ai-spark-s3", "Escribiendo", "outline"), chip("arc-ai-spark-s4", "Listo", "outline")]),
  ],
  { name: "Arc/AiSpark", reusable: true, align: "center", padding: "$arc.space.6", ...card() },
);

const aiMascot = col(
  "arc-ai-mascot",
  "$arc.space.3",
  [
    stage("arc-ai-mascot-figure", 120, 104, [
      { id: "arc-ai-mascot-body", type: "frame", name: "Cuerpo", x: 18, y: 26, width: 84, height: 72, radius: [40, 40, 34, 34], fill: "$arc.foreground" },
      at(bar("arc-ai-mascot-eye-l", 9, 18, "$arc.background"), 44, 48),
      at(bar("arc-ai-mascot-eye-r", 9, 18, "$arc.background"), 66, 46),
      at(dot("arc-ai-mascot-orbit", 14, "$arc.accent"), 92, 6),
      at(dot("arc-ai-mascot-orbit-trail", 6, "$arc.accent-subtle"), 80, 2),
    ]),
    medium("arc-ai-mascot-state", "Pensando…", { color: "$arc.text-secondary" }),
  ],
  { name: "Arc/AiMascot", reusable: true, width: 200, align: "center", padding: "$arc.space.5", ...card() },
);

export const ARC_AI2_WIDGETS = { dictationButton, speechPlayer, aiTranslate, tldrToggle, smartFormFill, enrichColumn, aiSpark, aiMascot };
