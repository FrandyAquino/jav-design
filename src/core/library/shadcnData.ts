import type { JavNode } from "../model/types.ts";
import { SHADOW_SM, SHADOW_XS, t } from "./shadcnParts.ts";

/**
 * Datos y presentación de shadcn/ui: Table, Accordion, Collapsible, Skeleton, Aspect Ratio, Scroll Area, Carousel,
 * Chart (barras), Empty, Item, Kbd y Spinner.
 */

const icon = (id: string, name: string, size = 16, color = "$muted-foreground", extra: Partial<JavNode> = {}): JavNode => ({ id, type: "icon", icon: name, width: size, height: size, color, ...extra });

// ── Table ────────────────────────────────────────────────────────────────────

const COLS: { width: number | "fill"; right?: boolean }[] = [{ width: 100 }, { width: "fill" }, { width: "fill" }, { width: 100, right: true }];

const tableRow = (id: string, cells: string[], kind: "head" | "body" | "foot"): JavNode => ({
  id,
  type: "frame",
  name: kind === "head" ? "TableHeader" : kind === "foot" ? "TableFooter" : `Fila · ${cells[0]}`,
  width: "fill",
  layout: "horizontal",
  align: "center",
  ...(kind === "head" ? { height: 40 } : {}),
  padding: kind === "head" ? [0, 8] : 8,
  ...(kind === "foot" ? { fill: "$muted" } : {}),
  stroke: { color: "$border", width: 1, sides: [kind === "foot" ? "top" : "bottom"] },
  children: cells.map((text, i) => {
    const col = kind === "foot" && i === 0 ? { width: "fill" as const } : COLS[kind === "foot" ? 3 : i];
    const strong = kind !== "body" || i === 0;
    return t(`${id}-c${i}`, text, {
      width: col.width,
      ...(col.right || (kind === "foot" && i === 1) ? { textAlign: "right" as const } : {}),
      ...(strong ? { fontWeight: "$text.weight.medium" } : {}),
    });
  }),
});

const table: JavNode = {
  id: "sh-table",
  type: "frame",
  name: "shadcn/Table",
  reusable: true,
  width: 480,
  layout: "vertical",
  children: [
    tableRow("sh-table-head", ["Factura", "Estado", "Método", "Importe"], "head"),
    tableRow("sh-table-r1", ["INV001", "Pagada", "Tarjeta", "250,00 €"], "body"),
    tableRow("sh-table-r2", ["INV002", "Pendiente", "PayPal", "150,00 €"], "body"),
    tableRow("sh-table-r3", ["INV003", "Sin pagar", "Transferencia", "350,00 €"], "body"),
    tableRow("sh-table-r4", ["INV004", "Pagada", "Tarjeta", "450,00 €"], "body"),
    tableRow("sh-table-foot", ["Total", "1.200,00 €"], "foot"),
    {
      id: "sh-table-caption",
      type: "frame",
      name: "TableCaption",
      width: "fill",
      layout: "horizontal",
      justify: "center",
      padding: [16, 0, 0, 0],
      children: [t("sh-table-caption-text", "Lista de tus facturas recientes.", { color: "$muted-foreground" })],
    },
  ],
};

// ── Accordion ────────────────────────────────────────────────────────────────

const accordionItem = (id: string, title: string, body: string | null, last = false): JavNode => ({
  id,
  type: "frame",
  name: title,
  width: "fill",
  layout: "vertical",
  ...(last ? {} : { stroke: { color: "$border", width: 1, sides: ["bottom"] } }),
  children: [
    {
      id: `${id}-trigger`,
      type: "frame",
      name: "Trigger",
      width: "fill",
      layout: "horizontal",
      align: "center",
      justify: "between",
      gap: 16,
      padding: [16, 0],
      children: [t(`${id}-title`, title, { fontWeight: "$text.weight.medium", width: "fill" }), icon(`${id}-chevron`, body ? "chevron-up" : "chevron-down", 16)],
    },
    ...(body ? [{ id: `${id}-content`, type: "frame" as const, name: "Content", width: "fill" as const, layout: "vertical" as const, padding: [0, 0, 16, 0] as [number, number, number, number], children: [t(`${id}-body`, body, { width: "fill", lineHeight: "$text.leading.normal" })] }] : []),
  ],
});

