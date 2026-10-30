import type { JavNode } from "../../model/types.ts";
import { icon, t } from "./parts.ts";

/** Datos en lista de Arc: Sortable Data Table, Tree View y Filter Toolbar. */

const line = (id: string, gap: number | string, children: JavNode[], extra: Partial<JavNode> = {}): JavNode => ({ id, type: "frame", layout: "horizontal", align: "center", gap, children, ...extra });

// Columnas de la tabla: ancho, alineación y si es la columna ordenada (`--column-tint`).
const COLUMNS = [
  { key: "name", title: "Cliente", width: 150 as const },
  { key: "status", title: "Estado", width: 116 as const },
  { key: "plan", title: "Plan", width: "fill" as const },
  { key: "amount", title: "Importe", width: 104 as const, numeric: true, sorted: true },
];

type Row = { name: string; status: [string, string]; plan: string; amount: string };
const ROWS: Row[] = [
  { name: "Lumen Labs", status: ["Activo", "success"], plan: "Empresa", amount: "1.240 €" },
  { name: "Norte Studio", status: ["Pendiente", "warning"], plan: "Pro", amount: "480 €" },
  { name: "Brisa", status: ["Vencido", "danger"], plan: "Pro", amount: "96 €" },
];

function cell(id: string, column: (typeof COLUMNS)[number], content: JavNode, header: boolean): JavNode {
  return {
    id,
    type: "frame",
    name: column.title,
    width: column.width,
    height: header ? 44 : 52,
    layout: "horizontal",
    align: "center",
    justify: column.numeric ? "end" : "start",
    gap: 6,
    padding: [0, "$arc.space.4"],
    ...(column.sorted ? { fill: "$arc.surface-muted" } : {}),
    children: [content],
  };
}

const statusBadge = (id: string, [text, tone]: [string, string]): JavNode => ({ id, type: "instance", ref: `arc-badge-${tone}`, overrides: { [`arc-badge-${tone}-label`]: { text } } });

const dataTable: JavNode = {
  id: "arc-data-table",
  type: "frame",
  name: "Arc/DataTable",
  reusable: true,
  width: 480,
  layout: "vertical",
  radius: "$arc.radius.control",
  fill: "$arc.surface",
  stroke: { color: "$arc.border", width: 1 },
  clip: true,
  children: [
    line(
      "arc-data-table-head",
      0,
      COLUMNS.map((c) =>
        cell(
          `arc-data-table-th-${c.key}`,
          c,
          c.sorted
            ? line(`arc-data-table-th-${c.key}-sort`, 6, [t(`arc-data-table-th-${c.key}-text`, c.title, { fontWeight: "$arc.text.weight.medium" }), icon(`arc-data-table-th-${c.key}-arrow`, "arrow-down", 14, "$arc.foreground")])
            : t(`arc-data-table-th-${c.key}-text`, c.title, { fontWeight: "$arc.text.weight.medium", color: "$arc.text-muted" }),
          true,
        ),
      ),
      { name: "Cabecera", width: "fill", stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } },
    ),
    ...ROWS.map((r, i) =>
      line(
        `arc-data-table-row-${i}`,
        0,
        [
          cell(`arc-data-table-${i}-name`, COLUMNS[0], t(`arc-data-table-${i}-name-text`, r.name, { fontWeight: "$arc.text.weight.medium" }), false),
          cell(`arc-data-table-${i}-status`, COLUMNS[1], statusBadge(`arc-data-table-${i}-badge`, r.status), false),
          cell(`arc-data-table-${i}-plan`, COLUMNS[2], t(`arc-data-table-${i}-plan-text`, r.plan, { color: "$arc.text-secondary" }), false),
          cell(`arc-data-table-${i}-amount`, COLUMNS[3], t(`arc-data-table-${i}-amount-text`, r.amount), false),
        ],
        { name: r.name, width: "fill", ...(i < ROWS.length - 1 ? { stroke: { color: "$arc.border-subtle", width: 1, sides: ["bottom"] } } : {}) },
      ),
    ),
  ],
};

interface TreeItem {
  key: string;
  label: string;
  depth: number;
  kind: "folder" | "open" | "ts" | "css" | "md";
  selected?: boolean;
}

