import type { JavNode } from "../../model/types.ts";
import { button, C, col, field, icon, LEADING, muted, R, row, S, t, title, TRACKING, W } from "./parts.ts";

/** Referencias de contenido: estado vacío, tabla de datos con barra y paginación, y hero de landing. */

// ─── 5 · Estado vacío ────────────────────────────────────────────────────────

export const EMPTY_STATE: JavNode = col("rf-empty", "Referencia · Estado vacío", [
  row("rf-empty-head", "Cabecera", [
    col("rf-empty-head-text", "Título", [
      title("rf-empty-title", "Proyectos", S.h3, "Título"),
      muted("rf-empty-sub", "Atelier Norte · 0 proyectos", "Subtítulo"),
    ], { gap: 4 }),
  ], { width: "fill" }),
  col("rf-empty-panel", "Panel vacío", [
    row("rf-empty-art", "Ilustración", [icon("rf-empty-art-icon", "folder-plus", 32, C.accent)], { width: 64, height: 64, justify: "center", radius: R.pill, fill: C.accentSoft }),
    col("rf-empty-copy", "Mensaje", [
      t("rf-empty-copy-title", "Todavía no hay proyectos", "Título del mensaje", { fontSize: S.h4, fontWeight: W.semibold, textAlign: "center" }),
      muted("rf-empty-copy-body", "Un proyecto agrupa pantallas, componentes y comentarios de un mismo producto. Crea el primero o importa un archivo .jav o .fig.", "Explicación", { width: 440, textAlign: "center", lineHeight: LEADING.relaxed }),
    ], { gap: 8, align: "center" }),
    row("rf-empty-actions", "Acciones", [
      button("rf-empty-create", "Crear proyecto", "primary", { icon: "plus" }),
      button("rf-empty-import", "Importar archivo", "secondary", { icon: "upload" }),
    ], { gap: 12 }),
    row("rf-empty-help", "Enlace · Ver cómo organizar proyectos", [
      t("rf-empty-help-label", "Ver cómo organizar proyectos", "Etiqueta", { fontWeight: W.semibold, color: C.accent }),
      icon("rf-empty-help-icon", "arrow-up-right", 16, C.accent),
    ], { gap: 4, height: 40 }),
  ], { width: "fill", gap: 24, padding: [64, 48], align: "center", radius: R.lg, fill: C.surface, stroke: { color: C.line, width: 1, style: "dashed" } }),
], { x: 6060, y: 0, width: 960, height: "hug", gap: 32, padding: 48, fill: C.paper });

// ─── 6 · Tabla de datos con barra de herramientas y paginación ──────────────

const COLS = [
  { key: "pedido", label: "Pedido", width: 140 as const },
  { key: "cliente", label: "Cliente", width: "fill" as const },
  { key: "fecha", label: "Fecha", width: 160 as const },
  { key: "estado", label: "Estado", width: 200 as const },
  { key: "importe", label: "Importe", width: 140 as const, right: true },
];
type Status = "Entregado" | "En reparto" | "Pendiente de pago" | "Devuelto";
const TONE: Record<Status, string> = { Entregado: C.positive, "En reparto": C.accent, "Pendiente de pago": C.warm, Devuelto: C.negative };
const ROWS: [string, string, string, Status, string][] = [
  ["A-20931", "Lucía Ferrer", "18 nov 2026", "Entregado", "248,90 €"],
  ["A-20930", "Taller Ibáñez S.L.", "18 nov 2026", "En reparto", "1.120,00 €"],
  ["A-20929", "Marcos Ruiz", "17 nov 2026", "Pendiente de pago", "64,50 €"],
  ["A-20928", "Clínica Arrabal", "17 nov 2026", "Entregado", "532,15 €"],
  ["A-20927", "Nerea Solís", "16 nov 2026", "Devuelto", "89,00 €"],
  ["A-20926", "Grupo Vela", "16 nov 2026", "Entregado", "2.310,40 €"],
];

const headerRow: JavNode = row("rf-table-header", "Fila de cabecera", COLS.map((c) => t(`rf-table-h-${c.key}`, c.label, `Columna · ${c.label}`, {
  width: c.width, fontSize: S.xs, fontWeight: W.semibold, color: C.muted, textTransform: "uppercase", letterSpacing: TRACKING.wide, ...(c.right ? { textAlign: "right" } : {}),
})), { width: "fill", height: 44, gap: 16, padding: [0, 24], fill: C.paper, stroke: { color: C.line, width: 1, sides: ["bottom"] } });

