import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_FLOATING, small, t } from "../parts.ts";
import { button, heading, use } from "./shell.ts";

/**
 * Bloques de cuenta de Arc (composiciones con instancias del kit): Settings Page, Billing Overview,
 * Team Members, API Keys y Security Settings.
 */

/** Tarjeta de sección: `radius-surface`, borde y relleno de superficie. */
const panel = (id: string, name: string, children: JavNode[], extra: Partial<JavNode> = {}): JavNode =>
  col(id, "$arc.space.5", children, { name, width: "fill", padding: "$arc.space.6", radius: "$arc.radius.surface", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, ...extra });

const sectionHead = (id: string, title: string, description: string, action?: JavNode): JavNode =>
  line(id, "$arc.space.4", [col(`${id}-text`, 2, [t(`${id}-title`, title, { fontSize: "$arc.text.size.base", fontWeight: "$arc.text.weight.medium" }), t(`${id}-description`, description, { color: "$arc.text-secondary", width: "fill" })], { width: "fill" }), ...(action ? [action] : [])], { width: "fill", align: "start" });

/** Fila de lista con divisor arriba (salvo la primera). */
const listRow = (id: string, name: string, children: JavNode[], first = false): JavNode =>
  line(id, "$arc.space.3", children, { name, width: "fill", padding: ["$arc.space.3", 0], ...(first ? {} : { stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }) });

