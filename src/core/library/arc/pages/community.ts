import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_RAISED, small, t } from "../parts.ts";
import {
  badge, blockCard, BRAND, BRAND_SOFT, chip, display, dot, face, ghost, gradient, head, iconBox, input, kbd, listRow, muted, pageBlock, primary, search,
  secondary, spacer, type Tone, use,
} from "./kit.ts";

/**
 * Bloques de comunidad y ayuda de Arc: Help Center, Search Results, Team Directory, Team Showcase,
 * Feature Voting, Feedback Board y Profile Page.
 */

const PORTRAITS = [BRAND, BRAND_SOFT, gradient("$arc.gradient-to", "$arc.gradient-from", 160), gradient("$arc.accent-tint", "$arc.gradient-soft-to", 135)];

// Help Center: búsqueda, temas y artículos populares.
const topic = (id: string, glyph: string, heading: string, text: string, count: string): JavNode =>
  col(id, "$arc.space.3", [iconBox(`${id}-icon`, glyph, 40, "$arc.surface-muted"), medium(`${id}-title`, heading, { fontSize: "$arc.text.size.base" }), small(`${id}-text`, text, { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary", width: "fill" }), small(`${id}-count`, count)], { name: heading, width: "fill", padding: "$arc.space.5", radius: "$arc.radius.panel", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } });

const article = (id: string, heading: string, meta: string, first = false): JavNode =>
  listRow(id, heading, [icon(`${id}-icon`, "file-text", 16), t(`${id}-title`, heading, { width: "fill" }), small(`${id}-meta`, meta), icon(`${id}-go`, "chevron-right", 16)], first);

const helpCenter = pageBlock("arc-block-help-center", "HelpCenter", [
  col("arc-block-help-center-hero", "$arc.space.5", [
    display("arc-block-help-center-title", "¿En qué te ayudamos?", "$arc.text.size.4xl", -1.56, { textAlign: "center" }),
    search("arc-block-help-center-search", "Busca «exportar a React» o «cambiar de plan»", 560, "/"),
    line("arc-block-help-center-popular", "$arc.space.2", [small("arc-block-help-center-popular-label", "Lo más buscado:"), chip("arc-block-help-center-q1", "Facturas"), chip("arc-block-help-center-q2", "SSO"), chip("arc-block-help-center-q3", "Borrar cuenta")]),
  ], { width: "fill", align: "center", padding: [48, 0], radius: "$arc.radius.surface", fill: BRAND_SOFT }),
  line("arc-block-help-center-topics-1", "$arc.space.4", [
    topic("arc-block-help-center-t1", "rocket", "Primeros pasos", "Crea tu espacio e invita a tu equipo.", "12 artículos"),
    topic("arc-block-help-center-t2", "credit-card", "Facturación", "Planes, facturas y métodos de pago.", "18 artículos"),
    topic("arc-block-help-center-t3", "shield-check", "Seguridad", "SSO, 2FA y permisos por rol.", "9 artículos"),
  ], { width: "fill" }),
  line("arc-block-help-center-topics-2", "$arc.space.4", [
    topic("arc-block-help-center-t4", "plug", "Integraciones", "Slack, GitHub, Figma y más.", "14 artículos"),
    topic("arc-block-help-center-t5", "code", "API y webhooks", "Claves, límites y eventos.", "21 artículos"),
    topic("arc-block-help-center-t6", "users", "Equipos", "Roles, asientos e invitaciones.", "11 artículos"),
  ], { width: "fill" }),
  col("arc-block-help-center-articles", 0, [
    medium("arc-block-help-center-articles-title", "Artículos populares", { fontSize: "$arc.text.size.lg" }),
    article("arc-block-help-center-a1", "Cómo cambiar de plan sin perder datos", "4 min", true),
    article("arc-block-help-center-a2", "Configurar el inicio de sesión único (SAML)", "6 min"),
    article("arc-block-help-center-a3", "Descargar facturas con el NIF de tu empresa", "2 min"),
  ], { width: "fill" }),
]);

// Search Results: facetas con recuento, chips de filtro, resultados mixtos y vista previa.
const facet = (id: string, text: string, count: string, on: boolean): JavNode =>
  line(id, "$arc.space.2", [use(`${id}-check`, on ? "arc-checkbox" : "arc-checkbox-off", { [`${on ? "arc-checkbox" : "arc-checkbox-off"}-label`]: { text }, [`${on ? "arc-checkbox" : "arc-checkbox-off"}-description`]: { visible: false } }), spacer(`${id}-gap`), small(`${id}-count`, count)], { name: text, width: "fill" });

const hit = (id: string, glyph: string, before: string, match: string, after: string, meta: string, active = false): JavNode =>
  line(id, "$arc.space.3", [
    iconBox(`${id}-icon`, glyph, 36, active ? "$arc.surface" : "$arc.surface-muted"),
    col(`${id}-copy`, 2, [line(`${id}-title`, 0, [t(`${id}-before`, before), t(`${id}-match`, match, { fontWeight: "$arc.text.weight.medium", color: "$arc.accent-strong" }), t(`${id}-after`, after)]), small(`${id}-meta`, meta)], { width: "fill" }),
    ...(active ? [kbd(`${id}-enter`, "↵")] : []),
  ], { name: `${before}${match}${after}`, width: "fill", padding: [10, 12], radius: 14, ...(active ? { fill: "$arc.surface-muted" } : {}) });

const searchResults = pageBlock("arc-block-search-results", "SearchResults", [
  line("arc-block-search-results-bar", "$arc.space.3", [line("arc-block-search-results-input", "$arc.space.3", [icon("arc-block-search-results-input-icon", "search", 18, "$arc.foreground"), t("arc-block-search-results-query", "factura", { fontSize: "$arc.text.size.base", width: "fill" }), small("arc-block-search-results-total", "38 resultados")], { width: "fill", height: 52, padding: [0, 16], radius: "$arc.radius.control", fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } })], { width: "fill" }),
  line("arc-block-search-results-body", "$arc.space.6", [
    col("arc-block-search-results-facets", "$arc.space.4", [
      col("arc-block-search-results-type", 0, [small("arc-block-search-results-type-title", "Tipo", { fontWeight: "$arc.text.weight.medium" }), facet("arc-block-search-results-f1", "Documentos", "21", true), facet("arc-block-search-results-f2", "Personas", "4", true), facet("arc-block-search-results-f3", "Archivos", "13", false)], { width: "fill" }),
      col("arc-block-search-results-when", 0, [small("arc-block-search-results-when-title", "Fecha", { fontWeight: "$arc.text.weight.medium" }), facet("arc-block-search-results-f4", "Este mes", "9", false), facet("arc-block-search-results-f5", "Este año", "31", false)], { width: "fill" }),
    ], { width: 220 }),
    col("arc-block-search-results-list", "$arc.space.3", [
      line("arc-block-search-results-chips", "$arc.space.2", [chip("arc-block-search-results-c1", "Documentos ×", true), chip("arc-block-search-results-c2", "Personas ×", true), ghost("arc-block-search-results-clear", "Limpiar")]),
      col("arc-block-search-results-hits", 2, [
        hit("arc-block-search-results-h1", "file-text", "Plantilla de ", "factura", " para clientes de la UE", "Documento · Finanzas · editado hace 2 días", true),
        hit("arc-block-search-results-h2", "user", "Rosa Sanz · ", "Factura", "ción", "Persona · Finanzas · rosa@lumen.studio"),
        hit("arc-block-search-results-h3", "file-spreadsheet", "", "Factura", "s-2026-T3.xlsx", "Archivo · 248 KB · subido por Andrés"),
        hit("arc-block-search-results-h4", "file-text", "Cómo emitir una ", "factura", " rectificativa", "Documento · Ayuda · editado en septiembre"),
      ], { width: "fill" }),
    ], { width: "fill" }),
    col("arc-block-search-results-preview", "$arc.space.3", [
      iconBox("arc-block-search-results-preview-icon", "file-text", 40),
      medium("arc-block-search-results-preview-title", "Plantilla de factura para clientes de la UE", { width: "fill", fontSize: "$arc.text.size.base" }),
      small("arc-block-search-results-preview-meta", "Finanzas · Rosa Sanz · 2 páginas"),
      muted("arc-block-search-results-preview-text", "Incluye el IVA intracomunitario, el NIF del cliente y la mención «inversión del sujeto pasivo» cuando aplica.", { width: "fill" }),
      secondary("arc-block-search-results-preview-open", "Abrir documento", { width: "fill" }),
    ], { width: 300, padding: "$arc.space.5", radius: "$arc.radius.panel", stroke: { color: "$arc.border", width: 1 } }),
  ], { width: "fill", align: "start" }),
], { padding: [48, 64] });

// Team Directory: búsqueda, equipos y ficha de la persona elegida.
const person = (id: string, short: string, name: string, role: string, team: string, active = false): JavNode =>
  line(id, "$arc.space.3", [face(`${id}-avatar`, short, 40), col(`${id}-copy`, 0, [medium(`${id}-name`, name), small(`${id}-role`, role)], { width: "fill" }), badge(`${id}-team`, "neutral", team)], { name, width: "fill", padding: [10, 12], radius: 16, ...(active ? { fill: "$arc.surface-muted" } : {}) });

const teamDirectory = blockCard("arc-block-team-directory", "TeamDirectory", 960, [
  head("arc-block-team-directory-head", "Directorio", "48 personas en 6 equipos.", search("arc-block-team-directory-search", "Buscar por nombre o rol", 280)),
  line("arc-block-team-directory-filters", "$arc.space.2", [chip("arc-block-team-directory-f0", "Todos", true, "48"), chip("arc-block-team-directory-f1", "Diseño", false, "9"), chip("arc-block-team-directory-f2", "Ingeniería", false, "21"), chip("arc-block-team-directory-f3", "Producto", false, "6"), chip("arc-block-team-directory-f4", "Ventas", false, "12")], { width: "fill" }),
  line("arc-block-team-directory-body", "$arc.space.5", [
    col("arc-block-team-directory-list", 2, [
      person("arc-block-team-directory-p1", "LC", "Lucía Campos", "Diseño de producto", "Diseño", true),
      person("arc-block-team-directory-p2", "AM", "Andrés Mora", "Ingeniero frontend", "Ingeniería"),
      person("arc-block-team-directory-p3", "RS", "Rosa Sanz", "Responsable de finanzas", "Operaciones"),
      person("arc-block-team-directory-p4", "DR", "Diego Ruiz", "Ventas para empresas", "Ventas"),
      person("arc-block-team-directory-p5", "MI", "Marta Ibáñez", "Product manager", "Producto"),
    ], { width: "fill" }),
    col("arc-block-team-directory-profile", "$arc.space.4", [
      line("arc-block-team-directory-profile-top", "$arc.space.3", [face("arc-block-team-directory-profile-avatar", "LC", 56, "$arc.accent-tint"), col("arc-block-team-directory-profile-copy", 2, [medium("arc-block-team-directory-profile-name", "Lucía Campos", { fontSize: "$arc.text.size.lg" }), small("arc-block-team-directory-profile-role", "Diseño de producto · Madrid")], { width: "fill" })], { width: "fill" }),
      line("arc-block-team-directory-profile-status", "$arc.space.2", [dot("arc-block-team-directory-profile-dot", "$arc.success"), small("arc-block-team-directory-profile-status-text", "Disponible · 10:42 hora local", { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary" })], { width: "fill" }),
      muted("arc-block-team-directory-profile-bio", "Lleva el sistema de diseño y los flujos de facturación. Pregúntale por tokens y estados vacíos.", { width: "fill" }),
      line("arc-block-team-directory-profile-actions", "$arc.space.2", [primary("arc-block-team-directory-profile-message", "Enviar mensaje", { width: "fill" }), use("arc-block-team-directory-profile-call", "arc-icon-button", { "arc-icon-button-icon": { icon: "video" } })], { width: "fill" }),
    ], { width: 320, padding: "$arc.space.5", radius: "$arc.radius.panel", fill: "$arc.surface-muted" }),
  ], { width: "fill", align: "start" }),
]);

// Team Showcase: retratos que abren su ficha en el sitio.
const portrait = (id: string, i: number, name: string, role: string, open = false): JavNode =>
  col(id, "$arc.space.2", [
    spacer(`${id}-push`),
    ...(open ? [muted(`${id}-bio`, "Diseñó el lenguaje de movimiento de Arc. Antes, en Lumen y Norte.", { width: "fill", color: "$arc.gradient-foreground" })] : []),
    medium(`${id}-name`, name, { color: "$arc.gradient-foreground", fontSize: "$arc.text.size.base" }),
    line(`${id}-row`, 0, [small(`${id}-role`, role, { color: "$arc.gradient-foreground", width: "fill" }), icon(`${id}-icon`, open ? "x" : "plus", 16, "$arc.gradient-foreground")], { width: "fill" }),
  ], { name, width: "fill", height: 380, justify: "end", padding: "$arc.space.5", radius: "$arc.radius.surface", fill: PORTRAITS[i], ...(open ? { shadow: SHADOW_RAISED } : {}) });

const teamShowcase = pageBlock("arc-block-team-showcase", "TeamShowcase", [
  col("arc-block-team-showcase-intro", "$arc.space.3", [display("arc-block-team-showcase-title", "Las personas detrás de Arc"), muted("arc-block-team-showcase-sub", "Doce personas en cuatro ciudades. Pocas reuniones, mucho cuidado.", { fontSize: "$arc.text.size.lg" })], { width: "fill" }),
  line("arc-block-team-showcase-grid", "$arc.space.4", [
    portrait("arc-block-team-showcase-p1", 0, "Lucía Campos", "Diseño", true),
    portrait("arc-block-team-showcase-p2", 1, "Andrés Mora", "Ingeniería"),
    portrait("arc-block-team-showcase-p3", 2, "Rosa Sanz", "Operaciones"),
    portrait("arc-block-team-showcase-p4", 3, "Diego Ruiz", "Ventas"),
  ], { width: "fill" }),
  line("arc-block-team-showcase-hiring", "$arc.space.3", [icon("arc-block-team-showcase-hiring-icon", "sparkles", 16, "$arc.accent"), t("arc-block-team-showcase-hiring-text", "Buscamos una persona de ingeniería de diseño en remoto.", { width: "fill" }), ghost("arc-block-team-showcase-hiring-link", "Ver la oferta")], { width: "fill", padding: [6, 6, 6, 18], radius: "$arc.radius.pill", stroke: { color: "$arc.border", width: 1 } }),
]);

// Feature Voting: votos, orden por Top/Nuevo/Tendencia y compositor que sugiere duplicados.
const voteButton = (id: string, count: string, voted: boolean): JavNode =>
  col(id, 0, [icon(`${id}-icon`, "chevron-up", 16, voted ? "$arc.accent-foreground" : "$arc.foreground"), medium(`${id}-count`, count, { color: voted ? "$arc.accent-foreground" : "$arc.foreground" })], { name: "Votar", width: 52, height: 56, align: "center", justify: "center", radius: 14, ...(voted ? { fill: "$arc.accent" } : { fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } }) });

const request = (id: string, count: string, voted: boolean, heading: string, text: string, tone: Tone, status: string, comments: string, first = false): JavNode =>
  listRow(id, heading, [voteButton(`${id}-vote`, count, voted), col(`${id}-copy`, 2, [medium(`${id}-title`, heading), small(`${id}-text`, text, { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary", width: "fill" })], { width: "fill" }), badge(`${id}-status`, tone, status), line(`${id}-comments`, 4, [icon(`${id}-comments-icon`, "message-square", 14), small(`${id}-comments-n`, comments)])], first);

const featureVoting = blockCard("arc-block-feature-voting", "FeatureVoting", 720, [
  head("arc-block-feature-voting-head", "Peticiones", "Vota lo que más te importa. Leemos todo cada semana.", use("arc-block-feature-voting-sort", "arc-segmented", { "arc-segmented-day-label": { text: "Top" }, "arc-segmented-week-label": { text: "Nuevas" }, "arc-segmented-month-label": { text: "Tendencia" } })),
  col("arc-block-feature-voting-composer", "$arc.space.2", [
    input("arc-block-feature-voting-input", "Exportar a Fig"),
    line("arc-block-feature-voting-similar", "$arc.space.2", [icon("arc-block-feature-voting-similar-icon", "lightbulb", 14, "$arc.accent"), small("arc-block-feature-voting-similar-text", "Parecida:"), medium("arc-block-feature-voting-similar-link", "Exportar marcos a Figma", { fontSize: "$arc.text.size.xs", letterSpacing: 0, textDecoration: "underline" }), small("arc-block-feature-voting-similar-votes", "· 214 votos")], { width: "fill" }),
  ], { width: "fill" }),
  col("arc-block-feature-voting-list", 0, [
    request("arc-block-feature-voting-r1", "214", true, "Exportar marcos a Figma", "Pegar una sección de Arc como capas editables.", "info", "Planificada", "38", true),
    request("arc-block-feature-voting-r2", "168", false, "Modo sin conexión", "Seguir editando en el tren y sincronizar después.", "warning", "En estudio", "21"),
    request("arc-block-feature-voting-r3", "97", false, "Atajos personalizables", "Reasignar ⌘K y los atajos de herramientas.", "success", "Lanzada", "12"),
    request("arc-block-feature-voting-r4", "41", false, "Plantillas de facturas", "Diseños listos con IVA e IRPF.", "neutral", "Abierta", "6"),
  ], { width: "fill" }),
]);

// Feedback Board: formulario de envío y tablero con orden, estados y comentarios.
const boardCard = (id: string, count: string, voted: boolean, heading: string, who: string, comments: string, tone: Tone, status: string): JavNode =>
  line(id, "$arc.space.3", [voteButton(`${id}-vote`, count, voted), col(`${id}-copy`, "$arc.space.2", [medium(`${id}-title`, heading, { width: "fill" }), line(`${id}-meta`, "$arc.space.2", [badge(`${id}-status`, tone, status), small(`${id}-who`, who), icon(`${id}-comments-icon`, "message-square", 14), small(`${id}-comments`, comments)])], { width: "fill" })], { name: heading, width: "fill", padding: "$arc.space.4", radius: "$arc.radius.panel", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } });

const feedbackBoard = pageBlock("arc-block-feedback-board", "FeedbackBoard", [
  line("arc-block-feedback-board-body", "$arc.space.8", [
    col("arc-block-feedback-board-form", "$arc.space.4", [
      display("arc-block-feedback-board-title", "Ideas y sugerencias", "$arc.text.size.2xl", -0.84),
      muted("arc-block-feedback-board-sub", "Cuéntanos qué echas de menos. Si ya existe, súmale tu voto.", { width: "fill" }),
      input("arc-block-feedback-board-subject", "Comentarios en las exportaciones", { label: "Título" }),
      use("arc-block-feedback-board-detail", "arc-textarea", { "arc-textarea-label": { text: "Detalle" }, "arc-textarea-value": { text: "Me gustaría dejar notas en el HTML exportado para el equipo de desarrollo." } }, { width: "fill" }),
      line("arc-block-feedback-board-similar", "$arc.space.2", [icon("arc-block-feedback-board-similar-icon", "lightbulb", 14, "$arc.accent"), small("arc-block-feedback-board-similar-text", "2 peticiones parecidas", { width: "fill" }), small("arc-block-feedback-board-similar-link", "Ver", { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" })], { width: "fill", padding: "$arc.space.3", radius: "$arc.radius.control", fill: "$arc.accent-tint" }),
      primary("arc-block-feedback-board-send", "Enviar idea", { width: "fill" }),
    ], { width: 360, padding: "$arc.space.6", radius: "$arc.radius.surface", fill: "$arc.surface-muted" }),
    col("arc-block-feedback-board-board", "$arc.space.4", [
      line("arc-block-feedback-board-toolbar", "$arc.space.2", [chip("arc-block-feedback-board-s0", "Todas", true, "86"), chip("arc-block-feedback-board-s1", "Abiertas", false, "52"), chip("arc-block-feedback-board-s2", "Planificadas", false, "18"), chip("arc-block-feedback-board-s3", "Lanzadas", false, "16"), spacer("arc-block-feedback-board-toolbar-gap"), use("arc-block-feedback-board-sort", "arc-dropdown-trigger", { "arc-dropdown-trigger-label": { text: "Más votadas" } })], { width: "fill" }),
      boardCard("arc-block-feedback-board-c1", "214", true, "Exportar marcos a Figma", "Lucía C.", "38", "info", "Planificada"),
      boardCard("arc-block-feedback-board-c2", "168", false, "Modo sin conexión con sincronización", "Andrés M.", "21", "warning", "En estudio"),
      boardCard("arc-block-feedback-board-c3", "97", false, "Atajos de teclado personalizables", "Rosa S.", "12", "success", "Lanzada"),
      boardCard("arc-block-feedback-board-c4", "54", false, "Comentarios en las exportaciones HTML", "Diego R.", "4", "neutral", "Abierta"),
    ], { width: "fill" }),
  ], { width: "fill", align: "start" }),
], { padding: [56, 64] });

// Profile Page: portada, biografía, cifras y pestañas de actividad y proyectos.
const stat = (id: string, value: string, text: string): JavNode => col(id, 0, [medium(`${id}-value`, value, { fontSize: "$arc.text.size.lg" }), small(`${id}-label`, text)], { name: text });
const activity = (id: string, glyph: string, text: string, when: string, first = false): JavNode =>
  listRow(id, text, [iconBox(`${id}-icon`, glyph, 32), t(`${id}-text`, text, { width: "fill" }), small(`${id}-when`, when)], first);

const profilePage = blockCard("arc-block-profile-page", "ProfilePage", 880, [
  {
    id: "arc-block-profile-page-header",
    type: "frame",
    name: "Portada",
    width: "fill",
    height: 236,
    layout: "none",
    children: [
      { id: "arc-block-profile-page-cover", type: "frame", name: "Portada", x: 0, y: 0, width: 832, height: 180, radius: "$arc.radius.panel", fill: BRAND },
      { ...face("arc-block-profile-page-avatar", "LC", 96, "$arc.accent-tint"), x: 24, y: 136, stroke: { color: "$arc.surface", width: 4 } },
      { ...secondary("arc-block-profile-page-edit", "Editar perfil"), x: 700, y: 192 },
    ],
  },
  col("arc-block-profile-page-identity", "$arc.space.2", [
    line("arc-block-profile-page-name-row", "$arc.space.2", [display("arc-block-profile-page-name", "Lucía Campos", "$arc.text.size.2xl", -0.84), badge("arc-block-profile-page-pro", "info", "Pro")]),
    small("arc-block-profile-page-handle", "@lucia · Diseño de producto en Lumen · Madrid", { fontSize: "$arc.text.size.sm" }),
    muted("arc-block-profile-page-bio", "Diseño interfaces tranquilas para software complicado. Escribo sobre sistemas de diseño los jueves.", { width: "fill" }),
  ], { width: "fill", padding: [0, 8] }),
  line("arc-block-profile-page-stats", "$arc.space.8", [stat("arc-block-profile-page-s1", "48", "Proyectos"), stat("arc-block-profile-page-s2", "1.240", "Seguidores"), stat("arc-block-profile-page-s3", "312", "Siguiendo"), stat("arc-block-profile-page-s4", "6 años", "En Arc")], { width: "fill", padding: [0, 8] }),
  use("arc-block-profile-page-tabs", "arc-tabs", { "arc-tabs-overview-label": { text: "Actividad" }, "arc-tabs-activity-label": { text: "Proyectos" }, "arc-tabs-settings-label": { text: "Me gusta" } }),
  col("arc-block-profile-page-activity", 0, [
    activity("arc-block-profile-page-a1", "folder-plus", "Publicó el proyecto «Panel de facturación»", "hace 2 h", true),
    activity("arc-block-profile-page-a2", "message-circle", "Comentó en «Tokens que sobreviven al modo oscuro»", "ayer"),
    activity("arc-block-profile-page-a3", "star", "Destacó la plantilla «Onboarding en 4 pasos»", "lunes"),
  ], { width: "fill" }),
]);

export const ARC_COMMUNITY_PAGES = { helpCenter, searchResults, teamDirectory, teamShowcase, featureVoting, feedbackBoard, profilePage };