const TREE: TreeItem[] = [
  { key: "src", label: "src", depth: 1, kind: "open" },
  { key: "components", label: "components", depth: 2, kind: "open" },
  { key: "button", label: "button.tsx", depth: 3, kind: "ts", selected: true },
  { key: "styles", label: "button.module.css", depth: 3, kind: "css" },
  { key: "lib", label: "lib", depth: 2, kind: "folder" },
  { key: "readme", label: "README.md", depth: 1, kind: "md" },
];

const TREE_ICONS: Record<TreeItem["kind"], [string, string]> = {
  folder: ["folder", "$arc.text-secondary"],
  open: ["folder-open", "$arc.foreground"],
  ts: ["file-code", "$arc.code.type"],
  css: ["file-code", "$arc.code.keyword"],
  md: ["file-text", "$arc.code.string"],
};

function treeRow(item: TreeItem): JavNode {
  const id = `arc-tree-${item.key}`;
  const folder = item.kind === "folder" || item.kind === "open";
  const [glyph, color] = TREE_ICONS[item.kind];
  return line(
    id,
    8,
    [
      folder ? icon(`${id}-chevron`, item.kind === "open" ? "chevron-down" : "chevron-right", 14) : { id: `${id}-spacer`, type: "frame", name: "Hueco", width: 14, height: 16 },
      icon(`${id}-icon`, glyph, 16, color),
      t(`${id}-label`, item.label, { color: item.selected || item.kind === "open" ? "$arc.foreground" : "$arc.text-secondary", width: "fill" }),
    ],
    { name: item.label, width: "fill", height: 36, padding: [0, 10, 0, 10 + (item.depth - 1) * 18], radius: 10, ...(item.selected ? { fill: "$arc.surface-muted" } : {}) },
  );
}

const treeView: JavNode = {
  id: "arc-tree-view",
  type: "frame",
  name: "Arc/TreeView",
  reusable: true,
  width: 280,
  layout: "vertical",
  gap: 2,
  padding: [6, 8, 8, 8],
  radius: 16,
  fill: "$arc.surface",
  stroke: { color: "$arc.border", width: 1 },
  children: TREE.map(treeRow),
};

const filterChip = (id: string, field: string, value: string): JavNode =>
  line(
    id,
    "$arc.space.2",
    [
      line(`${id}-text`, 0, [t(`${id}-field`, `${field}: `, { color: "$arc.text-secondary" }), t(`${id}-value`, value, { fontWeight: "$arc.text.weight.medium" })]),
      { id: `${id}-remove`, type: "frame", name: "Quitar", width: 24, height: 24, layout: "horizontal", align: "center", justify: "center", radius: 999, children: [icon(`${id}-remove-icon`, "x", 14)] },
    ],
    { name: `Filtro · ${field}`, height: 36, padding: [0, "$arc.space.2", 0, "$arc.space.3"], radius: "$arc.radius.pill", fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 } },
  );

const filterToolbar: JavNode = {
  id: "arc-filter-toolbar",
  type: "frame",
  name: "Arc/FilterToolbar",
  reusable: true,
  width: 480,
  layout: "horizontal",
  align: "start",
  justify: "between",
  gap: "$arc.space.4",
  padding: ["$arc.space.3", "$arc.space.4"],
  radius: "$arc.radius.panel",
  fill: "$arc.surface",
  stroke: { color: "$arc.border", width: 1 },
  children: [
    { id: "arc-filter-toolbar-chips", type: "frame", name: "Filtros", width: "fill", layout: "horizontal", wrap: true, gap: "$arc.space.2", children: [filterChip("arc-filter-status", "Estado", "Activo"), filterChip("arc-filter-plan", "Plan", "Pro")] },
    line("arc-filter-toolbar-actions", "$arc.space.2", [
      t("arc-filter-toolbar-clear", "Limpiar", { color: "$arc.text-muted" }),
      line("arc-filter-toolbar-add", 6, [icon("arc-filter-toolbar-add-icon", "plus", 16, "$arc.foreground"), t("arc-filter-toolbar-add-label", "Filtro", { fontWeight: "$arc.text.weight.medium" })], { height: 36, padding: [0, "$arc.space.3"], radius: "$arc.radius.control", stroke: { color: "$arc.border", width: 1 } }),
    ], { height: 36 }),
  ],
};

export const ARC_TABLES = { dataTable, treeView, filterToolbar };
