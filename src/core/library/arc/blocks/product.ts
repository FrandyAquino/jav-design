import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_FLOATING, SHADOW_RESTING, small, t } from "../parts.ts";
import { button, heading, use } from "./shell.ts";

/**
 * Bloques de producto de Arc: Kanban Board, Inbox, Week Calendar, Checkout, Cart Drawer, Notification
 * Center y Command Palette. Composiciones con instancias del kit.
 */

const floating = (radius: number | string = "$arc.radius.panel"): Partial<JavNode> => ({ radius, fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING });
const face = (id: string, text: string, size = 24): JavNode => ({ id, type: "frame", name: "Avatar", width: size, height: size, layout: "horizontal", align: "center", justify: "center", radius: 999, fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 }, children: [small(`${id}-text`, text, { fontSize: size < 28 ? 10 : 12, fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" })] });
const iconBox = (id: string, glyph: string, size = 36, fill = "$arc.surface-muted"): JavNode => ({ id, type: "frame", name: "Icono", width: size, height: size, layout: "horizontal", align: "center", justify: "center", radius: 12, fill, children: [icon(`${id}-icon`, glyph, 18, "$arc.foreground")] });
const kbd = (id: string, text: string): JavNode => line(id, 0, [small(`${id}-text`, text, { fontSize: 11 })], { name: "Tecla", height: 20, padding: [0, 6], radius: 6, stroke: { color: "$arc.border", width: 1 } });
const row = (id: string, left: string, right: string, strong = false): JavNode =>
  line(id, "$arc.space.3", [t(`${id}-label`, left, { color: strong ? "$arc.foreground" : "$arc.text-secondary", width: "fill", ...(strong ? { fontWeight: "$arc.text.weight.medium" } : {}) }), t(`${id}-value`, right, strong ? { fontWeight: "$arc.text.weight.medium" } : {})], { name: left, width: "fill" });
const rule = (id: string): JavNode => ({ id, type: "frame", name: "Divisor", width: "fill", height: 1, fill: "$arc.border-subtle" });

// Kanban ---------------------------------------------------------------------------------------------

type Tone = "info" | "success" | "warning" | "danger" | "neutral";
const badgeRef = (tone: Tone) => (tone === "neutral" ? "arc-badge" : `arc-badge-${tone}`);

function task(id: string, tag: [string, Tone], title: string, who: string, comments: number): JavNode {
  return col(id, 10, [
    use(`${id}-tag`, badgeRef(tag[1]), { [`${badgeRef(tag[1])}-label`]: { text: tag[0] } }),
    medium(`${id}-title`, title, { width: "fill" }),
    line(`${id}-foot`, "$arc.space.3", [face(`${id}-who`, who), { id: `${id}-spacer`, type: "frame", name: "Hueco", width: "fill", height: 1 }, icon(`${id}-comments-icon`, "message-square", 14), small(`${id}-comments`, String(comments))], { width: "fill" }),
  ], { name: title, width: "fill", padding: 14, radius: 18, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RESTING });
}

const lane = (id: string, name: string, color: string, tasks: JavNode[]): JavNode =>
  col(id, 8, [
    line(`${id}-head`, 8, [{ id: `${id}-dot`, type: "ellipse", name: "Color", width: 8, height: 8, fill: color }, medium(`${id}-name`, name, { width: "fill" }), small(`${id}-count`, String(tasks.length))], { width: "fill", padding: [4, 4, 8, 4] }),
    ...tasks,
  ], { name, width: "fill", padding: 12, radius: "$arc.radius.panel", fill: "$arc.surface-muted" });

const kanban = col(
  "arc-block-kanban",
  "$arc.space.6",
  [
    line("arc-block-kanban-head", "$arc.space.4", [heading("arc-block-kanban-title", "Sprint 24"), use("arc-block-kanban-team", "arc-avatar-group"), { id: "arc-block-kanban-spacer", type: "frame", name: "Hueco", width: "fill", height: 1 }, button("arc-block-kanban-new", "arc-button", "Nueva tarea")], { width: "fill" }),
    line("arc-block-kanban-lanes", "$arc.space.4", [
      lane("arc-block-kanban-todo", "Por hacer", "$arc.text-muted", [task("arc-block-kanban-t1", ["Diseño", "info"], "Estados vacíos del panel", "LC", 3), task("arc-block-kanban-t2", ["Copy", "neutral"], "Textos del onboarding", "AM", 1)]),
      lane("arc-block-kanban-doing", "En curso", "$arc.accent", [task("arc-block-kanban-t3", ["Front", "info"], "Tabla de facturas con filtros", "JV", 5)]),
      lane("arc-block-kanban-review", "Revisión", "$arc.warning", [task("arc-block-kanban-t4", ["Bug", "danger"], "El toast tapa el botón en móvil", "RS", 2), task("arc-block-kanban-t5", ["QA", "warning"], "Accesibilidad del menú", "LC", 0)]),
      lane("arc-block-kanban-done", "Hecho", "$arc.success", [task("arc-block-kanban-t6", ["Front", "success"], "Selector de acento", "AM", 4)]),
    ], { width: "fill", align: "start" }),
  ],
  { name: "Arc/Block/KanbanBoard", reusable: true, width: 1200, padding: "$arc.space.8", fill: "$arc.background" },
);

// Inbox ----------------------------------------------------------------------------------------------

function mail(id: string, from: string, time: string, subject: string, preview: string, unread = false, active = false): JavNode {
  return col(id, 4, [
    line(`${id}-top`, 8, [...(unread ? [{ id: `${id}-dot`, type: "ellipse" as const, name: "No leído", width: 8, height: 8, fill: "$arc.accent" }] : []), medium(`${id}-from`, from, { width: "fill", ...(unread ? {} : { fontWeight: "$arc.text.weight.regular" }) }), small(`${id}-time`, time)], { width: "fill" }),
    t(`${id}-subject`, subject, { width: "fill", maxLines: 1, ...(unread ? { fontWeight: "$arc.text.weight.medium" } : { color: "$arc.text-secondary" }) }),
    small(`${id}-preview`, preview, { width: "fill", maxLines: 1 }),
  ], { name: subject, width: "fill", padding: [12, 14], radius: 16, ...(active ? { fill: "$arc.surface-muted" } : {}) });
}

const inbox = line(
  "arc-block-inbox",
  0,
  [
    col("arc-block-inbox-list", "$arc.space.3", [
      line("arc-block-inbox-toolbar", "$arc.space.2", [use("arc-block-inbox-search", "arc-search", { "arc-search-value": { text: "Buscar en la bandeja" } }, { width: "fill" })], { width: "fill" }),
      use("arc-block-inbox-filter", "arc-segmented", { "arc-segmented-day-label": { text: "Todo" }, "arc-segmented-week-label": { text: "No leídos" }, "arc-segmented-month-label": { text: "Marcados" } }),
      col("arc-block-inbox-mails", 2, [
        mail("arc-block-inbox-m1", "Lucía Campos", "10:42", "Revisión del panel de facturación", "Te dejo los comentarios sobre la tabla y los filtros…", true, true),
        mail("arc-block-inbox-m2", "Stripe", "09:15", "Tu pago de octubre se procesó", "Recibimos 72,00 € por el plan Pro.", true),
        mail("arc-block-inbox-m3", "Andrés Mora", "Ayer", "Ideas para el onboarding", "¿Y si la checklist aparece solo la primera semana?"),
        mail("arc-block-inbox-m4", "Norte Studio", "Lun", "Propuesta de colaboración", "Nos encantaría usar Arc en nuestro próximo proyecto."),
      ], { width: "fill" }),
    ], { width: 380, height: "fill", padding: "$arc.space.4", stroke: { color: "$arc.border", width: 1, sides: ["right"] } }),
    col("arc-block-inbox-reader", "$arc.space.6", [
      col("arc-block-inbox-reader-head", "$arc.space.4", [
        heading("arc-block-inbox-reader-subject", "Revisión del panel de facturación"),
        line("arc-block-inbox-reader-from", "$arc.space.3", [face("arc-block-inbox-reader-face", "LC", 36), col("arc-block-inbox-reader-who", 0, [medium("arc-block-inbox-reader-name", "Lucía Campos"), small("arc-block-inbox-reader-email", "lucia@jav.studio · para ti")], { width: "fill" }), small("arc-block-inbox-reader-time", "Hoy, 10:42", { fontSize: "$arc.text.size.sm" })], { width: "fill" }),
      ], { width: "fill", padding: [0, 0, "$arc.space.5", 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["bottom"] } }),
      t("arc-block-inbox-reader-p1", "Hola, Jav: le di una vuelta a la tabla de facturas. Los filtros funcionan bien, pero el estado «Vencido» se pierde un poco cuando la fila está seleccionada.", { width: "fill", color: "$arc.text-secondary", lineHeight: 1.6 }),
      t("arc-block-inbox-reader-p2", "Propongo usar el badge con borde y subir el contraste del texto. ¿Lo vemos mañana en la revisión?", { width: "fill", color: "$arc.text-secondary", lineHeight: 1.6 }),
      col("arc-block-inbox-reply", "$arc.space.3", [
        t("arc-block-inbox-reply-text", "Escribe una respuesta…", { color: "$arc.text-muted", width: "fill" }),
        line("arc-block-inbox-reply-actions", "$arc.space.2", [icon("arc-block-inbox-reply-attach", "paperclip", 16, "$arc.text-secondary"), { id: "arc-block-inbox-reply-spacer", type: "frame", name: "Hueco", width: "fill", height: 1 }, button("arc-block-inbox-reply-send", "arc-button-sm", "Responder")], { width: "fill" }),
      ], { width: "fill", padding: "$arc.space.4", radius: "$arc.radius.panel", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } }),
    ], { width: "fill", padding: "$arc.space.8" }),
  ],
  { name: "Arc/Block/Inbox", reusable: true, width: 1200, height: 640, align: "start", fill: "$arc.background" },
);

// Week Calendar -------------------------------------------------------------------------------------

const DAY_W = 122;
const HOUR_H = 56;
const HOURS = ["09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00"];
const DAYS = ["Lun 26", "Mar 27", "Mié 28", "Jue 29", "Vie 30", "Sáb 31", "Dom 1"];
const TODAY = 4;

type Ev = { day: number; start: number; hours: number; title: string; tone: "accent" | "success" | "warning" };
const EVENTS: Ev[] = [
  { day: 0, start: 0.5, hours: 1, title: "Daily", tone: "accent" },
  { day: 1, start: 2, hours: 2, title: "Taller de diseño", tone: "success" },
  { day: 2, start: 0.5, hours: 1, title: "Daily", tone: "accent" },
  { day: 2, start: 4, hours: 1.5, title: "Entrevista", tone: "warning" },
  { day: 3, start: 1, hours: 3, title: "Bloque de foco", tone: "accent" },
  { day: 4, start: 0.5, hours: 1, title: "Daily", tone: "accent" },
  { day: 4, start: 5, hours: 1.5, title: "Demo del sprint", tone: "success" },
];
const EV_STYLE = { accent: ["$arc.accent-subtle", "$arc.accent"], success: ["$arc.success-subtle", "$arc.success"], warning: ["$arc.warning-subtle", "$arc.warning"] } as const;

// Cada día es un marco sin layout: las líneas de hora y los eventos se colocan con y según su hora.
function dayColumn(i: number): JavNode {
  const events = EVENTS.filter((e) => e.day === i);
  return {
    id: `arc-block-calendar-day-${i}`,
    type: "frame",
    name: DAYS[i],
    width: DAY_W,
    height: HOURS.length * HOUR_H,
    layout: "none",
    stroke: { color: "$arc.border-subtle", width: 1, sides: ["left"] },
    ...(i === TODAY ? { fill: "$arc.surface-muted" } : {}),
    children: [
      ...HOURS.map((_, h) => ({ id: `arc-block-calendar-day-${i}-line-${h}`, type: "frame" as const, name: "Hora", x: 0, y: h * HOUR_H, width: DAY_W, height: 1, fill: "$arc.border-subtle" })),
      ...events.map((e, k) => {
        const [fill, edge] = EV_STYLE[e.tone];
        const id = `arc-block-calendar-ev-${i}-${k}`;
        return col(id, 2, [medium(`${id}-title`, e.title, { fontSize: "$arc.text.size.xs", letterSpacing: 0, width: "fill" }), small(`${id}-time`, `${HOURS[Math.floor(e.start)].slice(0, 2)}:${e.start % 1 ? "30" : "00"}`)], {
          name: e.title,
          x: 4,
          y: e.start * HOUR_H + 2,
          width: DAY_W - 8,
          height: e.hours * HOUR_H - 4,
          padding: [6, 8],
          radius: 10,
          fill,
          stroke: { color: edge, width: 3, sides: ["left"] },
          clip: true,
        });
      }),
    ],
  };
}

const weekCalendar = col(
  "arc-block-calendar",
  "$arc.space.5",
  [
    line("arc-block-calendar-head", "$arc.space.3", [
      heading("arc-block-calendar-title", "Octubre 2026"),
      line("arc-block-calendar-nav", 2, [icon("arc-block-calendar-prev", "chevron-left", 18, "$arc.text-secondary"), icon("arc-block-calendar-next", "chevron-right", 18, "$arc.text-secondary")]),
      { id: "arc-block-calendar-spacer", type: "frame", name: "Hueco", width: "fill", height: 1 },
      button("arc-block-calendar-today", "arc-button-secondary", "Hoy"),
      use("arc-block-calendar-view", "arc-segmented"),
    ], { width: "fill" }),
    col("arc-block-calendar-grid", 0, [
      line("arc-block-calendar-days", 0, [
        { id: "arc-block-calendar-corner", type: "frame", name: "Esquina", width: 56, height: 44 },
        ...DAYS.map((d, i) => {
          const [name, num] = d.split(" ");
          return line(`arc-block-calendar-dayhead-${i}`, 6, [small(`arc-block-calendar-dayhead-${i}-name`, name, { fontSize: "$arc.text.size.sm" }), i === TODAY ? line(`arc-block-calendar-dayhead-${i}-badge`, 0, [medium(`arc-block-calendar-dayhead-${i}-num`, num, { color: "$arc.accent-foreground" })], { width: 26, height: 26, justify: "center", radius: 999, fill: "$arc.accent" }) : medium(`arc-block-calendar-dayhead-${i}-num`, num)], { name: d, width: DAY_W, height: 44, justify: "center" });
        }),
      ], { width: "fill", stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } }),
      line("arc-block-calendar-body", 0, [
        col("arc-block-calendar-hours", 0, HOURS.map((h, i) => line(`arc-block-calendar-hour-${i}`, 0, [small(`arc-block-calendar-hour-${i}-text`, h)], { name: h, width: 56, height: HOUR_H, align: "start" })), { width: 56 }),
        ...DAYS.map((_, i) => dayColumn(i)),
      ], { width: "fill", align: "start" }),
    ], { width: "fill", radius: "$arc.radius.panel", stroke: { color: "$arc.border", width: 1 }, clip: true }),
  ],
  { name: "Arc/Block/WeekCalendar", reusable: true, width: 960, padding: "$arc.space.6", fill: "$arc.background" },
);

// Checkout y carrito --------------------------------------------------------------------------------

const product = (id: string, glyph: string, name: string, detail: string, price: string, stepper = false): JavNode =>
  line(id, "$arc.space.3", [
    iconBox(`${id}-image`, glyph, 56),
    col(`${id}-copy`, 2, [medium(`${id}-name`, name), small(`${id}-detail`, detail, { fontSize: "$arc.text.size.sm" }), ...(stepper ? [line(`${id}-qty`, 10, [icon(`${id}-minus`, "minus", 14, "$arc.text-secondary"), medium(`${id}-qty-value`, "1"), icon(`${id}-plus`, "plus", 14, "$arc.text-secondary")], { height: 28, padding: [0, 10], radius: 999, stroke: { color: "$arc.border", width: 1 } })] : [])], { width: "fill" }),
    medium(`${id}-price`, price),
  ], { name, width: "fill", align: "start" });

const field = (id: string, ref: string, labelText: string, value: string): JavNode =>
  use(id, ref, { [`${ref}-label`]: { text: labelText }, [`${ref}-value`]: { text: value }, ...(ref === "arc-input" ? { "arc-input-hint": { visible: false } } : {}) }, { width: "fill" });

const checkout = line(
  "arc-block-checkout",
  "$arc.space.10",
  [
    col("arc-block-checkout-form", "$arc.space.6", [
      heading("arc-block-checkout-title", "Pago"),
      col("arc-block-checkout-contact", "$arc.space.4", [medium("arc-block-checkout-contact-title", "Contacto", { fontSize: "$arc.text.size.base" }), field("arc-block-checkout-email", "arc-input", "Correo", "jav@jav.studio")], { width: "fill" }),
      col("arc-block-checkout-shipping", "$arc.space.4", [
        medium("arc-block-checkout-shipping-title", "Envío", { fontSize: "$arc.text.size.base" }),
        field("arc-block-checkout-address", "arc-input", "Dirección", "Calle Mayor 12, 3º"),
        line("arc-block-checkout-city-row", "$arc.space.4", [field("arc-block-checkout-city", "arc-input", "Ciudad", "Madrid"), field("arc-block-checkout-zip", "arc-input", "Código postal", "28013")], { width: "fill", align: "start" }),
      ], { width: "fill" }),
      col("arc-block-checkout-payment", "$arc.space.4", [
        medium("arc-block-checkout-payment-title", "Tarjeta", { fontSize: "$arc.text.size.base" }),
        line("arc-block-checkout-card", "$arc.space.2", [icon("arc-block-checkout-card-icon", "credit-card", 16), t("arc-block-checkout-card-number", "4242 4242 4242 4242", { width: "fill" }), small("arc-block-checkout-card-exp", "08/28   123", { fontSize: "$arc.text.size.sm" })], { width: "fill", height: 44, padding: [0, "$arc.space.3"], radius: "$arc.radius.control", fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } }),
      ], { width: "fill" }),
    ], { width: "fill" }),
    col("arc-block-checkout-summary", "$arc.space.5", [
      medium("arc-block-checkout-summary-title", "Tu pedido", { fontSize: "$arc.text.size.base" }),
      product("arc-block-checkout-p1", "headphones", "Auriculares Arc", "Grafito", "89,00 €"),
      product("arc-block-checkout-p2", "briefcase", "Funda de viaje", "Arena", "24,90 €"),
      rule("arc-block-checkout-rule-1"),
      col("arc-block-checkout-totals", "$arc.space.2", [row("arc-block-checkout-subtotal", "Subtotal", "113,90 €"), row("arc-block-checkout-ship", "Envío", "14,50 €"), row("arc-block-checkout-total", "Total", "128,40 €", true)], { width: "fill" }),
      button("arc-block-checkout-pay", "arc-button-lg", "Pagar 128,40 €", { width: "fill" }),
      line("arc-block-checkout-secure", 6, [icon("arc-block-checkout-secure-icon", "lock", 14), small("arc-block-checkout-secure-text", "Pago cifrado. No guardamos tu tarjeta.")], { width: "fill", justify: "center" }),
    ], { width: 360, padding: "$arc.space.6", radius: "$arc.radius.surface", fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 } }),
  ],
  { name: "Arc/Block/Checkout", reusable: true, width: 960, align: "start", padding: "$arc.space.8", fill: "$arc.background" },
);

