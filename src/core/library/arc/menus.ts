import type { JavNode } from "../../model/types.ts";
import { col, icon, line, medium, SHADOW_FLOATING, SHADOW_RESTING, small, t } from "./parts.ts";

/** Menús de Arc, abiertos: Dropdown Menu (con su disparador), Context Menu y User Menu. */

interface Item {
  key: string;
  label: string;
  glyph?: string;
  shortcut?: string;
  /** Resaltado (hover o teclado): `surface-muted`. */
  active?: boolean;
  danger?: boolean;
}
type Entry = Item | "separator";

function entries(prefix: string, list: Entry[]): JavNode[] {
  return list.map((e, i) => {
    if (e === "separator") return { id: `${prefix}-sep-${i}`, type: "frame", name: "Separador", width: "fill", height: 1, fill: "$arc.border-subtle" };
    const id = `${prefix}-${e.key}`;
    const ink = e.danger ? "$arc.danger" : "$arc.foreground";
    return line(
      id,
      10,
      [
        ...(e.glyph ? [icon(`${id}-icon`, e.glyph, 16, e.danger ? "$arc.danger" : "$arc.text-secondary")] : []),
        t(`${id}-label`, e.label, { color: ink, width: "fill" }),
        ...(e.shortcut ? [small(`${id}-shortcut`, e.shortcut)] : []),
      ],
      { name: e.label, width: "fill", height: 36, padding: [0, 11], radius: 20, ...(e.active ? { fill: e.danger ? "$arc.danger-subtle" : "$arc.surface-muted" } : {}) },
    );
  });
}

const menu = (id: string, name: string, width: number, list: Entry[], top: JavNode[] = []): JavNode =>
  col(id, 2, [...top, ...entries(id, list)], { name, reusable: true, width, padding: 5, radius: "$arc.radius.panel", fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING });

const dropdownTrigger = line(
  "arc-dropdown-trigger",
  "$arc.space.2",
  [icon("arc-dropdown-trigger-icon", "arrow-up-down", 16, "$arc.text-secondary"), medium("arc-dropdown-trigger-label", "Más recientes"), icon("arc-dropdown-trigger-chevron", "chevron-down", 16)],
  { name: "Arc/DropdownMenu/Trigger", reusable: true, height: 36, padding: [0, "$arc.space.3"], radius: "$arc.radius.control", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RESTING },
);

const dropdownMenu = menu("arc-dropdown", "Arc/DropdownMenu", 220, [
  { key: "edit", label: "Editar", glyph: "pencil", shortcut: "⌘E", active: true },
  { key: "duplicate", label: "Duplicar", glyph: "copy", shortcut: "⌘D" },
  { key: "archive", label: "Archivar", glyph: "archive" },
  "separator",
  { key: "delete", label: "Eliminar", glyph: "trash-2", shortcut: "⌫", danger: true },
]);

const contextMenu = menu("arc-context-menu", "Arc/ContextMenu", 220, [
  { key: "open", label: "Abrir", glyph: "external-link" },
  { key: "rename", label: "Renombrar", glyph: "pencil", active: true },
  { key: "move", label: "Mover a…", glyph: "folder-input" },
  "separator",
  { key: "remove", label: "Quitar", glyph: "trash-2", danger: true },
]);

// La cara del usuario con el punto de presencia: un marco sin layout para montar el punto sobre la esquina.
const face = (id: string, size: number): JavNode => ({
  id,
  type: "frame",
  name: "Cara",
  width: size,
  height: size,
  layout: "none",
  children: [
    { id: `${id}-portrait`, type: "frame", name: "Retrato", x: 0, y: 0, width: size, height: size, layout: "horizontal", align: "center", justify: "center", radius: 999, fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 }, children: [small(`${id}-initials`, "JV", { fontWeight: "$arc.text.weight.medium", color: "$arc.text-secondary" })] },
    { id: `${id}-dot`, type: "ellipse", name: "Presencia", x: size - 10, y: size - 10, width: 11, height: 11, fill: "$arc.success", stroke: { color: "$arc.surface", width: 2, align: "outside" } as JavNode["stroke"] },
  ],
});

const userMenuTrigger = line(
  "arc-user-menu-trigger",
  "$arc.space.2",
  [face("arc-user-menu-trigger-face", 32), medium("arc-user-menu-trigger-name", "Jav", { lineHeight: 1 }), icon("arc-user-menu-trigger-chevron", "chevron-down", 14)],
  { name: "Arc/UserMenu/Trigger", reusable: true, height: 40, padding: [4, 10, 4, 4], radius: "$arc.radius.pill", fill: "$arc.surface-muted" },
);

const userMenu = menu(
  "arc-user-menu",
  "Arc/UserMenu",
  240,
  [
    { key: "profile", label: "Perfil", glyph: "user" },
    { key: "settings", label: "Ajustes", glyph: "settings", shortcut: "⌘,", active: true },
    { key: "billing", label: "Facturación", glyph: "credit-card" },
    "separator",
    { key: "logout", label: "Cerrar sesión", glyph: "log-out" },
  ],
  [
    line("arc-user-menu-head", "$arc.space.3", [face("arc-user-menu-face", 34), col("arc-user-menu-identity", 0, [medium("arc-user-menu-name", "Jav Studio"), small("arc-user-menu-email", "jav@jav.studio")], { width: "fill" })], { width: "fill", padding: [8, 11, 10, 11] }),
    { id: "arc-user-menu-head-sep", type: "frame", name: "Separador", width: "fill", height: 1, fill: "$arc.border-subtle" },
  ],
);

export const ARC_MENUS = { dropdownTrigger, dropdownMenu, contextMenu, userMenuTrigger, userMenu };
