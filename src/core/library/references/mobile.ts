import type { JavNode } from "../../model/types.ts";
import { button, C, col, field, icon, LEADING, muted, R, row, S, t, title, W } from "./parts.ts";

/** Referencias móviles (390×844): acceso y lista con barra de pestañas. Todo lo tocable mide ≥ 44 px. */

// ─── 4 · Acceso en móvil ─────────────────────────────────────────────────────

const link = (id: string, label: string): JavNode =>
  row(id, `Enlace · ${label}`, [t(`${id}-label`, label, "Etiqueta", { fontWeight: W.semibold, color: C.accent })], { height: 44 });

export const MOBILE_LOGIN: JavNode = col("rf-login", "Referencia · Acceso móvil", [
  row("rf-login-mark", "Marca", [icon("rf-login-mark-icon", "layout-dashboard", 24, C.onAccent)], { width: 48, height: 48, justify: "center", radius: R.md, fill: C.accent }),
  col("rf-login-heading", "Encabezado", [
    title("rf-login-title", "Hola de nuevo", S.h2, "Título"),
    muted("rf-login-sub", "Entra para seguir con los proyectos de Atelier Norte.", "Subtítulo", { width: "fill", fontSize: S.lg, lineHeight: LEADING.relaxed }),
  ], { width: "fill", gap: 8 }),
  col("rf-login-form", "Formulario", [
    field("rf-login-email", "Correo electrónico", "nerea@ateliernorte.es", { height: 48 }),
    field("rf-login-pass", "Contraseña", "••••••••••", {
      height: 48,
      trailing: row("rf-login-pass-show", "Botón · Mostrar contraseña", [icon("rf-login-pass-show-icon", "eye", 20, C.muted)], { width: 44, height: 44, justify: "center", radius: R.sm }),
    }),
    row("rf-login-forgot-row", "Recuperar", [link("rf-login-forgot", "¿Has olvidado la contraseña?")], { width: "fill", justify: "end" }),
  ], { width: "fill", gap: 16 }),
  col("rf-login-actions", "Acciones", [
    button("rf-login-submit", "Entrar", "primary", { height: 52, width: "fill" }),
    button("rf-login-magic", "Recibir un enlace por correo", "secondary", { height: 52, width: "fill", icon: "mail" }),
  ], { width: "fill", gap: 12 }),
  { id: "rf-login-spacer", type: "frame", name: "Espacio flexible", width: "fill", height: "fill" },
  row("rf-login-signup", "Alta", [
    muted("rf-login-signup-text", "¿Aún no tienes cuenta?", "Texto"),
    link("rf-login-signup-link", "Crear una"),
  ], { width: "fill", gap: 4, justify: "center" }),
], { x: 5040, y: 0, width: 390, height: 844, gap: 32, padding: [64, 24, 24, 24], fill: C.paper, clip: true });

// ─── 8 · Lista móvil con barra de pestañas ───────────────────────────────────

type Order = { key: string; initials: string; name: string; detail: string; amount: string; status: string; tone: string };
const ORDERS: Order[] = [
  { key: "lucia", initials: "LF", name: "Lucía Ferrer", detail: "2 artículos · entrega 18:30", amount: "48,90 €", status: "En reparto", tone: C.accent },
  { key: "taller", initials: "TI", name: "Taller Ibáñez", detail: "6 artículos · entrega mañana", amount: "312,00 €", status: "Preparando", tone: C.warm },
  { key: "marcos", initials: "MR", name: "Marcos Ruiz", detail: "1 artículo · recogida en tienda", amount: "19,50 €", status: "Listo", tone: C.positive },
  { key: "clinica", initials: "CA", name: "Clínica Arrabal", detail: "4 artículos · entrega 12:00", amount: "126,40 €", status: "Entregado", tone: C.positive },
  { key: "nerea", initials: "NS", name: "Nerea Solís", detail: "3 artículos · devolución parcial", amount: "62,00 €", status: "Devuelto", tone: C.negative },
];