const cartDrawer = col(
  "arc-block-cart",
  0,
  [
    line("arc-block-cart-head", "$arc.space.3", [medium("arc-block-cart-title", "Tu carrito", { fontSize: "$arc.text.size.lg", width: "fill" }), small("arc-block-cart-count", "3 artículos", { fontSize: "$arc.text.size.sm" }), icon("arc-block-cart-close", "x", 18, "$arc.text-secondary")], { width: "fill", padding: "$arc.space.5", stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } }),
    col("arc-block-cart-items", "$arc.space.5", [
      product("arc-block-cart-p1", "headphones", "Auriculares Arc", "Grafito", "89,00 €", true),
      product("arc-block-cart-p2", "briefcase", "Funda de viaje", "Arena", "24,90 €", true),
      product("arc-block-cart-p3", "cable", "Cable USB-C", "1 m", "14,00 €", true),
    ], { width: "fill", height: "fill", padding: "$arc.space.5" }),
    col("arc-block-cart-foot", "$arc.space.4", [
      row("arc-block-cart-subtotal", "Subtotal", "127,90 €", true),
      small("arc-block-cart-note", "Envío e impuestos se calculan al pagar.", { fontSize: "$arc.text.size.sm" }),
      button("arc-block-cart-checkout", "arc-button", "Ir a pagar", { width: "fill" }),
    ], { width: "fill", padding: "$arc.space.5", stroke: { color: "$arc.border", width: 1, sides: ["top"] } }),
  ],
  { name: "Arc/Block/CartDrawer", reusable: true, width: 400, height: 640, ...floating(), radius: ["$arc.radius.panel", 0, 0, "$arc.radius.panel"] },
);

