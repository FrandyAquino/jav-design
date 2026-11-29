import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_FLOATING, SHADOW_RESTING, small, t } from "../parts.ts";
import { mark } from "../blocks/shell.ts";
import {
  avatar, badge, blockCard, box, brandMark, chip, dot, face, floating, ghost, head, iconBox, iconBtn, kbd, listRow, meter, mono, muted, primary, search,
  secondary, select, spacer, tick, toggle, use,
} from "./kit.ts";

/**
 * Bloques de cuenta y espacio de trabajo de Arc: Roles & Permissions, Invite People, Seat Manager, Integrations,
 * Settings Command, Sidebar Rail, Inbox Sidebar y Docs Sidebar.
 */

// Roles & Permissions: matriz con conmutadores por grupo y barra de revisión.
const ROLES = ["Admin", "Editor", "Lector"];
const perm = (id: string, text: string, on: boolean[], first = false): JavNode =>
  listRow(id, text, [t(`${id}-label`, text, { color: "$arc.text-secondary", width: "fill" }), ...on.map((v, i) => line(`${id}-c${i}`, 0, [tick(`${id}-c${i}-tick`, v)], { width: 96, justify: "center" }))], first, { padding: [10, 0] });

const permGroup = (id: string, title: string, rows: [string, boolean[]][], on: boolean): JavNode =>
  col(id, 0, [
    line(`${id}-head`, "$arc.space.3", [toggle(`${id}-toggle`, on), medium(`${id}-title`, title, { width: "fill" }), small(`${id}-count`, rows.length === 1 ? "1 permiso" : `${rows.length} permisos`)], { width: "fill", padding: [6, 0] }),
    ...rows.map(([text, v], i) => perm(`${id}-${i}`, text, v, i === 0)),
  ], { name: title, width: "fill", padding: [8, 16, 4, 16], radius: "$arc.radius.panel", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } });

const rolesPermissions = blockCard("arc-block-roles-permissions", "RolesPermissions", 880, [
  head("arc-block-roles-permissions-head", "Roles y permisos", "Decide qué puede hacer cada rol. Los cambios se aplican al guardar.", secondary("arc-block-roles-permissions-duplicate", "Duplicar rol")),
  line("arc-block-roles-permissions-cols", 0, [small("arc-block-roles-permissions-cols-label", "Permiso", { width: "fill" }), ...ROLES.map((r, i) => line(`arc-block-roles-permissions-col-${i}`, 0, [medium(`arc-block-roles-permissions-col-${i}-name`, r)], { width: 96, justify: "center" }))], { width: "fill", padding: [0, 16] }),
  permGroup("arc-block-roles-permissions-projects", "Proyectos", [["Ver proyectos", [true, true, true]], ["Editar y publicar", [true, true, false]], ["Borrar proyectos", [true, false, false]]], true),
  permGroup("arc-block-roles-permissions-billing", "Facturación", [["Ver facturas", [true, false, false]], ["Cambiar plan y método de pago", [true, false, false]]], false),
  permGroup("arc-block-roles-permissions-members", "Miembros", [["Invitar personas", [true, true, false]]], true),
  line("arc-block-roles-permissions-review", "$arc.space.3", [
    dot("arc-block-roles-permissions-review-dot", "$arc.warning"),
    t("arc-block-roles-permissions-review-text", "3 cambios sin guardar en Editor", { width: "fill" }),
    ghost("arc-block-roles-permissions-discard", "Descartar"),
    primary("arc-block-roles-permissions-save", "Revisar y guardar"),
  ], { name: "Barra de revisión", width: "fill", padding: [6, 6, 6, 18], radius: "$arc.radius.pill", fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING }),
], { gap: "$arc.space.4" });

