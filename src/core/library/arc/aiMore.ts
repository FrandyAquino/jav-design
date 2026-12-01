import type { JavNode } from "../../model/types.ts";
import { siteMark } from "./aiTools.ts";
import { col, icon, line, medium, SHADOW_FLOATING, small, t } from "./parts.ts";

/**
 * Más widgets de IA de Arc (Pro), en reposo: Meeting Summary, Tone Tuner, PII Redaction, AI Command,
 * Reply Draft, Agent Handoff, Image Generation y Voice Orb. Dibujados a partir de su descripción.
 */

const card = (radius: number | string = "$arc.radius.panel"): Partial<JavNode> => ({ radius, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } });
const mono = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { fontFamily: "$arc.font.mono", fontSize: 12, letterSpacing: 0, ...extra });
const spacer = (id: string): JavNode => ({ id, type: "frame", name: "Hueco", width: "fill", height: 1 });
const face = (id: string, text: string, size = 24): JavNode => ({ id, type: "frame", name: "Avatar", width: size, height: size, layout: "horizontal", align: "center", justify: "center", radius: 999, fill: "$arc.surface-muted", stroke: { color: "$arc.surface", width: 2 }, children: [small(`${id}-t`, text, { fontSize: 10, fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" })] });
const chip = (id: string, text: string, on = false): JavNode =>
  line(id, 0, [t(`${id}-text`, text, { color: on ? "$arc.foreground" : "$arc.text-secondary" })], { name: text, height: 30, padding: [0, 12], radius: 999, ...(on ? { fill: "$arc.accent-tint", stroke: { color: "$arc.accent-tint-border", width: 1 } } : { stroke: { color: "$arc.border", width: 1 } }) });
// `fill` aún tiene el tipo heredado de un color; en ejecución acepta degradados (spec 012).
const gradient = (stops: string[], angle = 135): string => ({ type: "linear", angle, stops }) as unknown as string;

const heading = (id: string, glyph: string, text: string): JavNode => line(id, 6, [icon(`${id}-icon`, glyph, 14), small(`${id}-text`, text, { fontWeight: "$arc.text.weight.medium" })]);
const bullet = (id: string, text: string): JavNode => line(id, 8, [{ id: `${id}-dot`, type: "ellipse", name: "Punto", width: 5, height: 5, fill: "$arc.text-muted" }, t(`${id}-text`, text, { width: "fill" })], { name: text, width: "fill" });
const action = (id: string, text: string, who: string, done = false): JavNode =>
  line(id, 10, [
    { id: `${id}-box`, type: "frame", name: "Marca", width: 16, height: 16, layout: "horizontal", align: "center", justify: "center", radius: 5, ...(done ? { fill: "$arc.control-on" } : { stroke: { color: "$arc.border-strong", width: 1 } }), children: done ? [icon(`${id}-check`, "check", 12, "$arc.control-glyph")] : [] },
    t(`${id}-text`, text, { width: "fill", ...(done ? { color: "$arc.text-muted", textDecoration: "line-through" } : {}) }),
    small(`${id}-who`, who),
  ], { name: text, width: "fill" });

const meetingSummary = col(
  "arc-meeting",
  "$arc.space.4",
  [
    line("arc-meeting-head", "$arc.space.3", [
      siteMark("arc-meeting-mark", "M", "$arc.success", 28),
      col("arc-meeting-title", 0, [medium("arc-meeting-name", "Revisión del sprint 24"), small("arc-meeting-meta", "Google Meet · 34 min")], { width: "fill" }),
      { id: "arc-meeting-people", type: "frame", name: "Asistentes", width: 64, height: 24, layout: "none", children: ["LC", "AM", "JV"].map((x, i) => ({ ...face(`arc-meeting-face-${i}`, x), x: i * 18, y: 0 })) },
    ], { width: "fill" }),
    col("arc-meeting-summary", 6, [heading("arc-meeting-summary-h", "align-left", "Resumen"), t("arc-meeting-summary-text", "El equipo cerró los filtros de facturas y decidió posponer el modo compacto al sprint 25.", { color: "$arc.text-secondary", width: "fill" })], { width: "fill" }),
    col("arc-meeting-decisions", 6, [heading("arc-meeting-decisions-h", "flag", "Decisiones"), bullet("arc-meeting-d1", "Los filtros se guardan en la URL."), bullet("arc-meeting-d2", "El modo compacto pasa al sprint 25.")], { width: "fill" }),
    col("arc-meeting-actions", 8, [heading("arc-meeting-actions-h", "list-checks", "Tareas"), action("arc-meeting-a1", "Escribir pruebas de los filtros", "Andrés", true), action("arc-meeting-a2", "Preparar la demo del viernes", "Lucía")], { width: "fill" }),
    line("arc-meeting-foot", "$arc.space.2", [spacer("arc-meeting-foot-spacer"), { id: "arc-meeting-send", type: "instance", ref: "arc-button-secondary", overrides: { "arc-button-secondary-label": { text: "Enviar a Linear" } } }], { width: "fill" }),
  ],
  { name: "Arc/MeetingSummary", reusable: true, width: 440, padding: "$arc.space.5", ...card() },
);

const toneSlider = (id: string, left: string, right: string, at: number): JavNode =>
  col(id, 6, [
    line(`${id}-labels`, 0, [small(`${id}-left`, left, { width: "fill" }), small(`${id}-right`, right)], { width: "fill" }),
    line(`${id}-track`, 0, [{ id: `${id}-fill`, type: "frame", name: "Relleno", width: at, height: "fill", radius: 999, fill: "$arc.control-fill" }], { width: "fill", height: 6, radius: 999, fill: "$arc.control-track", clip: true }),
  ], { name: `${left} – ${right}`, width: "fill" });

const toneTuner = col(
  "arc-tone",
  "$arc.space.4",
  [
    medium("arc-tone-title", "Tono de la respuesta"),
    toneSlider("arc-tone-formal", "Cercano", "Formal", 110),
    toneSlider("arc-tone-detail", "Breve", "Detallado", 200),
    line("arc-tone-chips", 6, [chip("arc-tone-friendly", "Amable", true), chip("arc-tone-confident", "Seguro"), chip("arc-tone-empathetic", "Empático", true)], { width: "fill", wrap: true }),
    col("arc-tone-reply", 4, [
      t("arc-tone-reply-1", "¡Hola, Marta! Gracias por avisarnos.", { width: "fill" }),
      line("arc-tone-reply-2", 4, [t("arc-tone-reply-2a", "Ya hemos"), line("arc-tone-reply-new", 0, [t("arc-tone-reply-new-text", "devuelto el cobro duplicado")], { padding: [0, 3], radius: 4, fill: "$arc.accent-subtle" }), t("arc-tone-reply-2b", "y lo verás en 3 días.")], { width: "fill", wrap: true }),
    ], { width: "fill", padding: "$arc.space.4", radius: 16, fill: "$arc.surface-muted" }),
  ],
  { name: "Arc/ToneTuner", reusable: true, width: 400, padding: "$arc.space.5", ...card() },
);

const pii = (id: string, original: string, kind: string): JavNode =>
  line(id, 4, [mono(`${id}-original`, original, { color: "$arc.text-muted", textDecoration: "line-through" }), icon(`${id}-arrow`, "arrow-right", 12), line(`${id}-tag`, 0, [mono(`${id}-placeholder`, kind, { color: "$arc.warning" })], { padding: [1, 6], radius: 6, fill: "$arc.warning-subtle" })], { name: kind });

const piiRedaction = col(
  "arc-pii",
  "$arc.space.4",
  [
    line("arc-pii-head", "$arc.space.2", [icon("arc-pii-icon", "shield-check", 16, "$arc.success"), medium("arc-pii-title", "Datos personales ocultos", { width: "fill" }), small("arc-pii-count", "3 encontrados")], { width: "fill" }),
    col("arc-pii-list", 8, [pii("arc-pii-name", "Marta Ruiz", "[NOMBRE_1]"), pii("arc-pii-email", "marta@lumen.io", "[EMAIL_1]"), pii("arc-pii-card", "4242 •••• 4242", "[TARJETA_1]")], { width: "fill" }),
    col("arc-pii-safe", 4, [small("arc-pii-safe-label", "Lo que recibe el modelo", { fontWeight: "$arc.text.weight.medium" }), mono("arc-pii-safe-text", "[NOMBRE_1] ([EMAIL_1]) pide devolver el cobro de [TARJETA_1].", { width: "fill", color: "$arc.text-secondary" })], { width: "fill", padding: "$arc.space.3", radius: 12, fill: "$arc.surface-muted" }),
  ],
  { name: "Arc/PiiRedaction", reusable: true, width: 420, padding: "$arc.space.5", ...card() },
);

const aiCommand = col(
  "arc-ai-command",
  0,
  [
    line("arc-ai-command-input", "$arc.space.3", [icon("arc-ai-command-icon", "sparkles", 18, "$arc.accent"), t("arc-ai-command-query", "¿Por qué bajó la conversión el martes?", { fontSize: "$arc.text.size.base", width: "fill" }), line("arc-ai-command-mode", 0, [small("arc-ai-command-mode-text", "Pregunta", { fontWeight: "$arc.text.weight.medium", color: "$arc.accent-strong" })], { height: 22, padding: [0, 8], radius: 999, fill: "$arc.accent-subtle" })], { width: "fill", height: 56, padding: [0, "$arc.space.5"], stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } }),
    col("arc-ai-command-answer", "$arc.space.3", [
      t("arc-ai-command-answer-text", "El checkout tardó 4 s más tras el despliegue de las 10:20; el 38 % de los pagos se abandonó en ese paso.", { width: "fill", lineHeight: 1.6 }),
      line("arc-ai-command-cites", 6, [1, 2].map((n) => line(`arc-ai-command-cite-${n}`, 0, [small(`arc-ai-command-cite-${n}-t`, `${n}`, { fontWeight: "$arc.text.weight.medium", color: "$arc.accent-strong" })], { height: 18, padding: [0, 5], radius: 5, fill: "$arc.accent-subtle" }))),
    ], { width: "fill", padding: "$arc.space.5" }),
    col("arc-ai-command-next", 2, [
      small("arc-ai-command-next-title", "Siguientes pasos", { fontWeight: "$arc.text.weight.medium" }),
      line("arc-ai-command-next-1", 10, [siteMark("arc-ai-command-next-1-mark", "L", "$arc.code.keyword", 18), t("arc-ai-command-next-1-text", "Crear issue en Linear", { width: "fill" }), small("arc-ai-command-next-1-kbd", "↵")], { width: "fill", height: 38, padding: [0, 10], radius: 12, fill: "$arc.surface-muted" }),
      line("arc-ai-command-next-2", 10, [siteMark("arc-ai-command-next-2-mark", "N", "$arc.foreground", 18), t("arc-ai-command-next-2-text", "Abrir el postmortem en Notion", { width: "fill" })], { width: "fill", height: 38, padding: [0, 10], radius: 12 }),
    ], { width: "fill", padding: [0, "$arc.space.3", "$arc.space.3", "$arc.space.3"] }),
  ],
  { name: "Arc/AiCommand", reusable: true, width: 560, clip: true, radius: "$arc.radius.surface", fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING },
);

const replyDraft = col(
  "arc-reply-draft",
  "$arc.space.4",
  [
    col("arc-reply-draft-received", 4, [line("arc-reply-draft-from", 8, [siteMark("arc-reply-draft-from-mark", "M", "$arc.code.type", 22), medium("arc-reply-draft-from-name", "Marta Ruiz"), small("arc-reply-draft-from-time", "09:12")]), t("arc-reply-draft-received-text", "Hola, ¿podemos mover la llamada del jueves a la tarde?", { color: "$arc.text-secondary", width: "fill" })], { width: "fill", padding: [0, 0, "$arc.space.4", 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["bottom"] } }),
    line("arc-reply-draft-quick", 6, [chip("arc-reply-draft-q1", "Sí, a las 17:00", true), chip("arc-reply-draft-q2", "Mejor el viernes"), chip("arc-reply-draft-q3", "No puedo")], { width: "fill", wrap: true }),
    col("arc-reply-draft-text", 6, [line("arc-reply-draft-ai", 6, [icon("arc-reply-draft-ai-icon", "sparkles", 13, "$arc.accent"), small("arc-reply-draft-ai-text", "Borrador")]), t("arc-reply-draft-body", "¡Claro, Marta! Nos vemos el jueves a las 17:00. Te mando la invitación nueva ahora mismo.", { width: "fill", lineHeight: 1.6 })], { width: "fill", padding: "$arc.space.4", radius: 16, fill: "$arc.surface-muted" }),
    line("arc-reply-draft-actions", "$arc.space.2", [line("arc-reply-draft-tone", 6, [t("arc-reply-draft-tone-text", "Tono: cercano", { color: "$arc.text-secondary" }), icon("arc-reply-draft-tone-chevron", "chevron-down", 14)]), spacer("arc-reply-draft-spacer"), { id: "arc-reply-draft-insert", type: "instance", ref: "arc-button-sm", overrides: { "arc-button-sm-label": { text: "Insertar" } } }], { width: "fill" }),
  ],
  { name: "Arc/ReplyDraft", reusable: true, width: 460, padding: "$arc.space.5", ...card() },
);

const step = (id: string, glyph: string, text: string, color: string, last = false): JavNode =>
  line(id, 10, [
    col(`${id}-rail`, 4, [{ id: `${id}-dot`, type: "frame", name: "Paso", width: 20, height: 20, layout: "horizontal", align: "center", justify: "center", radius: 999, fill: "$arc.surface-muted", children: [icon(`${id}-icon`, glyph, 12, color)] }, ...(last ? [] : [{ id: `${id}-line`, type: "frame" as const, name: "Línea", width: 1, height: "fill" as const, fill: "$arc.border" }])], { width: 20, height: "fill", align: "center" }),
    small(`${id}-text`, text, { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary" }),
  ], { name: text, width: "fill", align: "start", height: last ? 24 : 36 });

const agentHandoff = line(
  "arc-handoff",
  "$arc.space.4",
  [
    col("arc-handoff-steps", 0, [step("arc-handoff-s1", "bot", "IA atendiendo", "$arc.accent"), step("arc-handoff-s2", "arrow-right-left", "Traspaso", "$arc.warning"), step("arc-handoff-s3", "user", "Rosa se unió", "$arc.success", true)], { width: 120 }),
    col("arc-handoff-body", "$arc.space.3", [
      col("arc-handoff-card", 6, [
        line("arc-handoff-card-head", 6, [icon("arc-handoff-card-icon", "arrow-right-left", 14, "$arc.warning"), medium("arc-handoff-card-title", "Te pasamos con una persona", { width: "fill" }), small("arc-handoff-card-wait", "~2 min")], { width: "fill" }),
        t("arc-handoff-card-summary", "Resumen para el equipo: cobro duplicado en octubre; ya verificó la tarjeta y pide el reembolso.", { color: "$arc.text-secondary", width: "fill" }),
      ], { width: "fill", padding: "$arc.space.4", radius: 16, fill: "$arc.warning-subtle", stroke: { color: "$arc.warning-border", width: 1 } }),
      line("arc-handoff-agent", 10, [face("arc-handoff-agent-face", "RS", 28), line("arc-handoff-agent-bubble", 0, [t("arc-handoff-agent-text", "Hola, soy Rosa. Ya veo el cobro duplicado, lo devuelvo ahora.", { width: "fill" })], { width: "fill", padding: [10, 14], radius: "$arc.radius.control", fill: "$arc.surface-muted" })], { width: "fill", align: "start" }),
    ], { width: "fill" }),
  ],
  { name: "Arc/AgentHandoff", reusable: true, width: 520, align: "start", padding: "$arc.space.5", ...card() },
);

// Cuatro resultados: dos terminados (degradados), uno aún en mosaico y uno pendiente con su anillo.
const IMAGES: [string[], string][] = [
  [["#F6C9A8", "#B9A4F4"], "done"],
  [["#9AD3BC", "#3D6CB9"], "done"],
  [["#F2E6C9", "#E08E6D"], "mosaic"],
  [["#D9D9E3", "#A9A9BC"], "pending"],
];

const mosaic = (id: string, colors: string[]): JavNode =>
  col(id, 0, [0, 1, 2, 3].map((r) => line(`${id}-r${r}`, 0, [0, 1, 2, 3].map((c) => ({ id: `${id}-c${r}${c}`, type: "frame" as const, name: "Bloque", width: 45, height: 45, fill: (r + c) % 3 === 0 ? colors[0] : (r * c) % 2 ? colors[1] : "$arc.surface-muted" })))), { name: "Mosaico" });

const imageGeneration = col(
  "arc-image-gen",
  "$arc.space.4",
  [
    line("arc-image-gen-prompt", "$arc.space.2", [icon("arc-image-gen-prompt-icon", "image", 16), t("arc-image-gen-prompt-text", "Un faro al atardecer, ilustración suave", { width: "fill" }), siteMark("arc-image-gen-provider", "F", "$arc.code.keyword", 20)], { width: "fill" }),
    col("arc-image-gen-grid", 8, [0, 1].map((r) =>
      line(`arc-image-gen-row-${r}`, 8, [0, 1].map((c) => {
        const i = r * 2 + c;
        const [colors, state] = IMAGES[i];
        const id = `arc-image-gen-${i}`;
        return {
          id,
          type: "frame" as const,
          name: `Imagen ${i + 1}`,
          width: 180,
          height: 180,
          layout: "horizontal" as const,
          align: "center" as const,
          justify: "center" as const,
          radius: 16,
          clip: true,
          fill: state === "done" ? gradient(colors) : "$arc.surface-muted",
          ...(i === 0 ? { stroke: { color: "$arc.foreground", width: 2 } } : {}),
          children: state === "mosaic" ? [mosaic(`${id}-mosaic`, colors)] : state === "pending" ? [{ id: `${id}-ring`, type: "frame" as const, name: "Progreso", width: 36, height: 36, layout: "horizontal" as const, align: "center" as const, justify: "center" as const, radius: 999, stroke: { color: "$arc.accent", width: 3 }, children: [small(`${id}-pct`, "24%", { fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" })] }] : [],
        };
      })),
    )),
    line("arc-image-gen-actions", "$arc.space.2", [{ id: "arc-image-gen-vary", type: "instance", ref: "arc-button-secondary", overrides: { "arc-button-secondary-label": { text: "Variar" } } }, spacer("arc-image-gen-spacer"), { id: "arc-image-gen-upscale", type: "instance", ref: "arc-button-sm", overrides: { "arc-button-sm-label": { text: "Ampliar ×4" } } }], { width: "fill" }),
  ],
  { name: "Arc/ImageGeneration", reusable: true, width: 408, padding: "$arc.space.4", ...card() },
);

// Orbe en reposo: halos concéntricos sobre un núcleo con el degradado del acento.
const ring = (id: string, size: number, fill: string): JavNode => ({ id, type: "frame", name: "Halo", width: size, height: size, layout: "horizontal", align: "center", justify: "center", radius: 999, fill, children: [] });

const voiceOrb = col(
  "arc-voice-orb",
  "$arc.space.5",
  [
    (() => {
      const outer = ring("arc-voice-orb-halo-1", 180, "$arc.accent-subtle");
      const middle = ring("arc-voice-orb-halo-2", 136, "$arc.accent-subtle");
      const core = ring("arc-voice-orb-core", 96, gradient(["$arc.accent", "$arc.accent-strong"], 160));
      middle.children = [core];
      outer.children = [middle];
      return outer;
    })(),
    col("arc-voice-orb-copy", 4, [medium("arc-voice-orb-state", "Escuchando…", { textAlign: "center", width: "fill" }), t("arc-voice-orb-transcript", "«Reserva una mesa para cuatro el viernes»", { color: "$arc.text-secondary", textAlign: "center", width: "fill" })], { width: "fill" }),
    line("arc-voice-orb-controls", "$arc.space.3", [
      ...[["mic-off", "$arc.surface-muted", "$arc.foreground"], ["phone-off", "$arc.danger", "$arc.background"]].map(([g, fill, ink]) => ({ id: `arc-voice-orb-${g}`, type: "frame" as const, name: g, width: 48, height: 48, layout: "horizontal" as const, align: "center" as const, justify: "center" as const, radius: 999, fill, children: [icon(`arc-voice-orb-${g}-icon`, g, 20, ink)] })),
    ], { justify: "center", width: "fill" }),
  ],
  { name: "Arc/VoiceOrb", reusable: true, width: 320, align: "center", padding: "$arc.space.6", ...card("$arc.radius.surface") },
);

export const ARC_AI_MORE = { meetingSummary, toneTuner, piiRedaction, aiCommand, replyDraft, agentHandoff, imageGeneration, voiceOrb };