const accordion: JavNode = {
  id: "sh-accordion",
  type: "frame",
  name: "shadcn/Accordion",
  reusable: true,
  width: 400,
  layout: "vertical",
  children: [
    accordionItem("sh-accordion-1", "¿Es accesible?", "Sí. Sigue el patrón de diseño WAI-ARIA y se maneja por completo con el teclado."),
    accordionItem("sh-accordion-2", "¿Tiene estilos?", null),
    accordionItem("sh-accordion-3", "¿Está animado?", null, true),
  ],
};

// ── Collapsible ──────────────────────────────────────────────────────────────

const repo = (id: string, name: string): JavNode => ({
  id,
  type: "frame",
  name,
  width: "fill",
  layout: "horizontal",
  align: "center",
  padding: [8, 16],
  radius: "$radius.md",
  stroke: { color: "$border", width: 1 },
  children: [t(`${id}-name`, name, { fontFamily: "Geist Mono" })],
});

const collapsible: JavNode = {
  id: "sh-collapsible",
  type: "frame",
  name: "shadcn/Collapsible",
  reusable: true,
  width: 350,
  layout: "vertical",
  gap: 8,
  children: [
    {
      id: "sh-collapsible-head",
      type: "frame",
      name: "Cabecera",
      width: "fill",
      layout: "horizontal",
      align: "center",
      justify: "between",
      gap: 16,
      padding: [0, 16],
      children: [
        t("sh-collapsible-title", "@jav tiene 3 repositorios", { fontWeight: "$text.weight.semibold" }),
        {
          id: "sh-collapsible-toggle",
          type: "frame",
          name: "Trigger",
          width: 32,
          height: 32,
          layout: "horizontal",
          align: "center",
          justify: "center",
          radius: "$radius.md",
          children: [icon("sh-collapsible-toggle-icon", "chevrons-up-down", 16, "$foreground")],
        },
      ],
    },
    repo("sh-collapsible-r1", "@radix-ui/primitives"),
    repo("sh-collapsible-r2", "@radix-ui/colors"),
    repo("sh-collapsible-r3", "@stitches/react"),
  ],
};

// ── Skeleton ─────────────────────────────────────────────────────────────────

const bone = (id: string, width: number, height: number, radius: string | number = "$radius.md"): JavNode => ({ id, type: "frame", name: "Skeleton", width, height, radius, fill: "$accent" });

const skeleton: JavNode = {
  id: "sh-skeleton",
  type: "frame",
  name: "shadcn/Skeleton",
  reusable: true,
  layout: "vertical",
  gap: 12,
  children: [
    bone("sh-skeleton-media", 250, 125, "$radius.xl"),
    {
      id: "sh-skeleton-row",
      type: "frame",
      name: "Fila",
      layout: "horizontal",
      align: "center",
      gap: 16,
      children: [
        bone("sh-skeleton-avatar", 48, 48, 999),
        { id: "sh-skeleton-lines", type: "frame", name: "Líneas", layout: "vertical", gap: 8, children: [bone("sh-skeleton-line-1", 186, 16), bone("sh-skeleton-line-2", 150, 16)] },
      ],
    },
  ],
};

// ── Aspect Ratio ─────────────────────────────────────────────────────────────

const aspectRatio: JavNode = {
  id: "sh-aspect-ratio",
  type: "frame",
  name: "shadcn/AspectRatio",
  reusable: true,
  width: 448,
  height: 252,
  layout: "vertical",
  align: "center",
  justify: "center",
  gap: 8,
  radius: "$radius.lg",
  fill: "$muted",
  clip: true,
  children: [icon("sh-aspect-ratio-icon", "image", 32), t("sh-aspect-ratio-label", "16 : 9", { fontSize: "$text.size.xs", color: "$muted-foreground" })],
};

// ── Scroll Area ──────────────────────────────────────────────────────────────

const TAGS = ["v1.2.0-beta.50", "v1.2.0-beta.49", "v1.2.0-beta.48", "v1.2.0-beta.47", "v1.2.0-beta.46", "v1.2.0-beta.45", "v1.2.0-beta.44"];