// Invite People: pegado en bloque con validación, rol, medidor de asientos y pendientes.
const emailChip = (id: string, text: string, bad = false): JavNode =>
  line(id, 4, [t(`${id}-label`, text, { color: bad ? "$arc.danger" : "$arc.foreground" }), icon(`${id}-x`, "x", 14, bad ? "$arc.danger" : "$arc.text-secondary")], { name: text, height: 28, padding: [0, 6, 0, 10], radius: "$arc.radius.pill", fill: bad ? "$arc.danger-subtle" : "$arc.surface-muted", stroke: { color: bad ? "$arc.danger-border" : "$arc.border", width: 1 } });

const pendingRow = (id: string, short: string, email: string, when: string, first = false): JavNode =>
  listRow(id, email, [face(`${id}-avatar`, short), col(`${id}-copy`, 0, [medium(`${id}-email`, email), small(`${id}-when`, when)], { width: "fill" }), badge(`${id}-role`, "neutral", "Editor"), ghost(`${id}-resend`, "Reenviar")], first);

const invitePeople = blockCard("arc-block-invite-people", "InvitePeople", 640, [
  head("arc-block-invite-people-head", "Invitar a tu equipo", "Pega varios correos a la vez: separamos y comprobamos cada uno."),
  col("arc-block-invite-people-field", "$arc.space.2", [
    medium("arc-block-invite-people-field-label", "Correos"),
    line("arc-block-invite-people-box", 6, [emailChip("arc-block-invite-people-e1", "rosa@norte.studio"), emailChip("arc-block-invite-people-e2", "pablo@norte.studio"), emailChip("arc-block-invite-people-e3", "ines@norte"), emailChip("arc-block-invite-people-e4", "dani@norte.studio"), small("arc-block-invite-people-placeholder", "Añade más…", { fontSize: "$arc.text.size.sm" })], { width: "fill", wrap: true, padding: 8, radius: "$arc.radius.control", fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } }),
    small("arc-block-invite-people-error", "«ines@norte» no es un correo completo. Corrígelo o quítalo.", { color: "$arc.danger", width: "fill" }),
  ], { width: "fill" }),
  line("arc-block-invite-people-row", "$arc.space.4", [
    select("arc-block-invite-people-role", "Editor", "Rol", 220),
    col("arc-block-invite-people-seats", "$arc.space.2", [line("arc-block-invite-people-seats-top", 0, [medium("arc-block-invite-people-seats-label", "Asientos", { width: "fill" }), small("arc-block-invite-people-seats-value", "7 + 3 de 12")], { width: "fill" }), meter("arc-block-invite-people-seats-bar", 340, 0.83, "$arc.accent", 8)], { width: "fill", padding: [0, 0, 8, 0] }),
  ], { width: "fill", align: "end" }),
  primary("arc-block-invite-people-send", "Enviar 3 invitaciones", { width: "fill" }),
  col("arc-block-invite-people-pending", 0, [
    small("arc-block-invite-people-pending-title", "Pendientes", { fontWeight: "$arc.text.weight.medium" }),
    pendingRow("arc-block-invite-people-p1", "MA", "marta@lumen.io", "Enviada hace 2 días", true),
    pendingRow("arc-block-invite-people-p2", "JR", "jorge@lumen.io", "Enviada ayer"),
  ], { width: "fill" }),
]);