const dataRow = ([id, client, date, status, amount]: (typeof ROWS)[number], last: boolean): JavNode => {
  const key = id.toLowerCase();
  return row(`rf-table-${key}`, `Fila · ${id}`, [
    t(`rf-table-${key}-id`, id, "Pedido", { width: 140, fontWeight: W.semibold }),
    t(`rf-table-${key}-client`, client, "Cliente", { width: "fill" }),
    muted(`rf-table-${key}-date`, date, "Fecha", { width: 160 }),
    row(`rf-table-${key}-status`, "Estado", [
      { id: `rf-table-${key}-dot`, type: "ellipse", name: "Indicador", width: 8, height: 8, fill: TONE[status] },
      t(`rf-table-${key}-status-text`, status, "Texto del estado"),
    ], { width: 200, gap: 8 }),
    t(`rf-table-${key}-amount`, amount, "Importe", { width: 140, fontWeight: W.semibold, textAlign: "right" }),
  ], { width: "fill", height: 56, gap: 16, padding: [0, 24], ...(last ? {} : { stroke: { color: C.line, width: 1, sides: ["bottom"] } }) });
};

const pageButton = (key: string, label: string, active = false): JavNode =>
  row(`rf-table-page-${key}`, `Botón · Página ${label}`, [t(`rf-table-page-${key}-label`, label, "Número", { fontWeight: active ? W.semibold : W.regular, ...(active ? {} : { color: C.muted }) })], {
    width: 36, height: 36, justify: "center", radius: R.sm, ...(active ? { fill: C.accentSoft } : {}),
  });
const arrowButton = (key: string, glyph: string, label: string): JavNode =>
  row(`rf-table-page-${key}`, `Botón · ${label}`, [icon(`rf-table-page-${key}-icon`, glyph, 16, C.ink)], { width: 36, height: 36, justify: "center", radius: R.sm, stroke: { color: C.line, width: 1 } });

export const DATA_TABLE: JavNode = col("rf-table", "Referencia · Tabla de datos", [
  row("rf-table-head", "Cabecera", [
    title("rf-table-title", "Pedidos", S.h3, "Título"),
    muted("rf-table-count", "1.284 este mes", "Recuento"),
  ], { gap: 12, align: "baseline" }),
  row("rf-table-toolbar", "Barra de herramientas", [
    row("rf-table-filters", "Búsqueda y filtros", [
      row("rf-table-search-wrap", "Búsqueda", [field("rf-table-search", "Buscar pedidos", "Buscar por cliente o n.º de pedido", { placeholder: true, leading: "search", bare: true })], { width: 320 }),
      button("rf-table-status", "Estado: todos", "secondary", { trailing: "chevron-down" }),
      button("rf-table-date", "Últimos 30 días", "secondary", { icon: "calendar", trailing: "chevron-down" }),
    ], { gap: 12 }),
    row("rf-table-actions", "Acciones", [
      button("rf-table-export", "Exportar CSV", "ghost", { icon: "download" }),
      button("rf-table-new", "Nuevo pedido", "primary", { icon: "plus" }),
    ], { gap: 12 }),
  ], { width: "fill", justify: "between" }),
  col("rf-table-grid", "Tabla", [headerRow, ...ROWS.map((r, i) => dataRow(r, i === ROWS.length - 1))], {
    width: "fill", radius: R.md, fill: C.surface, stroke: { color: C.line, width: 1 }, clip: true,
  }),
  row("rf-table-pagination", "Paginación", [
    muted("rf-table-range", "Mostrando 1–6 de 1.284 pedidos", "Rango"),
    row("rf-table-pages", "Páginas", [
      arrowButton("prev", "chevron-left", "Página anterior"),
      pageButton("1", "1", true),
      pageButton("2", "2"),
      pageButton("3", "3"),
      muted("rf-table-page-gap", "…", "Elipsis"),
      pageButton("214", "214"),
      arrowButton("next", "chevron-right", "Página siguiente"),
    ], { gap: 4 }),
  ], { width: "fill", justify: "between" }),
], { x: 7140, y: 0, width: 1280, height: "hug", gap: 24, padding: 48, fill: C.paper });

// ─── 7 · Hero de landing (sin blobs ni degradados) ───────────────────────────

const navLink = (key: string, label: string): JavNode => row(`rf-hero-nav-${key}`, `Enlace · ${label}`, [t(`rf-hero-nav-${key}-label`, label, "Etiqueta")], { height: 40 });

const TASKS: [string, string, string, boolean][] = [
  ["tomate", "Pedir 6 kg de tomate pera", "Huerta Lluch · antes de las 10:00", true],
  ["arroz", "Revisar ficha del arroz meloso", "Cambió el precio del caldo de ave", true],
  ["pan", "Merma de ayer: 2,4 kg de pan", "Ajusta la masa de hoy a 18 kg", false],
  ["alergenos", "Actualizar alérgenos de la carta", "Nuevo postre con frutos secos", false],
];