const scrollArea: JavNode = {
  id: "sh-scroll-area",
  type: "frame",
  name: "shadcn/ScrollArea",
  reusable: true,
  width: 192,
  height: 288,
  layout: "horizontal",
  radius: "$radius.md",
  stroke: { color: "$border", width: 1 },
  clip: true,
  children: [
    {
      id: "sh-scroll-area-viewport",
      type: "frame",
      name: "Viewport",
      width: "fill",
      height: "fill",
      layout: "vertical",
      gap: 8,
      padding: 16,
      clip: true,
      children: [
        t("sh-scroll-area-title", "Etiquetas", { fontWeight: "$text.weight.medium", lineHeight: "$text.leading.none" }),
        { id: "sh-scroll-area-gap", type: "frame", name: "Espacio", width: "fill", height: 8 },
        ...TAGS.flatMap((tag, i): JavNode[] => [
          t(`sh-scroll-area-tag-${i}`, tag),
          { id: `sh-scroll-area-sep-${i}`, type: "frame", name: "Separator", width: "fill", height: 1, fill: "$border" },
        ]),
      ],
    },
    {
      id: "sh-scroll-area-bar",
      type: "frame",
      name: "ScrollBar",
      width: 10,
      height: "fill",
      layout: "vertical",
      padding: 1,
      children: [{ id: "sh-scroll-area-thumb", type: "frame", name: "Thumb", width: "fill", height: 120, radius: 999, fill: "$border" }],
    },
  ],
};

// ── Carousel ─────────────────────────────────────────────────────────────────

const carouselNav = (id: string, glyph: string, disabled: boolean): JavNode => ({
  id,
  type: "frame",
  name: glyph === "arrow-left" ? "Anterior" : "Siguiente",
  width: 32,
  height: 32,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: 999,
  fill: "$background",
  stroke: { color: "$border", width: 1 },
  shadow: SHADOW_XS,
  ...(disabled ? { opacity: 0.5 } : {}),
  children: [icon(`${id}-icon`, glyph, 16, "$foreground")],
});

const carousel: JavNode = {
  id: "sh-carousel",
  type: "frame",
  name: "shadcn/Carousel",
  reusable: true,
  layout: "horizontal",
  align: "center",
  gap: 16,
  children: [
    carouselNav("sh-carousel-prev", "arrow-left", true),
    {
      id: "sh-carousel-item",
      type: "frame",
      name: "CarouselItem",
      width: 320,
      height: 320,
      layout: "vertical",
      align: "center",
      justify: "center",
      radius: "$radius.xl",
      fill: "$card",
      stroke: { color: "$border", width: 1 },
      shadow: SHADOW_SM,
      children: [t("sh-carousel-item-label", "1", { fontSize: "$text.size.h1", fontWeight: "$text.weight.semibold", lineHeight: 1.11, color: "$card-foreground" })],
    },
    carouselNav("sh-carousel-next", "arrow-right", false),
  ],
};

// ── Chart ────────────────────────────────────────────────────────────────────

const MONTHS: [string, number][] = [["Ene", 186], ["Feb", 305], ["Mar", 237], ["Abr", 73], ["May", 209], ["Jun", 214]];
const PLOT_W = 310;
const PLOT_H = 180;