// Notificaciones y paleta ---------------------------------------------------------------------------

function notification(id: string, who: string, name: string, action: string, time: string, unread = false): JavNode {
  return line(id, "$arc.space.3", [
    face(`${id}-face`, who, 36),
    col(`${id}-copy`, 2, [line(`${id}-text`, 4, [medium(`${id}-name`, name), t(`${id}-action`, action, { color: "$arc.text-secondary" })], { width: "fill", wrap: true }), small(`${id}-time`, time)], { width: "fill" }),
    ...(unread ? [{ id: `${id}-dot`, type: "ellipse" as const, name: "No leída", width: 8, height: 8, fill: "$arc.accent" }] : []),
  ], { name: `${name} ${action}`, width: "fill", align: "start", padding: [10, 12], radius: 16, ...(unread ? { fill: "$arc.surface-muted" } : {}) });
}

const notificationCenter = col(
  "arc-block-notifications",
  "$arc.space.3",
  [
    line("arc-block-notifications-head", "$arc.space.2", [medium("arc-block-notifications-title", "Notificaciones", { fontSize: "$arc.text.size.base", width: "fill" }), button("arc-block-notifications-read", "arc-button-ghost", "Marcar todo leído")], { width: "fill", padding: [4, 4, 0, 12] }),
    use("arc-block-notifications-tabs", "arc-segmented", { "arc-segmented-day-label": { text: "Todo" }, "arc-segmented-week-label": { text: "Menciones" }, "arc-segmented-month-label": { text: "Equipo" } }),
    small("arc-block-notifications-today", "Hoy", { fontWeight: "$arc.text.weight.medium" }),
    notification("arc-block-notifications-n1", "LC", "Lucía", "te mencionó en «Tabla de facturas»", "hace 5 min", true),
    notification("arc-block-notifications-n2", "AM", "Andrés", "aprobó tu revisión", "hace 1 h", true),
    small("arc-block-notifications-yesterday", "Ayer", { fontWeight: "$arc.text.weight.medium" }),
    notification("arc-block-notifications-n3", "RS", "Rosa", "se unió a Atlas", "ayer, 18:20"),
  ],
  { name: "Arc/Block/NotificationCenter", reusable: true, width: 400, padding: "$arc.space.3", ...floating() },
);