const task = ([key, label, detail, done]: (typeof TASKS)[number], i: number): JavNode => row(`rf-hero-task-${key}`, `Tarea · ${label}`, [
  row(`rf-hero-task-${key}-check`, done ? "Casilla marcada" : "Casilla", done ? [icon(`rf-hero-task-${key}-tick`, "check", 16, C.onAccent)] : [], {
    width: 24, height: 24, justify: "center", radius: R.sm, ...(done ? { fill: C.accent } : { stroke: { color: C.line, width: 2 } }),
  }),
  col(`rf-hero-task-${key}-text`, "Texto", [
    t(`rf-hero-task-${key}-label`, label, "Tarea", { fontWeight: W.semibold, ...(done ? { color: C.muted, textDecoration: "line-through" } : {}) }),
    muted(`rf-hero-task-${key}-detail`, detail, "Detalle", { fontSize: S.xs }),
  ], { width: "fill", gap: 4 }),
], { width: "fill", gap: 16, padding: [16, 0], align: "start", ...(i < TASKS.length - 1 ? { stroke: { color: C.line, width: 1, sides: ["bottom"] } } : {}) });

export const LANDING_HERO: JavNode = col("rf-hero", "Referencia · Hero de landing", [
  row("rf-hero-nav", "Navegación", [
    row("rf-hero-brand", "Marca", [
      row("rf-hero-brand-mark", "Logotipo", [icon("rf-hero-brand-icon", "utensils-crossed", 16, C.onAccent)], { width: 32, height: 32, justify: "center", radius: R.sm, fill: C.accent }),
      t("rf-hero-brand-name", "Mesa", "Nombre", { fontSize: S.h4, fontWeight: W.bold }),
    ], { gap: 12 }),
    row("rf-hero-links", "Enlaces", [navLink("producto", "Producto"), navLink("precios", "Precios"), navLink("cocinas", "Para cocinas"), navLink("entrar", "Entrar")], { gap: 32 }),
    button("rf-hero-nav-cta", "Pedir una demo", "secondary"),
  ], { width: "fill", justify: "between", padding: [24, 0] }),
  row("rf-hero-main", "Hero", [
    col("rf-hero-copy", "Mensaje", [
      title("rf-hero-title", "Tu cocina, al día antes del primer servicio.", S.display, "Titular", { width: "fill" }),
      muted("rf-hero-lede", "Mesa junta los pedidos a proveedores, las fichas técnicas y las mermas en una sola lista de mañana. Pensada para cocinas de 2 a 15 personas, sin formación ni contratos anuales.", "Entradilla", {
        width: "fill", fontSize: S.lg, lineHeight: LEADING.relaxed, maxWidth: 520,
      }),
      row("rf-hero-ctas", "Acciones", [
        button("rf-hero-cta", "Probar 30 días gratis", "primary", { height: 48 }),
        button("rf-hero-how", "Ver cómo funciona · 3 min", "ghost", { height: 48, icon: "circle-play" }),
      ], { gap: 12 }),
      row("rf-hero-trust", "Garantías", [
        ["tarjeta", "Sin tarjeta"],
        ["cancela", "Cancela cuando quieras"],
        ["ue", "Datos alojados en la UE"],
      ].map(([key, label]) => row(`rf-hero-trust-${key}`, label!, [icon(`rf-hero-trust-${key}-icon`, "check", 16, C.muted), muted(`rf-hero-trust-${key}-text`, label!, "Texto")], { gap: 8 })), { gap: 24 }),
    ], { width: "fill", gap: 32 }),
    col("rf-hero-product", "Vista del producto · Lista de mañana", [
      row("rf-hero-product-head", "Cabecera de la lista", [
        col("rf-hero-product-titles", "Títulos", [
          t("rf-hero-product-title", "Lista de mañana", "Título", { fontSize: S.h4, fontWeight: W.semibold }),
          muted("rf-hero-product-date", "Martes 19 · Cocina central", "Fecha"),
        ], { gap: 4 }),
        muted("rf-hero-product-progress", "2 de 4", "Progreso", { fontWeight: W.semibold }),
      ], { width: "fill", justify: "between", align: "start", padding: [0, 0, 8, 0] }),
      ...TASKS.map(task),
    ], { width: 520, padding: 32, radius: R.lg, fill: C.surface, stroke: { color: C.line, width: 1 } }),
  ], { width: "fill", gap: 64, align: "center" }),
], { x: 8540, y: 0, width: 1440, height: "hug", gap: 64, padding: [0, 128, 128, 128], fill: C.paper });