const chart: JavNode = {
  id: "sh-chart",
  type: "frame",
  name: "shadcn/Chart",
  reusable: true,
  width: 360,
  layout: "vertical",
  gap: 24,
  padding: [24, 0],
  radius: "$radius.xl",
  fill: "$card",
  stroke: { color: "$border", width: 1 },
  shadow: SHADOW_SM,
  children: [
    {
      id: "sh-chart-header",
      type: "frame",
      name: "CardHeader",
      width: "fill",
      layout: "vertical",
      gap: 6,
      padding: [0, 24],
      children: [
        t("sh-chart-title", "Gráfico de barras", { fontWeight: "$text.weight.semibold", lineHeight: "$text.leading.none" }),
        t("sh-chart-description", "Enero - Junio 2026", { color: "$muted-foreground" }),
      ],
    },
    {
      id: "sh-chart-content",
      type: "frame",
      name: "CardContent",
      width: "fill",
      layout: "vertical",
      gap: 8,
      padding: [0, 24],
      children: [
        {
          id: "sh-chart-plot",
          type: "frame",
          name: "Área",
          width: PLOT_W,
          height: PLOT_H,
          layout: "none",
          children: [
            ...[0, 1, 2, 3].map((i): JavNode => ({ id: `sh-chart-grid-${i}`, type: "frame", name: "Línea", x: 0, y: Math.round((PLOT_H - 1) * (i / 3)), width: PLOT_W, height: 1, fill: "$border" })),
            {
              id: "sh-chart-bars",
              type: "frame",
              name: "Barras",
              x: 0,
              y: 0,
              width: PLOT_W,
              height: PLOT_H,
              layout: "horizontal",
              align: "end",
              gap: 16,
              padding: [0, 4],
              children: MONTHS.map(([m, v]): JavNode => ({ id: `sh-chart-bar-${m.toLowerCase()}`, type: "frame", name: m, width: "fill", height: Math.round((v / 320) * PLOT_H), radius: 8, fill: "$primary" })),
            },
          ],
        },
        {
          id: "sh-chart-axis",
          type: "frame",
          name: "Eje X",
          width: PLOT_W,
          layout: "horizontal",
          gap: 16,
          padding: [0, 4],
          children: MONTHS.map(([m]) => t(`sh-chart-axis-${m.toLowerCase()}`, m, { fontSize: "$text.size.xs", color: "$muted-foreground", width: "fill", textAlign: "center" })),
        },
      ],
    },
    {
      id: "sh-chart-footer",
      type: "frame",
      name: "CardFooter",
      width: "fill",
      layout: "vertical",
      gap: 8,
      padding: [0, 24],
      children: [
        {
          id: "sh-chart-trend",
          type: "frame",
          layout: "horizontal",
          align: "center",
          gap: 8,
          children: [t("sh-chart-trend-text", "Sube un 5,2 % este mes", { fontWeight: "$text.weight.medium", lineHeight: "$text.leading.none" }), icon("sh-chart-trend-icon", "trending-up", 16, "$foreground")],
        },
        t("sh-chart-note", "Visitantes totales de los últimos 6 meses", { color: "$muted-foreground", lineHeight: "$text.leading.none" }),
      ],
    },
  ],
};

// ── Empty ────────────────────────────────────────────────────────────────────

const empty: JavNode = {
  id: "sh-empty",
  type: "frame",
  name: "shadcn/Empty",
  reusable: true,
  width: 480,
  layout: "vertical",
  align: "center",
  gap: 24,
  padding: 48,
  radius: "$radius.lg",
  stroke: { color: "$border", width: 1, style: "dashed" },
  children: [
    {
      id: "sh-empty-header",
      type: "frame",
      name: "EmptyHeader",
      width: "fill",
      layout: "vertical",
      align: "center",
      gap: 8,
      children: [
        {
          id: "sh-empty-media",
          type: "frame",
          name: "EmptyMedia",
          width: 40,
          height: 40,
          layout: "horizontal",
          align: "center",
          justify: "center",
          radius: "$radius.lg",
          fill: "$muted",
          children: [icon("sh-empty-media-icon", "folder-code", 24, "$foreground")],
        },
        t("sh-empty-title", "Aún no hay proyectos", { fontSize: "$text.size.lg", fontWeight: "$text.weight.medium", letterSpacing: -0.45, lineHeight: 1.56, textAlign: "center" }),
        t("sh-empty-description", "Todavía no has creado ningún proyecto. Empieza creando el primero.", { color: "$muted-foreground", lineHeight: "$text.leading.relaxed", textAlign: "center", width: "fill" }),
      ],
    },
    {
      id: "sh-empty-actions",
      type: "frame",
      name: "EmptyContent",
      layout: "horizontal",
      align: "center",
      gap: 8,
      children: [
        { id: "sh-empty-create", type: "instance", ref: "sh-button", overrides: { "sh-button-label": { text: "Crear proyecto" } } },
        { id: "sh-empty-import", type: "instance", ref: "sh-button-outline", overrides: { "sh-button-outline-label": { text: "Importar proyecto" } } },
      ],
    },
    {
      id: "sh-empty-link",
      type: "frame",
      name: "Enlace",
      layout: "horizontal",
      align: "center",
      gap: 4,
      children: [t("sh-empty-link-text", "Saber más", { color: "$muted-foreground" }), icon("sh-empty-link-icon", "arrow-up-right", 16)],
    },
  ],
};