// Seat Manager: miembros, invitaciones y asientos libres frente a lo que pagas.
const legend = (id: string, color: string, text: string): JavNode => line(id, 6, [dot(`${id}-dot`, color), small(`${id}-text`, text, { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary" })]);

const seatManager = blockCard("arc-block-seat-manager", "SeatManager", 560, [
  head("arc-block-seat-manager-head", "Asientos", "Pagas por asiento. Los cambios se prorratean hoy.", use("arc-block-seat-manager-avatars", "arc-avatar-group")),
  col("arc-block-seat-manager-meter", "$arc.space.3", [
    line("arc-block-seat-manager-bar", 3, [box("arc-block-seat-manager-bar-members", "Miembros", 280, 12, "$arc.accent", { radius: [999, 0, 0, 999] }), box("arc-block-seat-manager-bar-invites", "Invitaciones", 80, 12, "$arc.meter-3"), box("arc-block-seat-manager-bar-open", "Libres", "fill", 12, "$arc.track", { radius: [0, 999, 999, 0] })], { width: "fill" }),
    line("arc-block-seat-manager-legend", "$arc.space.4", [legend("arc-block-seat-manager-l1", "$arc.accent", "7 miembros"), legend("arc-block-seat-manager-l2", "$arc.meter-3", "2 invitaciones"), legend("arc-block-seat-manager-l3", "$arc.track", "1 libre")], { width: "fill" }),
  ], { width: "fill" }),
  line("arc-block-seat-manager-change", "$arc.space.4", [
    use("arc-block-seat-manager-count", "arc-number", { "arc-number-label": { text: "Asientos" }, "arc-number-value": { text: "12" } }),
    col("arc-block-seat-manager-totals", "$arc.space.2", [
      line("arc-block-seat-manager-today", 0, [muted("arc-block-seat-manager-today-label", "Cargo prorrateado hoy", { width: "fill" }), medium("arc-block-seat-manager-today-value", "+18,40 €")], { width: "fill" }),
      line("arc-block-seat-manager-monthly", 0, [muted("arc-block-seat-manager-monthly-label", "Nuevo total mensual", { width: "fill" }), medium("arc-block-seat-manager-monthly-value", "144,00 €")], { width: "fill" }),
    ], { width: "fill", padding: [0, 0, 6, 0] }),
  ], { width: "fill", align: "end" }),
  primary("arc-block-seat-manager-review", "Revisar el cambio", { width: "fill" }),
  col("arc-block-seat-manager-invites", 0, [
    listRow("arc-block-seat-manager-i1", "rosa@norte.studio", [face("arc-block-seat-manager-i1-avatar", "RN", 28), t("arc-block-seat-manager-i1-email", "rosa@norte.studio", { width: "fill" }), ghost("arc-block-seat-manager-i1-resend", "Reenviar"), ghost("arc-block-seat-manager-i1-revoke", "Revocar")], true),
    listRow("arc-block-seat-manager-i2", "pablo@norte.studio", [face("arc-block-seat-manager-i2-avatar", "PN", 28), t("arc-block-seat-manager-i2-email", "pablo@norte.studio", { width: "fill" }), ghost("arc-block-seat-manager-i2-resend", "Reenviar"), ghost("arc-block-seat-manager-i2-revoke", "Revocar")]),
  ], { width: "fill", padding: ["$arc.space.2", 0, 0, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
]);

// Integrations: directorio con filtros que cuentan y Conectar / Conectada.
const integration = (id: string, letter: string, color: string, name: string, text: string, connected = false): JavNode =>
  col(id, "$arc.space.4", [
    line(`${id}-top`, "$arc.space.3", [brandMark(`${id}-mark`, letter, color, 36), spacer(`${id}-gap`), connected ? badge(`${id}-state`, "success", "Conectada") : button2(`${id}-connect`)], { width: "fill" }),
    col(`${id}-copy`, 4, [medium(`${id}-name`, name), small(`${id}-text`, text, { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary", width: "fill" })], { width: "fill" }),
  ], { name, width: "fill", padding: "$arc.space.5", radius: "$arc.radius.panel", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } });
const button2 = (id: string): JavNode => use(id, "arc-button-sm", { "arc-button-sm-label": { text: "Conectar" } });

const integrations = blockCard("arc-block-integrations", "Integrations", 960, [
  head("arc-block-integrations-head", "Integraciones", "Conecta las herramientas que ya usa tu equipo.", search("arc-block-integrations-search", "Buscar integraciones", 280)),
  line("arc-block-integrations-filters", "$arc.space.2", [chip("arc-block-integrations-f-all", "Todas", true, "24"), chip("arc-block-integrations-f-on", "Conectadas", false, "3"), chip("arc-block-integrations-f-comms", "Comunicación", false, "6"), chip("arc-block-integrations-f-dev", "Desarrollo", false, "8"), chip("arc-block-integrations-f-data", "Datos", false, "5")], { width: "fill" }),
  line("arc-block-integrations-row-1", "$arc.space.4", [
    integration("arc-block-integrations-slack", "S", "$arc.series-2", "Slack", "Avisos de despliegues y menciones en tus canales.", true),
    integration("arc-block-integrations-github", "G", "$arc.foreground", "GitHub", "Enlaza ramas y pull requests con cada tarea.", true),
    integration("arc-block-integrations-linear", "L", "$arc.series-1", "Linear", "Sincroniza incidencias en los dos sentidos."),
  ], { width: "fill" }),
  line("arc-block-integrations-row-2", "$arc.space.4", [
    integration("arc-block-integrations-figma", "F", "$arc.series-3", "Figma", "Previsualiza marcos dentro de los comentarios."),
    integration("arc-block-integrations-notion", "N", "$arc.text-secondary", "Notion", "Inserta páginas y bases de datos en vivo.", true),
    integration("arc-block-integrations-stripe", "S", "$arc.series-4", "Stripe", "Ingresos y suscripciones en tus paneles."),
  ], { width: "fill" }),
]);

// Settings Command: el buscador de ajustes crece hasta una paleta.
const result = (id: string, glyph: string, title: string, path: string, active = false): JavNode =>
  line(id, "$arc.space.3", [iconBox(`${id}-icon`, glyph, 32, active ? "$arc.surface" : "$arc.surface-muted"), col(`${id}-copy`, 0, [medium(`${id}-title`, title), small(`${id}-path`, path)], { width: "fill" }), ...(active ? [kbd(`${id}-enter`, "↵")] : [])], { name: title, width: "fill", padding: [8, 10], radius: 14, ...(active ? { fill: "$arc.surface-muted" } : {}) });

const settingsCommand = blockCard("arc-block-settings-command", "SettingsCommand", 720, [
  head("arc-block-settings-command-head", "Ajustes del espacio", "Busca cualquier ajuste y salta directo a él."),
  col("arc-block-settings-command-palette", "$arc.space.2", [
    line("arc-block-settings-command-input", "$arc.space.3", [icon("arc-block-settings-command-input-icon", "search", 18, "$arc.foreground"), t("arc-block-settings-command-query", "fact", { fontSize: "$arc.text.size.base", width: "fill" }), kbd("arc-block-settings-command-esc", "Esc")], { width: "fill", height: 52, padding: [0, 14], stroke: { color: "$arc.border-subtle", width: 1, sides: ["bottom"] } }),
    line("arc-block-settings-command-group", 0, [small("arc-block-settings-command-group-text", "Facturación")], { width: "fill", padding: [6, 10, 2, 10] }),
    result("arc-block-settings-command-r1", "receipt", "Datos de facturación", "Facturación › Empresa y NIF", true),
    result("arc-block-settings-command-r2", "file-text", "Facturas anteriores", "Facturación › Historial"),
    result("arc-block-settings-command-r3", "credit-card", "Método de pago", "Facturación › Tarjetas"),
    line("arc-block-settings-command-group-2", 0, [small("arc-block-settings-command-group-2-text", "Notificaciones")], { width: "fill", padding: [6, 10, 2, 10] }),
    result("arc-block-settings-command-r4", "bell", "Avisos de factura", "Notificaciones › Correo"),
    line("arc-block-settings-command-foot", "$arc.space.4", [line("arc-block-settings-command-nav", 6, [kbd("arc-block-settings-command-up", "↑"), kbd("arc-block-settings-command-down", "↓"), small("arc-block-settings-command-nav-text", "moverse")]), line("arc-block-settings-command-go", 6, [kbd("arc-block-settings-command-go-key", "↵"), small("arc-block-settings-command-go-text", "abrir")])], { width: "fill", padding: [10, 12], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
  ], { width: "fill", padding: [0, 8, 0, 8], ...floating() }),
]);

// Sidebar Rail: barra lateral plegada en raíl de iconos.
const railItem = (id: string, glyph: string, active = false, badgeText?: string): JavNode => ({
  id,
  type: "frame",
  name: glyph,
  width: 40,
  height: 40,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: 12,
  ...(active ? { fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RESTING } : {}),
  children: [icon(`${id}-icon`, glyph, 18, active ? "$arc.foreground" : "$arc.text-secondary"), ...(badgeText ? [dot(`${id}-badge`, "$arc.accent", 6)] : [])],
});

const projectCard = (id: string, name: string, meta: string, ratio: number): JavNode =>
  col(id, "$arc.space.3", [line(`${id}-top`, "$arc.space.2", [iconBox(`${id}-icon`, "folder", 32), spacer(`${id}-gap`), iconBtn(`${id}-more`, "ellipsis")], { width: "fill" }), medium(`${id}-name`, name), small(`${id}-meta`, meta), meter(`${id}-bar`, 180, ratio)], { name, width: "fill", padding: "$arc.space.4", radius: "$arc.radius.panel", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } });

const sidebarRail = line("arc-block-sidebar-rail", 0, [
  col("arc-block-sidebar-rail-rail", "$arc.space.2", [
    mark("arc-block-sidebar-rail-mark", "A", 32),
    box("arc-block-sidebar-rail-gap", "Hueco", 1, 8, "$arc.surface-muted"),
    railItem("arc-block-sidebar-rail-home", "house", true),
    railItem("arc-block-sidebar-rail-inbox", "inbox", false, "3"),
    railItem("arc-block-sidebar-rail-projects", "folder"),
    railItem("arc-block-sidebar-rail-reports", "chart-column"),
    railItem("arc-block-sidebar-rail-team", "users"),
    spacer("arc-block-sidebar-rail-push"),
    railItem("arc-block-sidebar-rail-settings", "settings"),
    avatar("arc-block-sidebar-rail-me", "LC", "sm"),
  ], { name: "Raíl", width: 64, height: "fill", align: "center", padding: [16, 0], fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1, sides: ["right"] } }),
  col("arc-block-sidebar-rail-main", "$arc.space.6", [
    line("arc-block-sidebar-rail-top", "$arc.space.3", [iconBtn("arc-block-sidebar-rail-toggle", "panel-left", 36, "$arc.text-secondary", { stroke: { color: "$arc.border", width: 1 } }), t("arc-block-sidebar-rail-crumb", "Inicio", { color: "$arc.text-secondary", width: "fill" }), search("arc-block-sidebar-rail-search", "Buscar", 240, "⌘K")], { width: "fill" }),
    head("arc-block-sidebar-rail-head", "Buenos días, Lucía", "Tienes 3 revisiones pendientes y un despliegue en curso.", primary("arc-block-sidebar-rail-new", "Nuevo proyecto")),
    line("arc-block-sidebar-rail-grid", "$arc.space.4", [projectCard("arc-block-sidebar-rail-p1", "Rediseño web", "Actualizado hace 2 h", 0.7), projectCard("arc-block-sidebar-rail-p2", "App móvil", "Actualizado ayer", 0.4), projectCard("arc-block-sidebar-rail-p3", "Lanzamiento Q4", "Actualizado el lunes", 0.9)], { width: "fill" }),
  ], { width: "fill", height: "fill", padding: "$arc.space.8" }),
], { name: "Arc/Block/SidebarRail", reusable: true, width: 960, height: 480, fill: "$arc.background", stroke: { color: "$arc.border", width: 1 }, radius: "$arc.radius.panel", clip: true });

// Inbox Sidebar: redactar y carpetas que aceptan correo arrastrado.
const folder = (id: string, glyph: string, text: string, count?: string, state: "active" | "drop" | "" = ""): JavNode =>
  line(id, "$arc.space.3", [icon(`${id}-icon`, glyph, 16, state ? "$arc.foreground" : "$arc.text-secondary"), t(`${id}-label`, text, { width: "fill", color: state ? "$arc.foreground" : "$arc.text-secondary", ...(state === "active" ? { fontWeight: "$arc.text.weight.medium" } : {}) }), ...(count ? [small(`${id}-count`, count)] : [])], {
    name: text,
    width: "fill",
    height: 36,
    padding: [0, 10],
    radius: 12,
    ...(state === "active" ? { fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RESTING } : state === "drop" ? { fill: "$arc.accent-tint", stroke: { color: "$arc.accent", width: 1, style: "dashed" } } : {}),
  });

const inboxSidebar = col("arc-block-inbox-sidebar", "$arc.space.4", [
  line("arc-block-inbox-sidebar-compose", "$arc.space.2", [icon("arc-block-inbox-sidebar-compose-icon", "square-pen", 16, "$arc.accent-foreground"), medium("arc-block-inbox-sidebar-compose-label", "Redactar", { color: "$arc.accent-foreground", width: "fill" }), small("arc-block-inbox-sidebar-compose-kbd", "C", { color: "$arc.accent-foreground" })], { width: "fill", height: 44, padding: [0, 14], radius: "$arc.radius.control", fill: "$arc.accent" }),
  col("arc-block-inbox-sidebar-folders", 2, [
    folder("arc-block-inbox-sidebar-inbox", "inbox", "Bandeja de entrada", "12", "active"),
    folder("arc-block-inbox-sidebar-starred", "star", "Destacados"),
    folder("arc-block-inbox-sidebar-sent", "send", "Enviados"),
    folder("arc-block-inbox-sidebar-drafts", "file-pen", "Borradores", "2"),
    folder("arc-block-inbox-sidebar-archive", "archive", "Archivo", undefined, "drop"),
    folder("arc-block-inbox-sidebar-trash", "trash-2", "Papelera"),
  ], { width: "fill" }),
  col("arc-block-inbox-sidebar-labels", 2, [
    line("arc-block-inbox-sidebar-labels-title", 0, [small("arc-block-inbox-sidebar-labels-title-text", "Etiquetas", { fontWeight: "$arc.text.weight.medium" })], { width: "fill", padding: [0, 10, 4, 10] }),
    ...([["Clientes", "$arc.series-1"], ["Facturas", "$arc.series-3"], ["Equipo", "$arc.series-4"]] as const).map(([text, color], i) =>
      line(`arc-block-inbox-sidebar-label-${i}`, "$arc.space.3", [dot(`arc-block-inbox-sidebar-label-${i}-dot`, color), t(`arc-block-inbox-sidebar-label-${i}-text`, text, { color: "$arc.text-secondary" })], { name: text, width: "fill", height: 32, padding: [0, 14] })),
  ], { width: "fill", height: "fill" }),
  col("arc-block-inbox-sidebar-storage", "$arc.space.2", [line("arc-block-inbox-sidebar-storage-top", 0, [small("arc-block-inbox-sidebar-storage-label", "Almacenamiento", { width: "fill" }), small("arc-block-inbox-sidebar-storage-value", "6,2 de 15 GB")], { width: "fill" }), meter("arc-block-inbox-sidebar-storage-bar", 248, 0.41)], { width: "fill", padding: [0, 6] }),
], { name: "Arc/Block/InboxSidebar", reusable: true, width: 280, height: 640, padding: "$arc.space.4", fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 }, radius: "$arc.radius.panel" });

// Docs Sidebar: árbol filtrable, selector de versión y esquema de la página.
const navLink = (id: string, text: string, active = false): JavNode =>
  line(id, 0, [t(`${id}-label`, text, { color: active ? "$arc.foreground" : "$arc.text-secondary", ...(active ? { fontWeight: "$arc.text.weight.medium" } : {}) })], { name: text, width: "fill", height: 32, padding: [0, 12], radius: 10, ...(active ? { fill: "$arc.surface-muted" } : {}) });

const navGroup = (id: string, title: string, links: string[], active = -1): JavNode =>
  col(id, 2, [line(`${id}-head`, 6, [icon(`${id}-chevron`, "chevron-down", 14), small(`${id}-title`, title, { fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" })], { width: "fill", padding: [6, 4] }), ...links.map((l, i) => navLink(`${id}-${i}`, l, i === active))], { name: title, width: "fill" });

const docsSidebar = line("arc-block-docs-sidebar", 0, [
  col("arc-block-docs-sidebar-nav", "$arc.space.4", [
    line("arc-block-docs-sidebar-brand", "$arc.space.2", [mark("arc-block-docs-sidebar-mark", "A"), medium("arc-block-docs-sidebar-brand-name", "Docs", { width: "fill" }), line("arc-block-docs-sidebar-version", 4, [small("arc-block-docs-sidebar-version-text", "v2.4", { color: "$arc.foreground" }), icon("arc-block-docs-sidebar-version-icon", "chevrons-up-down", 12)], { height: 28, padding: [0, 8], radius: 999, stroke: { color: "$arc.border", width: 1 } })], { width: "fill" }),
    search("arc-block-docs-sidebar-filter", "Filtrar", "fill", "/"),
    navGroup("arc-block-docs-sidebar-start", "Primeros pasos", ["Introducción", "Instalación", "Temas"], 1),
    navGroup("arc-block-docs-sidebar-components", "Componentes", ["Botón", "Campo de texto", "Diálogo", "Tabla"]),
  ], { width: 260, height: "fill", padding: "$arc.space.5", stroke: { color: "$arc.border", width: 1, sides: ["right"] } }),
  col("arc-block-docs-sidebar-article", "$arc.space.5", [
    small("arc-block-docs-sidebar-crumb", "Primeros pasos › Instalación", { fontSize: "$arc.text.size.sm" }),
    t("arc-block-docs-sidebar-title", "Instalación", { fontFamily: "$arc.font.display", fontSize: "$arc.text.size.3xl", fontWeight: "$arc.text.weight.medium", letterSpacing: -1.08 }),
    muted("arc-block-docs-sidebar-lead", "Arc se instala con la CLI de shadcn. Cada componente se copia a tu proyecto: el código es tuyo y puedes cambiarlo.", { width: "fill", fontSize: "$arc.text.size.base" }),
    medium("arc-block-docs-sidebar-h2", "Requisitos", { fontSize: "$arc.text.size.lg" }),
    muted("arc-block-docs-sidebar-p", "React 19, Tailwind v4 y un proyecto con alias de rutas configurado.", { width: "fill" }),
    col("arc-block-docs-sidebar-code", 4, [mono("arc-block-docs-sidebar-code-1", "npx shadcn@latest add @arc/button", { color: "$arc.foreground" }), mono("arc-block-docs-sidebar-code-2", "✓ components/arc/button.tsx", { color: "$arc.code.string" })], { width: "fill", padding: "$arc.space.4", radius: "$arc.radius.control", fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 } }),
  ], { width: "fill", padding: ["$arc.space.10", 48] }),
  col("arc-block-docs-sidebar-outline", 0, [use("arc-block-docs-sidebar-toc", "arc-toc", { "arc-toc-intro-label": { text: "Requisitos" }, "arc-toc-install-label": { text: "Instalar la CLI" }, "arc-toc-tokens-label": { text: "Añadir componentes" }, "arc-toc-motion-label": { text: "Actualizar" }, "arc-toc-a11y-label": { text: "Problemas comunes" } })], { width: 240, padding: ["$arc.space.10", "$arc.space.5"] }),
], { name: "Arc/Block/DocsSidebar", reusable: true, width: 1200, height: 640, fill: "$arc.background", stroke: { color: "$arc.border", width: 1 }, radius: "$arc.radius.panel", clip: true, align: "start" });

export const ARC_ACCOUNT_PAGES = { rolesPermissions, invitePeople, seatManager, integrations, settingsCommand, sidebarRail, inboxSidebar, docsSidebar };