const command = (id: string, glyph: string, text: string, shortcut?: string, active = false): JavNode =>
  line(id, 10, [icon(`${id}-icon`, glyph, 16, active ? "$arc.foreground" : "$arc.text-secondary"), t(`${id}-label`, text, { width: "fill" }), ...(shortcut ? [kbd(`${id}-kbd`, shortcut)] : [])], { name: text, width: "fill", height: 40, padding: [0, 12], radius: 14, ...(active ? { fill: "$arc.surface-muted" } : {}) });

const group = (id: string, text: string): JavNode => line(id, 0, [small(`${id}-text`, text, { fontWeight: "$arc.text.weight.medium" })], { name: text, width: "fill", padding: [8, 12, 4, 12] });

const commandPalette = col(
  "arc-block-command",
  0,
  [
    line("arc-block-command-search", "$arc.space.3", [icon("arc-block-command-search-icon", "search", 18), t("arc-block-command-query", "Crear pro", { fontSize: "$arc.text.size.base", width: "fill" }), kbd("arc-block-command-esc", "esc")], { width: "fill", height: 56, padding: [0, "$arc.space.5"], stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } }),
    col("arc-block-command-list", 2, [
      group("arc-block-command-group-1", "Acciones"),
      command("arc-block-command-new", "folder-plus", "Crear proyecto", "⌘N", true),
      command("arc-block-command-invite", "user-plus", "Invitar a alguien", "⌘I"),
      group("arc-block-command-group-2", "Ir a"),
      command("arc-block-command-projects", "folder", "Proyectos"),
      command("arc-block-command-settings", "settings", "Ajustes", "⌘,"),
    ], { width: "fill", padding: [10, 8] }),
    line("arc-block-command-foot", "$arc.space.4", [
      line("arc-block-command-hint-nav", 6, [kbd("arc-block-command-kbd-up", "↑"), kbd("arc-block-command-kbd-down", "↓"), small("arc-block-command-hint-nav-text", "navegar")]),
      line("arc-block-command-hint-open", 6, [kbd("arc-block-command-kbd-enter", "↵"), small("arc-block-command-hint-open-text", "abrir")]),
    ], { width: "fill", height: 44, padding: [0, "$arc.space.5"], fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1, sides: ["top"] } }),
  ],
  { name: "Arc/Block/CommandPalette", reusable: true, width: 600, clip: true, ...floating("$arc.radius.surface") },
);

export const ARC_PRODUCT_BLOCKS = { kanban, inbox, weekCalendar, checkout, cartDrawer, notificationCenter, commandPalette };