// ── Item ─────────────────────────────────────────────────────────────────────

const item: JavNode = {
  id: "sh-item",
  type: "frame",
  name: "shadcn/Item/Outline",
  reusable: true,
  width: 420,
  layout: "horizontal",
  align: "center",
  gap: 16,
  padding: 16,
  radius: "$radius.md",
  stroke: { color: "$border", width: 1 },
  children: [
    {
      id: "sh-item-content",
      type: "frame",
      name: "ItemContent",
      width: "fill",
      layout: "vertical",
      gap: 4,
      children: [
        t("sh-item-title", "Elemento básico", { fontWeight: "$text.weight.medium", lineHeight: "$text.leading.snug" }),
        t("sh-item-description", "Un elemento sencillo con título y descripción.", { color: "$muted-foreground", lineHeight: "$text.leading.normal", width: "fill", maxLines: 2 }),
      ],
    },
    { id: "sh-item-action", type: "instance", ref: "sh-button-outline", height: 32, padding: [6, 12], overrides: { "sh-button-outline-label": { text: "Acción" } } },
  ],
};

const itemLink: JavNode = {
  id: "sh-item-link",
  type: "frame",
  name: "shadcn/Item/Link",
  reusable: true,
  width: 420,
  layout: "horizontal",
  align: "center",
  gap: 10,
  padding: [12, 16],
  radius: "$radius.md",
  stroke: { color: "$border", width: 1 },
  children: [
    icon("sh-item-link-icon", "badge-check", 20, "$foreground"),
    t("sh-item-link-title", "Tu perfil se ha verificado.", { fontWeight: "$text.weight.medium", width: "fill" }),
    icon("sh-item-link-chevron", "chevron-right", 16, "$foreground"),
  ],
};

// ── Kbd ──────────────────────────────────────────────────────────────────────

const kbd: JavNode = {
  id: "sh-kbd",
  type: "frame",
  name: "shadcn/Kbd",
  reusable: true,
  height: 20,
  layout: "horizontal",
  align: "center",
  justify: "center",
  gap: 4,
  padding: [0, 4],
  radius: 4,
  fill: "$muted",
  children: [t("sh-kbd-label", "⌘K", { fontSize: "$text.size.xs", fontWeight: "$text.weight.medium", color: "$muted-foreground", lineHeight: 1.33 })],
};

const key = (id: string, label: string): JavNode => ({ id, type: "instance", ref: "sh-kbd", width: 20, overrides: { "sh-kbd-label": { text: label } } });

const kbdGroup: JavNode = {
  id: "sh-kbd-group",
  type: "frame",
  name: "shadcn/Kbd/Group",
  reusable: true,
  layout: "horizontal",
  align: "center",
  gap: 4,
  children: [key("sh-kbd-group-cmd", "⌘"), key("sh-kbd-group-shift", "⇧"), key("sh-kbd-group-alt", "⌥"), key("sh-kbd-group-ctrl", "⌃")],
};

// ── Spinner ──────────────────────────────────────────────────────────────────

const spinner: JavNode = {
  id: "sh-spinner",
  type: "frame",
  name: "shadcn/Spinner",
  reusable: true,
  width: 16,
  height: 16,
  layout: "horizontal",
  children: [icon("sh-spinner-icon", "loader-circle", 16, "$foreground")],
};

const spinnerButton: JavNode = {
  id: "sh-spinner-button",
  type: "frame",
  name: "shadcn/Spinner/Button",
  reusable: true,
  height: 32,
  layout: "horizontal",
  align: "center",
  gap: 6,
  padding: [6, 12],
  radius: "$radius.md",
  fill: "$primary",
  opacity: 0.5,
  shadow: SHADOW_XS,
  children: [icon("sh-spinner-button-icon", "loader-circle", 16, "$primary-foreground"), t("sh-spinner-button-label", "Cargando…", { fontWeight: "$text.weight.medium", color: "$primary-foreground" })],
};

/** Componentes de datos y presentación, en el orden en que aparecen en el kit. */
export const SHADCN_DATA = { table, accordion, collapsible, skeleton, aspectRatio, scrollArea, carousel, chart, empty, item, itemLink, kbd, kbdGroup, spinner, spinnerButton };
