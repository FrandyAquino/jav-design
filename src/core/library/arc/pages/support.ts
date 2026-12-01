import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_FLOATING, SHADOW_RAISED, small, t } from "../parts.ts";
import {
  badge, blockCard, BRAND, BRAND_SOFT, box, chip, display, dot, face, gradient, head, iconBox, iconBtn, kbd, listRow, meter, muted, pageBlock, paint, primary,
  search, secondary, spacer, tick, use,
} from "./kit.ts";

/**
 * Bloques de producto y soporte de Arc: Release Readiness, Empty States, File Upload, Media Player,
 * Spotlight Grid, Support Conversation, Support Widget, Availability Picker y Selection Toolbar.
 */

// Release Readiness: requisitos, progreso y la acción final juntos.
const req = (id: string, done: boolean, text: string, owner: string, note: string, first = false): JavNode =>
  listRow(id, text, [tick(`${id}-tick`, done), col(`${id}-copy`, 0, [t(`${id}-text`, text, { color: done ? "$arc.text-secondary" : "$arc.foreground", ...(done ? { textDecoration: "line-through" } : { fontWeight: "$arc.text.weight.medium" }) }), small(`${id}-note`, note)], { width: "fill" }), face(`${id}-owner`, owner, 28)], first);

const releaseReadiness = blockCard("arc-block-release-readiness", "ReleaseReadiness", 600, [
  head("arc-block-release-readiness-head", "Lanzamiento v2.4", "Martes 4 de noviembre · 10:00", badge("arc-block-release-readiness-badge", "warning", "2 pendientes")),
  col("arc-block-release-readiness-progress", "$arc.space.2", [line("arc-block-release-readiness-progress-top", 0, [medium("arc-block-release-readiness-progress-label", "Preparación", { width: "fill" }), small("arc-block-release-readiness-progress-value", "4 de 6 · 67 %", { fontSize: "$arc.text.size.sm" })], { width: "fill" }), meter("arc-block-release-readiness-bar", 552, 0.67, "$arc.accent", 8)], { width: "fill" }),
  col("arc-block-release-readiness-list", 0, [
    req("arc-block-release-readiness-r1", true, "Pruebas de extremo a extremo en verde", "AM", "312 de 312 · hace 1 h", true),
    req("arc-block-release-readiness-r2", true, "Notas de la versión revisadas", "LC", "Aprobadas por Producto"),
    req("arc-block-release-readiness-r3", true, "Migración de base de datos ensayada", "RS", "En staging, 4 min"),
    req("arc-block-release-readiness-r4", true, "Plan de vuelta atrás documentado", "AM", "Enlazado en el runbook"),
    req("arc-block-release-readiness-r5", false, "Aprobación de seguridad", "DR", "Pendiente desde ayer"),
    req("arc-block-release-readiness-r6", false, "Aviso a clientes de empresa", "MI", "Borrador listo"),
  ], { width: "fill" }),
  line("arc-block-release-readiness-foot", "$arc.space.3", [icon("arc-block-release-readiness-lock", "lock", 16), small("arc-block-release-readiness-foot-text", "Completa los requisitos para lanzar.", { fontSize: "$arc.text.size.sm", width: "fill" }), secondary("arc-block-release-readiness-remind", "Recordar"), use("arc-block-release-readiness-ship", "arc-button", { "arc-button-label": { text: "Lanzar v2.4" } }, { opacity: 0.5 })], { width: "fill", padding: ["$arc.space.4", 0, 0, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
]);

// Empty States: una ilustración por escena, cambiando de pestaña.
const emptyStates = blockCard("arc-block-empty-states", "EmptyStates", 560, [
  use("arc-block-empty-states-tabs", "arc-segmented", { "arc-segmented-day-label": { text: "Búsqueda" }, "arc-segmented-week-label": { text: "Proyectos" }, "arc-segmented-month-label": { text: "Bandeja" } }),
  col("arc-block-empty-states-scene", "$arc.space.4", [
    {
      id: "arc-block-empty-states-art",
      type: "frame",
      name: "Ilustración",
      width: 200,
      height: 140,
      layout: "none",
      children: [
        { id: "arc-block-empty-states-card-back", type: "frame", name: "Hoja", x: 56, y: 10, width: 112, height: 96, radius: 16, rotation: 8, fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 } },
        { id: "arc-block-empty-states-card-front", type: "frame", name: "Hoja", x: 36, y: 24, width: 112, height: 96, radius: 16, rotation: -4, fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 }, shadow: SHADOW_RAISED },
        { id: "arc-block-empty-states-line-1", type: "frame", name: "Línea", x: 52, y: 52, width: 64, height: 6, radius: 999, rotation: -4, fill: "$arc.border" },
        { id: "arc-block-empty-states-line-2", type: "frame", name: "Línea", x: 52, y: 68, width: 44, height: 6, radius: 999, rotation: -4, fill: "$arc.border" },
        { id: "arc-block-empty-states-orb", type: "ellipse", name: "Destello", x: 140, y: 86, width: 36, height: 36, fill: BRAND, stroke: { color: "$arc.surface", width: 3 } },
      ],
    },
    display("arc-block-empty-states-title", "Aún no hay proyectos", "$arc.text.size.xl", -0.44),
    muted("arc-block-empty-states-text", "Crea el primero desde cero o parte de una plantilla. Tardas menos de un minuto.", { width: 360, textAlign: "center" }),
    line("arc-block-empty-states-actions", "$arc.space.2", [secondary("arc-block-empty-states-template", "Ver plantillas"), primary("arc-block-empty-states-create", "Nuevo proyecto")]),
  ], { width: "fill", align: "center", padding: [32, 0], radius: "$arc.radius.panel", fill: BRAND_SOFT }),
], { align: "center" });

// File Upload: zona de arrastre con límites, progreso y error.
const file = (id: string, glyph: string, name: string, meta: string, state: "done" | "uploading" | "error", first = false): JavNode =>
  listRow(id, name, [
    iconBox(`${id}-icon`, glyph, 36, state === "error" ? "$arc.danger-subtle" : "$arc.surface-muted", state === "error" ? "$arc.danger" : "$arc.foreground"),
    col(`${id}-copy`, 4, [medium(`${id}-name`, name), ...(state === "uploading" ? [meter(`${id}-bar`, 280, 0.64, "$arc.accent", 4)] : []), small(`${id}-meta`, meta, state === "error" ? { color: "$arc.danger" } : {})], { width: "fill" }),
    state === "done" ? icon(`${id}-state`, "circle-check", 18, "$arc.success") : iconBtn(`${id}-action`, state === "error" ? "rotate-ccw" : "x"),
  ], first);

const fileUpload = blockCard("arc-block-file-upload", "FileUpload", 520, [
  head("arc-block-file-upload-head", "Subir archivos", "Añade el material del proyecto."),
  col("arc-block-file-upload-drop", "$arc.space.3", [
    iconBox("arc-block-file-upload-drop-icon", "cloud-upload", 48, "$arc.surface"),
    line("arc-block-file-upload-drop-copy", 4, [t("arc-block-file-upload-drop-text", "Suelta los archivos aquí o"), medium("arc-block-file-upload-drop-browse", "explora tu equipo", { textDecoration: "underline" })]),
    small("arc-block-file-upload-limits", "PNG, JPG, PDF o ZIP · hasta 25 MB cada uno · máx. 10"),
  ], { width: "fill", align: "center", padding: [32, 16], radius: "$arc.radius.panel", fill: "$arc.surface-muted", stroke: { color: "$arc.border-strong", width: 1, style: "dashed" } }),
  col("arc-block-file-upload-list", 0, [
    file("arc-block-file-upload-f1", "image", "portada-otono.png", "2,4 MB · subido", "done", true),
    file("arc-block-file-upload-f2", "file-text", "briefing-cliente.pdf", "Subiendo 64 % · quedan 8 s", "uploading"),
    file("arc-block-file-upload-f3", "file-video", "entrevista.mov", "No se admite este tipo de archivo.", "error"),
  ], { width: "fill" }),
]);

// Media Player: carátula, controles completos y lista de reproducción viva.
const track = (id: string, n: string, name: string, artist: string, time: string, playing = false): JavNode =>
  line(id, "$arc.space.3", [
    playing ? line(`${id}-eq`, 2, [10, 16, 7].map((h, i) => box(`${id}-eq-${i}`, "Barra", 3, h, "$arc.accent", { radius: 2 })), { width: 20, height: 16, align: "end" }) : small(`${id}-n`, n, { width: 20 }),
    col(`${id}-copy`, 0, [t(`${id}-name`, name, playing ? { fontWeight: "$arc.text.weight.medium" } : {}), small(`${id}-artist`, artist)], { width: "fill" }),
    small(`${id}-time`, time),
  ], { name, width: "fill", padding: [8, 12], radius: 12, ...(playing ? { fill: "$arc.surface-muted" } : {}) });

const mediaPlayer = blockCard("arc-block-media-player", "MediaPlayer", 720, [
  line("arc-block-media-player-top", "$arc.space.5", [
    box("arc-block-media-player-art", "Carátula", 160, 160, gradient("$arc.series-2", "$arc.gradient-to", 135), { radius: "$arc.radius.panel", shadow: SHADOW_RAISED }),
    col("arc-block-media-player-main", "$arc.space.4", [
      col("arc-block-media-player-meta", 2, [small("arc-block-media-player-album", "Mareas · 2026"), display("arc-block-media-player-title", "Luz de septiembre", "$arc.text.size.2xl", -0.84), muted("arc-block-media-player-artist", "Alba Norte")], { width: "fill" }),
      col("arc-block-media-player-scrub", 6, [
        line("arc-block-media-player-track", 0, [box("arc-block-media-player-played", "Reproducido", 190, "fill", "$arc.foreground", { radius: 999 }), { id: "arc-block-media-player-thumb", type: "ellipse", name: "Cabezal", width: 12, height: 12, fill: "$arc.foreground" }, box("arc-block-media-player-rest", "Resto", "fill", "fill", "$arc.track", { radius: 999 })], { width: "fill", height: 4, align: "center", radius: 999 }),
        line("arc-block-media-player-times", 0, [small("arc-block-media-player-elapsed", "1:42", { width: "fill" }), small("arc-block-media-player-total", "−2:16")], { width: "fill" }),
      ], { width: "fill" }),
      line("arc-block-media-player-controls", "$arc.space.3", [
        iconBtn("arc-block-media-player-shuffle", "shuffle", 36, "$arc.accent"),
        iconBtn("arc-block-media-player-prev", "skip-back", 40, "$arc.foreground"),
        { id: "arc-block-media-player-play", type: "frame", name: "Pausa", width: 52, height: 52, layout: "horizontal", align: "center", justify: "center", radius: 999, fill: "$arc.foreground", children: [icon("arc-block-media-player-play-icon", "pause", 20, "$arc.background")] },
        iconBtn("arc-block-media-player-next", "skip-forward", 40, "$arc.foreground"),
        iconBtn("arc-block-media-player-repeat", "repeat", 36),
        spacer("arc-block-media-player-controls-gap"),
        icon("arc-block-media-player-volume-icon", "volume-2", 16),
        meter("arc-block-media-player-volume", 88, 0.7, "$arc.foreground", 4),
      ], { width: "fill" }),
    ], { width: "fill" }),
  ], { width: "fill" }),
  col("arc-block-media-player-playlist", 2, [
    line("arc-block-media-player-playlist-head", 0, [medium("arc-block-media-player-playlist-title", "A continuación", { width: "fill" }), small("arc-block-media-player-playlist-count", "4 canciones · 15 min")], { width: "fill", padding: [0, 12, 4, 12] }),
    track("arc-block-media-player-t1", "1", "Luz de septiembre", "Alba Norte", "3:58", true),
    track("arc-block-media-player-t2", "2", "Mareas", "Alba Norte", "4:12"),
    track("arc-block-media-player-t3", "3", "Cabo de Gata", "Alba Norte · Brisa", "3:27"),
  ], { width: "fill", padding: ["$arc.space.3", 0, 0, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
]);

// Spotlight Grid: rejilla de funciones con un foco de luz y una demo viva.
const SPOTLIGHT = paint([{ type: "radial", center: [0.3, 0.2], size: [0.9, 0.9], stops: [{ color: "$arc.accent-tint", position: 0 }, { color: "$arc.surface", position: 1 }] }]);
const feature = (id: string, glyph: string, heading: string, text: string, demo?: JavNode, lit = false): JavNode =>
  col(id, "$arc.space.3", [iconBox(`${id}-icon`, glyph, 40, lit ? "$arc.surface" : "$arc.surface-muted"), medium(`${id}-title`, heading, { fontSize: "$arc.text.size.base" }), muted(`${id}-text`, text, { width: "fill" }), ...(demo ? [demo] : [])], {
    name: heading,
    width: "fill",
    height: 240,
    padding: "$arc.space.6",
    radius: "$arc.radius.surface",
    fill: lit ? SPOTLIGHT : "$arc.surface",
    stroke: { color: lit ? "$arc.accent-tint-border" : "$arc.border", width: 1 },
  });

const spotlightGrid = pageBlock("arc-block-spotlight-grid", "SpotlightGrid", [
  col("arc-block-spotlight-grid-intro", "$arc.space.3", [display("arc-block-spotlight-grid-title", "Todo encaja", "$arc.text.size.3xl", -1.08, { textAlign: "center" }), muted("arc-block-spotlight-grid-sub", "Seis piezas que trabajan juntas desde el primer día.", { fontSize: "$arc.text.size.lg", textAlign: "center" })], { width: "fill", align: "center" }),
  line("arc-block-spotlight-grid-row-1", "$arc.space.4", [
    feature("arc-block-spotlight-grid-f1", "command", "Paleta de comandos", "Todo a un ⌘K de distancia.", line("arc-block-spotlight-grid-f1-demo", "$arc.space.2", [kbd("arc-block-spotlight-grid-f1-k1", "⌘"), kbd("arc-block-spotlight-grid-f1-k2", "K"), small("arc-block-spotlight-grid-f1-hint", "Buscar ajustes…")]), true),
    feature("arc-block-spotlight-grid-f2", "users", "Multijugador", "Cursores y comentarios en vivo.", use("arc-block-spotlight-grid-f2-demo", "arc-avatar-group")),
    feature("arc-block-spotlight-grid-f3", "shield-check", "Seguro por defecto", "SSO, 2FA y registro de auditoría."),
  ], { width: "fill" }),
  line("arc-block-spotlight-grid-row-2", "$arc.space.4", [
    feature("arc-block-spotlight-grid-f4", "zap", "Rápido de verdad", "Abre proyectos de 10.000 capas en un segundo.", meter("arc-block-spotlight-grid-f4-demo", 200, 0.92, "$arc.accent", 6)),
    feature("arc-block-spotlight-grid-f5", "palette", "Temas y acentos", "Claro, oscuro y ocho acentos.", line("arc-block-spotlight-grid-f5-demo", 6, ["$arc.series-1", "$arc.series-2", "$arc.series-3", "$arc.series-4"].map((c, i) => dot(`arc-block-spotlight-grid-f5-dot-${i}`, c, 16)))),
    feature("arc-block-spotlight-grid-f6", "code", "Código tuyo", "Exporta React y Tailwind limpios."),
  ], { width: "fill" }),
]);

// Support Conversation: hilo de mensajes, respuestas rápidas y compositor.
const bubble = (id: string, text: string, mine: boolean, meta: string): JavNode =>
  col(id, 4, [
    line(`${id}-bubble`, 0, [t(`${id}-text`, text, { width: "fill", color: mine ? "$arc.accent-foreground" : "$arc.foreground" })], { width: 300, padding: [10, 14], radius: "$arc.radius.control", fill: mine ? "$arc.accent" : "$arc.surface-muted" }),
    small(`${id}-meta`, meta),
  ], { name: mine ? "Mensaje propio" : "Mensaje del equipo", width: "fill", align: mine ? "end" : "start" });

const supportConversation = col("arc-block-support-conversation", 0, [
  line("arc-block-support-conversation-head", "$arc.space.3", [face("arc-block-support-conversation-agent", "MI", 36, "$arc.accent-tint"), col("arc-block-support-conversation-agent-copy", 0, [medium("arc-block-support-conversation-agent-name", "Marta · Soporte"), line("arc-block-support-conversation-agent-status", 6, [dot("arc-block-support-conversation-agent-dot", "$arc.success", 6), small("arc-block-support-conversation-agent-status-text", "Responde en unos 2 min")])], { width: "fill" }), iconBtn("arc-block-support-conversation-more", "ellipsis")], { width: "fill", padding: "$arc.space.4", stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } }),
  col("arc-block-support-conversation-thread", "$arc.space.3", [
    bubble("arc-block-support-conversation-m1", "Hola, no me llega la factura de octubre al correo de contabilidad.", true, "10:41"),
    bubble("arc-block-support-conversation-m2", "¡Hola, Lucía! La enviamos a lucia@lumen.studio. ¿Quieres que la mandemos también a otra dirección?", false, "Marta · 10:42"),
    bubble("arc-block-support-conversation-m3", "Sí, a facturas@lumen.studio, por favor.", true, "10:43 · Leído"),
    line("arc-block-support-conversation-typing", 4, [0, 1, 2].map((i) => dot(`arc-block-support-conversation-typing-${i}`, "$arc.text-muted", 6)), { padding: [12, 14], radius: "$arc.radius.control", fill: "$arc.surface-muted" }),
  ], { width: "fill", height: "fill", padding: "$arc.space.4" }),
  line("arc-block-support-conversation-quick", "$arc.space.2", [chip("arc-block-support-conversation-q1", "Gracias"), chip("arc-block-support-conversation-q2", "Descargar factura"), chip("arc-block-support-conversation-q3", "Hablar con ventas")], { width: "fill", padding: [0, "$arc.space.4"] }),
  line("arc-block-support-conversation-composer-wrap", 0, [line("arc-block-support-conversation-composer", "$arc.space.2", [iconBtn("arc-block-support-conversation-attach", "paperclip"), t("arc-block-support-conversation-placeholder", "Escribe un mensaje…", { color: "$arc.text-muted", width: "fill" }), { id: "arc-block-support-conversation-send", type: "frame", name: "Enviar", width: 36, height: 36, layout: "horizontal", align: "center", justify: "center", radius: 999, fill: "$arc.accent", children: [icon("arc-block-support-conversation-send-icon", "arrow-up", 16, "$arc.accent-foreground")] }], { width: "fill", padding: [6, 6, 6, 8], radius: "$arc.radius.pill", fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } })], { width: "fill", padding: [0, "$arc.space.4"] }),
], { name: "Arc/Block/SupportConversation", reusable: true, width: 440, height: 640, gap: "$arc.space.3", padding: [0, 0, "$arc.space.4", 0], radius: "$arc.radius.surface", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RAISED, clip: true });

// Support Widget: lanzador que crece hasta búsqueda de artículos y chat.
const helpArticle = (id: string, text: string, first = false): JavNode => listRow(id, text, [icon(`${id}-icon`, "file-text", 16), t(`${id}-text`, text, { width: "fill" }), icon(`${id}-go`, "chevron-right", 14)], first, { padding: [10, 0] });

const supportWidget = col("arc-block-support-widget", "$arc.space.4", [
  col("arc-block-support-widget-panel", "$arc.space.4", [
    col("arc-block-support-widget-hero", "$arc.space.2", [use("arc-block-support-widget-team", "arc-avatar-group"), display("arc-block-support-widget-title", "Hola, Lucía", "$arc.text.size.2xl", -0.84, { color: "$arc.gradient-foreground" }), t("arc-block-support-widget-sub", "¿En qué podemos ayudarte?", { color: "$arc.gradient-foreground" })], { width: "fill", padding: "$arc.space.5", radius: "$arc.radius.panel", fill: BRAND }),
    search("arc-block-support-widget-search", "Buscar en la ayuda"),
    col("arc-block-support-widget-articles", 0, [
      helpArticle("arc-block-support-widget-a1", "Cambiar el correo de facturación", true),
      helpArticle("arc-block-support-widget-a2", "Exportar un proyecto a React"),
      helpArticle("arc-block-support-widget-a3", "Activar el inicio de sesión único"),
    ], { width: "fill" }),
    line("arc-block-support-widget-chat", "$arc.space.3", [iconBox("arc-block-support-widget-chat-icon", "message-circle", 36, "$arc.accent-tint", "$arc.accent-strong"), col("arc-block-support-widget-chat-copy", 0, [medium("arc-block-support-widget-chat-title", "Escríbenos"), small("arc-block-support-widget-chat-text", "Solemos responder en 2 minutos")], { width: "fill" }), icon("arc-block-support-widget-chat-go", "arrow-right", 16, "$arc.foreground")], { width: "fill", padding: "$arc.space.3", radius: "$arc.radius.control", stroke: { color: "$arc.border", width: 1 } }),
  ], { width: "fill", padding: "$arc.space.4", ...{ radius: "$arc.radius.surface", fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING } }),
  { id: "arc-block-support-widget-launcher", type: "frame", name: "Lanzador", width: 52, height: 52, layout: "horizontal", align: "center", justify: "center", radius: 999, fill: "$arc.foreground", shadow: SHADOW_FLOATING, children: [icon("arc-block-support-widget-launcher-icon", "x", 20, "$arc.background")] },
], { name: "Arc/Block/SupportWidget", reusable: true, width: 380, align: "end" });

// Availability Picker: hueco común entre varias personas.
const DAYS = ["Lun 3", "Mar 4", "Mié 5", "Jue 6", "Vie 7"];
const HOURS = ["9:00", "10:00", "11:00", "12:00", "16:00"];
// 0 libre para todos · 1 alguien ocupado · 2 elegido
const GRID = [[1, 0, 1, 1, 0], [1, 2, 0, 1, 1], [0, 0, 1, 0, 1], [1, 1, 1, 0, 0], [0, 1, 0, 1, 1]];
const slotCell = (id: string, v: number): JavNode => box(id, v === 2 ? "Elegido" : v === 0 ? "Libre" : "Ocupado", "fill", 36, v === 2 ? "$arc.accent" : v === 0 ? "$arc.success-subtle" : "$arc.surface-muted", { radius: 10, ...(v === 0 ? { stroke: { color: "$arc.success-border", width: 1 } } : {}) });

const availabilityPicker = blockCard("arc-block-availability-picker", "AvailabilityPicker", 900, [
  head("arc-block-availability-picker-head", "Buscar hueco", "Revisión de diseño · 30 min", line("arc-block-availability-picker-people", "$arc.space.2", [use("arc-block-availability-picker-avatars", "arc-avatar-group"), small("arc-block-availability-picker-people-text", "5 personas")])),
  line("arc-block-availability-picker-body", "$arc.space.5", [
    col("arc-block-availability-picker-grid", "$arc.space.2", [
      line("arc-block-availability-picker-days", "$arc.space.2", [box("arc-block-availability-picker-corner", "Hueco", 48, 1, "$arc.surface"), ...DAYS.map((d, i) => line(`arc-block-availability-picker-day-${i}`, 0, [small(`arc-block-availability-picker-day-${i}-t`, d, { color: i === 1 ? "$arc.foreground" : "$arc.text-muted", fontWeight: "$arc.text.weight.medium" })], { width: "fill", justify: "center" }))], { width: "fill" }),
      ...HOURS.map((h, r) => line(`arc-block-availability-picker-row-${r}`, "$arc.space.2", [small(`arc-block-availability-picker-row-${r}-h`, h, { width: 48 }), ...GRID[r].map((v, c) => slotCell(`arc-block-availability-picker-c${r}${c}`, v))], { width: "fill" })),
      line("arc-block-availability-picker-legend", "$arc.space.4", [line("arc-block-availability-picker-l1", 6, [box("arc-block-availability-picker-l1-sw", "Libre", 12, 12, "$arc.success-subtle", { radius: 4, stroke: { color: "$arc.success-border", width: 1 } }), small("arc-block-availability-picker-l1-t", "Libre para todos")]), line("arc-block-availability-picker-l2", 6, [box("arc-block-availability-picker-l2-sw", "Ocupado", 12, 12, "$arc.surface-muted", { radius: 4 }), small("arc-block-availability-picker-l2-t", "Alguien ocupado")])], { width: "fill", padding: [6, 0, 0, 56] }),
    ], { width: "fill" }),
    col("arc-block-availability-picker-summary", "$arc.space.4", [
      small("arc-block-availability-picker-summary-label", "Tu elección"),
      display("arc-block-availability-picker-summary-when", "Martes 4 nov", "$arc.text.size.xl", -0.44),
      muted("arc-block-availability-picker-summary-time", "10:00 – 10:30 · Madrid"),
      line("arc-block-availability-picker-summary-ok", "$arc.space.2", [icon("arc-block-availability-picker-summary-ok-icon", "circle-check", 16, "$arc.success"), small("arc-block-availability-picker-summary-ok-text", "Las 5 personas están libres", { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary" })]),
      primary("arc-block-availability-picker-send", "Enviar invitación", { width: "fill" }),
    ], { width: 240, padding: "$arc.space.5", radius: "$arc.radius.panel", fill: "$arc.surface-muted" }),
  ], { width: "fill", align: "start" }),
]);

// Selection Toolbar: acciones en lote al seleccionar elementos.
const item = (id: string, on: boolean, name: string, meta: string, first = false): JavNode =>
  listRow(id, name, [tick(`${id}-tick`, on), iconBox(`${id}-icon`, "file-text", 32), col(`${id}-copy`, 0, [medium(`${id}-name`, name), small(`${id}-meta`, meta)], { width: "fill" })], first, { padding: [10, 12], ...(on ? { fill: "$arc.accent-tint", radius: 14 } : {}) });

const toolAction = (id: string, glyph: string, text: string, danger = false): JavNode =>
  line(id, 6, [icon(`${id}-icon`, glyph, 16, danger ? "$arc.danger" : "$arc.foreground"), t(`${id}-label`, text, { color: danger ? "$arc.danger" : "$arc.foreground" })], { name: text, height: 36, padding: [0, 10], radius: 12 });

const selectionToolbar = blockCard("arc-block-selection-toolbar", "SelectionToolbar", 680, [
  col("arc-block-selection-toolbar-list", 2, [
    item("arc-block-selection-toolbar-i1", true, "Propuesta Norte.pdf", "Lucía · hace 2 h", true),
    item("arc-block-selection-toolbar-i2", true, "Presupuesto Q4.xlsx", "Rosa · ayer"),
    item("arc-block-selection-toolbar-i3", false, "Notas de la reunión.md", "Andrés · lunes"),
    item("arc-block-selection-toolbar-i4", true, "Contrato marco.pdf", "Diego · 28 oct"),
  ], { width: "fill" }),
  line("arc-block-selection-toolbar-bar", "$arc.space.1", [
    line("arc-block-selection-toolbar-count", 6, [medium("arc-block-selection-toolbar-count-n", "3"), muted("arc-block-selection-toolbar-count-t", "seleccionados")], { padding: [0, 10] }),
    box("arc-block-selection-toolbar-sep", "Separador", 1, 20, "$arc.border"),
    toolAction("arc-block-selection-toolbar-move", "folder-input", "Mover"),
    toolAction("arc-block-selection-toolbar-tag", "tag", "Etiquetar"),
    toolAction("arc-block-selection-toolbar-archive", "archive", "Archivar"),
    toolAction("arc-block-selection-toolbar-delete", "trash-2", "Borrar", true),
    box("arc-block-selection-toolbar-sep-2", "Separador", 1, 20, "$arc.border"),
    iconBtn("arc-block-selection-toolbar-close", "x"),
  ], { name: "Barra de selección", padding: [6, 6, 6, 8], radius: "$arc.radius.pill", fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING }),
], { align: "center" });

export const ARC_SUPPORT_PAGES = { releaseReadiness, emptyStates, fileUpload, mediaPlayer, spotlightGrid, supportConversation, supportWidget, availabilityPicker, selectionToolbar };