const initials = (id: string, text: string, size = 36): JavNode => ({ id, type: "frame", name: "Avatar", width: size, height: size, layout: "horizontal", align: "center", justify: "center", radius: 999, fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 }, children: [small(`${id}-text`, text, { fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" })] });
const iconBox = (id: string, glyph: string): JavNode => ({ id, type: "frame", name: "Icono", width: 36, height: 36, layout: "horizontal", align: "center", justify: "center", radius: 12, fill: "$arc.surface-muted", children: [icon(`${id}-icon`, glyph, 18, "$arc.foreground")] });
const rolePill = (id: string, text: string): JavNode => line(id, 4, [t(`${id}-label`, text, { color: "$arc.text-secondary" }), icon(`${id}-chevron`, "chevron-down", 14)], { name: "Rol", height: 32, padding: [0, 8, 0, 12], radius: "$arc.radius.control", stroke: { color: "$arc.border", width: 1 } });
const more = (id: string): JavNode => ({ id, type: "frame", name: "Más", width: 32, height: 32, layout: "horizontal", align: "center", justify: "center", radius: "$arc.radius.control", children: [icon(`${id}-icon`, "ellipsis", 16, "$arc.text-secondary")] });
const mono = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { fontFamily: "$arc.font.mono", fontSize: 13, letterSpacing: 0, ...extra });
const field = (id: string, ref: string, labelText: string, value: string): JavNode =>
  use(id, ref, { [`${ref}-label`]: { text: labelText }, [`${ref}-value`]: { text: value }, ...(ref === "arc-input" ? { "arc-input-hint": { visible: false } } : {}) }, { width: "fill" });

const settingsNav = (id: string, text: string, active = false): JavNode =>
  line(id, 0, [t(`${id}-label`, text, { color: active ? "$arc.foreground" : "$arc.text-secondary", ...(active ? { fontWeight: "$arc.text.weight.medium" } : {}) })], { name: text, width: "fill", height: 36, padding: [0, 12], radius: 12, ...(active ? { fill: "$arc.surface-muted" } : {}) });

const switchRow = (id: string, ref: string, title: string, description: string, first = false): JavNode =>
  listRow(id, title, [col(`${id}-copy`, 2, [medium(`${id}-title`, title), small(`${id}-description`, description)], { width: "fill" }), use(`${id}-switch`, ref, { [`${ref}-label`]: { visible: false } })], first);

const settingsPage = line(
  "arc-block-settings",
  "$arc.space.10",
  [
    col("arc-block-settings-nav", 2, [
      heading("arc-block-settings-title", "Ajustes"),
      { id: "arc-block-settings-nav-gap", type: "frame", name: "Hueco", width: 1, height: 12 },
      settingsNav("arc-block-settings-nav-profile", "Perfil", true),
      settingsNav("arc-block-settings-nav-account", "Cuenta"),
      settingsNav("arc-block-settings-nav-notifications", "Notificaciones"),
      settingsNav("arc-block-settings-nav-billing", "Facturación"),
      settingsNav("arc-block-settings-nav-security", "Seguridad"),
    ], { width: 200 }),
    col("arc-block-settings-content", "$arc.space.6", [
      panel("arc-block-settings-profile", "Perfil", [
        sectionHead("arc-block-settings-profile-head", "Perfil", "Así te ven los demás en Atlas."),
        line("arc-block-settings-avatar-row", "$arc.space.4", [use("arc-block-settings-avatar", "arc-avatar-lg"), button("arc-block-settings-avatar-change", "arc-button-secondary", "Cambiar foto"), button("arc-block-settings-avatar-remove", "arc-button-ghost", "Quitar")], { width: "fill" }),
        line("arc-block-settings-names", "$arc.space.4", [field("arc-block-settings-name", "arc-input", "Nombre", "Jav Studio"), field("arc-block-settings-handle", "arc-input", "Usuario", "@jav")], { width: "fill", align: "start" }),
        field("arc-block-settings-zone", "arc-select", "Zona horaria", "Madrid (GMT+1)"),
      ]),
      panel("arc-block-settings-notifications", "Notificaciones", [
        sectionHead("arc-block-settings-notifications-head", "Notificaciones", "Elige qué te avisamos y por dónde."),
        col("arc-block-settings-switches", 0, [
          switchRow("arc-block-settings-mentions", "arc-switch", "Menciones", "Cuando alguien te nombra en un comentario.", true),
          switchRow("arc-block-settings-digest", "arc-switch-off", "Resumen semanal", "Un correo cada lunes con la actividad del equipo."),
        ], { width: "fill" }),
      ]),
      line("arc-block-settings-savebar", "$arc.space.3", [
        icon("arc-block-settings-savebar-icon", "circle-alert", 16, "$arc.warning"),
        t("arc-block-settings-savebar-text", "Tienes cambios sin guardar", { width: "fill" }),
        button("arc-block-settings-discard", "arc-button-ghost", "Descartar"),
        button("arc-block-settings-save", "arc-button", "Guardar"),
      ], { name: "Barra de guardado", width: "fill", padding: [6, 6, 6, 18], radius: "$arc.radius.pill", fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING }),
    ], { width: 640 }),
  ],
  { name: "Arc/Block/SettingsPage", reusable: true, width: 960, align: "start", padding: "$arc.space.8", fill: "$arc.background" },
);

const invoice = (id: string, date: string, amount: string, first = false): JavNode =>
  listRow(id, date, [t(`${id}-date`, date, { width: "fill" }), t(`${id}-amount`, amount, { color: "$arc.text-secondary" }), use(`${id}-status`, "arc-badge-success", { "arc-badge-success-label": { text: "Pagada" } }), icon(`${id}-download`, "download", 16, "$arc.text-secondary")], first);

const billingOverview = col(
  "arc-block-billing",
  "$arc.space.5",
  [
    panel("arc-block-billing-plan", "Plan", [
      line("arc-block-billing-plan-head", "$arc.space.4", [
        col("arc-block-billing-plan-copy", "$arc.space.2", [
          line("arc-block-billing-plan-name-row", "$arc.space.2", [t("arc-block-billing-plan-name", "Plan Pro", { fontSize: "$arc.text.size.base", fontWeight: "$arc.text.weight.medium" }), use("arc-block-billing-plan-cycle", "arc-badge-info", { "arc-badge-info-label": { text: "Mensual" } })]),
          line("arc-block-billing-plan-price-row", "$arc.space.2", [heading("arc-block-billing-plan-price", "72 €", "$arc.text.size.3xl"), t("arc-block-billing-plan-price-note", "al mes · 6 asientos", { color: "$arc.text-secondary" })], { align: "end" }),
        ], { width: "fill" }),
        button("arc-block-billing-change", "arc-button-secondary", "Cambiar plan"),
      ], { width: "fill", align: "start" }),
    ]),
    use("arc-block-billing-usage", "arc-usage-meter", undefined, { width: "fill" }),
    panel("arc-block-billing-method", "Método de pago", [
      line("arc-block-billing-card", "$arc.space.3", [iconBox("arc-block-billing-card-icon", "credit-card"), col("arc-block-billing-card-copy", 0, [medium("arc-block-billing-card-number", "Visa •••• 4242"), small("arc-block-billing-card-expiry", "Caduca 08/28")], { width: "fill" }), button("arc-block-billing-card-update", "arc-button-ghost", "Actualizar")], { width: "fill" }),
    ]),
    panel("arc-block-billing-invoices", "Facturas", [
      sectionHead("arc-block-billing-invoices-head", "Facturas", "Las últimas tres; el resto, en tu correo."),
      col("arc-block-billing-invoice-list", 0, [invoice("arc-block-billing-inv-1", "1 oct 2026", "72,00 €", true), invoice("arc-block-billing-inv-2", "1 sep 2026", "72,00 €"), invoice("arc-block-billing-inv-3", "1 ago 2026", "60,00 €")], { width: "fill" }),
    ]),
  ],
  { name: "Arc/Block/BillingOverview", reusable: true, width: 640 },
);

const member = (id: string, short: string, name: string, email: string, role: string, first = false): JavNode =>
  listRow(id, name, [initials(`${id}-avatar`, short), col(`${id}-copy`, 0, [medium(`${id}-name`, name), small(`${id}-email`, email)], { width: "fill" }), rolePill(`${id}-role`, role), more(`${id}-more`)], first);

const pending = (id: string, email: string): JavNode =>
  listRow(id, email, [{ id: `${id}-avatar`, type: "frame", name: "Avatar", width: 36, height: 36, layout: "horizontal", align: "center", justify: "center", radius: 999, stroke: { color: "$arc.border-strong", width: 1, style: "dashed" }, children: [icon(`${id}-icon`, "mail", 16)] }, col(`${id}-copy`, 0, [t(`${id}-email`, email, { color: "$arc.text-secondary" }), small(`${id}-state`, "Invitación enviada hace 2 días")], { width: "fill" }), button(`${id}-resend`, "arc-button-ghost", "Reenviar")]);

const teamMembers = panel(
  "arc-block-team",
  "Arc/Block/TeamMembers",
  [
    sectionHead("arc-block-team-head", "Miembros", "Invita a tu equipo y decide qué puede hacer cada persona.", small("arc-block-team-seats", "6 de 10 asientos", { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary" })),
    line("arc-block-team-invite", "$arc.space.2", [
      line("arc-block-team-invite-field", 6, [line("arc-block-team-invite-chip", 4, [t("arc-block-team-invite-chip-label", "rosa@norte.studio"), icon("arc-block-team-invite-chip-x", "x", 14, "$arc.text-secondary")], { height: 28, padding: [0, 6, 0, 10], radius: "$arc.radius.pill", fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 } }), t("arc-block-team-invite-placeholder", "Añade más correos…", { color: "$arc.text-muted", width: "fill" })], { width: "fill", height: 44, padding: [0, 8], radius: "$arc.radius.control", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } }),
      rolePill("arc-block-team-invite-role", "Puede editar"),
      button("arc-block-team-invite-send", "arc-button", "Invitar"),
    ], { width: "fill" }),
    col("arc-block-team-list", 0, [
      member("arc-block-team-jav", "JV", "Jav (tú)", "jav@jav.studio", "Propietario", true),
      member("arc-block-team-lucia", "LC", "Lucía Campos", "lucia@jav.studio", "Admin"),
      member("arc-block-team-andres", "AM", "Andrés Mora", "andres@jav.studio", "Puede editar"),
      pending("arc-block-team-pending", "marta@lumen.io"),
    ], { width: "fill" }),
  ],
  { reusable: true, width: 640 },
);

const keyRow = (id: string, name: string, prefix: string, used: string, first = false): JavNode =>
  listRow(id, name, [
    iconBox(`${id}-icon`, "key-round"),
    col(`${id}-copy`, 2, [medium(`${id}-name`, name), mono(`${id}-prefix`, prefix, { color: "$arc.text-muted", fontSize: 12 })], { width: "fill" }),
    small(`${id}-used`, used, { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary" }),
    more(`${id}-more`),
  ], first);

const apiKeys = panel(
  "arc-block-api-keys",
  "Arc/Block/ApiKeys",
  [
    sectionHead("arc-block-api-keys-head", "Claves de API", "Úsalas para llamar a la API desde tu servidor. Nunca en el navegador.", button("arc-block-api-keys-create", "arc-button", "Crear clave")),
    col("arc-block-api-keys-secret", "$arc.space.3", [
      line("arc-block-api-keys-secret-title-row", "$arc.space.2", [icon("arc-block-api-keys-secret-icon", "circle-check", 16, "$arc.success"), medium("arc-block-api-keys-secret-title", "Clave creada: cópiala ahora, no la volverás a ver")], { width: "fill" }),
      line("arc-block-api-keys-secret-row", "$arc.space.2", [
        line("arc-block-api-keys-secret-value-box", 0, [mono("arc-block-api-keys-secret-value", "sk_live_51Hq…9f2a7c", { width: "fill" })], { width: "fill", height: 36, padding: [0, 12], radius: 12, fill: "$arc.surface", stroke: { color: "$arc.success-border", width: 1 } }),
        use("arc-block-api-keys-secret-copy", "arc-copy-button"),
      ], { width: "fill" }),
    ], { width: "fill", padding: "$arc.space.4", radius: "$arc.radius.control", fill: "$arc.success-subtle", stroke: { color: "$arc.success-border", width: 1 } }),
    col("arc-block-api-keys-list", 0, [
      keyRow("arc-block-api-keys-prod", "Producción", "sk_live_…9f2a", "Usada hace 3 min", true),
      keyRow("arc-block-api-keys-ci", "CI", "sk_live_…41bd", "Usada ayer"),
      keyRow("arc-block-api-keys-test", "Pruebas", "sk_test_…07ce", "Nunca usada"),
    ], { width: "fill" }),
  ],
  { reusable: true, width: 640 },
);

const session = (id: string, glyph: string, device: string, place: string, current = false, first = false): JavNode =>
  listRow(id, device, [
    iconBox(`${id}-icon`, glyph),
    col(`${id}-copy`, 0, [medium(`${id}-device`, device), small(`${id}-place`, place)], { width: "fill" }),
    current ? use(`${id}-badge`, "arc-badge-success", { "arc-badge-success-label": { text: "Este dispositivo" } }) : button(`${id}-revoke`, "arc-button-ghost", "Cerrar sesión"),
  ], first);

const securitySettings = col(
  "arc-block-security",
  "$arc.space.5",
  [
    panel("arc-block-security-2fa", "Verificación en dos pasos", [
      line("arc-block-security-2fa-row", "$arc.space.4", [
        iconBox("arc-block-security-2fa-icon", "shield-check"),
        col("arc-block-security-2fa-copy", 2, [line("arc-block-security-2fa-title-row", "$arc.space.2", [medium("arc-block-security-2fa-title", "Verificación en dos pasos"), use("arc-block-security-2fa-badge", "arc-badge-success", { "arc-badge-success-label": { text: "Activada" } })]), small("arc-block-security-2fa-description", "Con una app de autenticación. Tienes 8 códigos de respaldo.", { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary" })], { width: "fill" }),
        button("arc-block-security-2fa-manage", "arc-button-secondary", "Gestionar"),
      ], { width: "fill" }),
    ]),
    panel("arc-block-security-password", "Contraseña", [
      sectionHead("arc-block-security-password-head", "Contraseña", "Cambiada hace 4 meses."),
      line("arc-block-security-password-fields", "$arc.space.4", [
        use("arc-block-security-password-current", "arc-password", { "arc-password-label": { text: "Actual" } }, { width: "fill" }),
        use("arc-block-security-password-new", "arc-password", { "arc-password-label": { text: "Nueva" } }, { width: "fill" }),
      ], { width: "fill" }),
      line("arc-block-security-password-actions", 0, [button("arc-block-security-password-save", "arc-button", "Cambiar contraseña")], { width: "fill", justify: "end" }),
    ]),
    panel("arc-block-security-sessions", "Sesiones", [
      sectionHead("arc-block-security-sessions-head", "Sesiones activas", "Cierra las que no reconozcas.", button("arc-block-security-sessions-all", "arc-button-danger", "Cerrar las demás")),
      col("arc-block-security-session-list", 0, [
        session("arc-block-security-session-mac", "laptop", "MacBook Pro · Chrome", "Madrid · ahora", true, true),
        session("arc-block-security-session-phone", "smartphone", "iPhone · Safari", "Valencia · hace 2 días"),
      ], { width: "fill" }),
    ]),
  ],
  { name: "Arc/Block/SecuritySettings", reusable: true, width: 640 },
);

export const ARC_ACCOUNT_BLOCKS = { settingsPage, billingOverview, teamMembers, apiKeys, securitySettings };