const orderRow = (o: Order): JavNode => row(`rf-list-${o.key}`, `Elemento · ${o.name}`, [
  row(`rf-list-${o.key}-avatar`, "Avatar", [t(`rf-list-${o.key}-initials`, o.initials, "Iniciales", { fontWeight: W.semibold })], { width: 40, height: 40, justify: "center", radius: R.pill, fill: C.accentSoft }),
  col(`rf-list-${o.key}-text`, "Texto", [
    t(`rf-list-${o.key}-name`, o.name, "Nombre", { fontSize: S.lg, fontWeight: W.semibold }),
    muted(`rf-list-${o.key}-detail`, o.detail, "Detalle"),
  ], { width: "fill", gap: 4 }),
  col(`rf-list-${o.key}-meta`, "Importe y estado", [
    t(`rf-list-${o.key}-amount`, o.amount, "Importe", { fontSize: S.lg, fontWeight: W.semibold }),
    row(`rf-list-${o.key}-status`, "Estado", [
      { id: `rf-list-${o.key}-dot`, type: "ellipse", name: "Indicador", width: 8, height: 8, fill: o.tone },
      muted(`rf-list-${o.key}-status-text`, o.status, "Texto del estado", { fontSize: S.xs }),
    ], { gap: 4 }),
  ], { gap: 4, align: "end" }),
], { width: "fill", height: 72, gap: 12, padding: [0, 24], stroke: { color: C.line, width: 1, sides: ["bottom"] } });

const TABS = [
  ["inicio", "house", "Inicio"],
  ["pedidos", "package", "Pedidos"],
  ["clientes", "users", "Clientes"],
  ["ajustes", "settings", "Ajustes"],
] as const;

const tab = (key: string, glyph: string, label: string, active: boolean): JavNode => col(`rf-list-tab-${key}`, `Tab · ${label}`, [
  icon(`rf-list-tab-${key}-icon`, glyph, 24, active ? C.accent : C.muted),
  t(`rf-list-tab-${key}-label`, label, "Etiqueta", { fontSize: S.xs, fontWeight: active ? W.semibold : W.regular, color: active ? C.accent : C.muted }),
], { width: "fill", height: 56, gap: 4, align: "center", justify: "center" });

export const MOBILE_LIST: JavNode = col("rf-list", "Referencia · Lista móvil", [
  col("rf-list-head", "Cabecera", [
    row("rf-list-head-top", "Título y acción", [
      title("rf-list-title", "Pedidos", S.h2, "Título"),
      row("rf-list-add", "Botón · Nuevo pedido", [icon("rf-list-add-icon", "plus", 24, C.onAccent)], { width: 44, height: 44, justify: "center", radius: R.pill, fill: C.accent }),
    ], { width: "fill", justify: "between" }),
    field("rf-list-search", "Buscar", "Cliente o n.º de pedido", { height: 44, placeholder: true, leading: "search", bare: true }),
    row("rf-list-filters", "Filtros", [
      row("rf-list-chip-hoy", "Chip · Hoy", [t("rf-list-chip-hoy-label", "Hoy · 5", "Etiqueta", { fontWeight: W.semibold, color: C.onAccent })], { height: 44, padding: [0, 16], radius: R.pill, fill: C.ink }),
      row("rf-list-chip-semana", "Chip · Esta semana", [t("rf-list-chip-semana-label", "Esta semana", "Etiqueta")], { height: 44, padding: [0, 16], radius: R.pill, stroke: { color: C.line, width: 1 } }),
      row("rf-list-chip-todos", "Chip · Todos", [t("rf-list-chip-todos-label", "Todos", "Etiqueta")], { height: 44, padding: [0, 16], radius: R.pill, stroke: { color: C.line, width: 1 } }),
    ], { gap: 8 }),
  ], { width: "fill", gap: 16, padding: [48, 24, 16, 24] }),
  col("rf-list-items", "Lista de pedidos", [
    row("rf-list-group", "Grupo · Hoy", [muted("rf-list-group-text", "Hoy, martes 18", "Texto", { fontSize: S.xs, fontWeight: W.semibold })], { width: "fill", padding: [16, 24, 8, 24] }),
    ...ORDERS.map(orderRow),
  ], { width: "fill", height: "fill", gap: 0, fill: C.surface }),
  row("rf-list-tabbar", "Barra de pestañas", TABS.map(([key, glyph, label], i) => tab(key, glyph, label, i === 1)), {
    width: "fill",
    padding: [4, 8, 24, 8],
    fill: C.surface,
    stroke: { color: C.line, width: 1, sides: ["top"] },
  }),
], { x: 5550, y: 0, width: 390, height: 844, fill: C.paper, clip: true });
